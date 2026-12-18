import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
import { connectChannel } from "../../../../apps/soul/agent/src/channel/channel-client.mjs";
import { decodePng } from "../../../player-stage-phase3/frame/receiver/check.mjs";
import { imageDifference } from "../../../player-stage-phase3/frame/w3/evidence.mjs";
import { bounded, coverage, ensure } from "../observe/common.mjs";
import { collectProcesses, confirmExit, observeSocket } from "../observe/partner.mjs";
import { allowedHttp, args, ownership, readSaved, renderer } from "./check.mjs";

let step = "arguments";
const size = { width: 1080, height: 1920 };

export function passiveSocket(Base, target) {
  return class extends Base {
    constructor(address) {
      ensure(address === target, "Unexpected channel");
      super(address);
    }
    send() { throw Error("Read-only channel"); }
  };
}

export function workspace() {
  const base = resolve(import.meta.dirname, "../../../../apps/runtime-player/local/Phase4");
  ensure(realpathSync.native(base) === base, "Indirect workspace");
  const root = join(base, "verify");
  mkdirSync(root, { recursive: true });
  ensure(realpathSync.native(root) === root, "Indirect verification directory");
  const id = randomUUID();
  const dir = join(root, "partner-" + id);
  mkdirSync(dir);
  ensure(realpathSync.native(dir) === dir, "Indirect run directory");
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir;
  const env = { TEMP: dir, TMP: dir, APPDATA: dir, LOCALAPPDATA: dir };
  for (const key of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "ProgramFiles", "ProgramFiles(x86)",
    "ProgramData", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "USERPROFILE", "USERNAME", "USERDOMAIN"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  console.log("Partner run", id);
  let fresh = true;
  function record(event, summary) {
    const line = emit(event, summary);
    appendFileSync(join(dir, "summary.jsonl"), line + "\n", { flag: fresh ? "wx" : "a" });
    fresh = false;
    console.log(line);
  }
  return { env, record };
}

export function emit(event, summary) {
  ensure(["initial", "three", "returned", "finish", "closed", "diagnostics"].includes(event), "Unknown result");
  return JSON.stringify({ event, utcMs: Date.now(), summary }, (key, value) => {
    if (typeof value === "string") ensure(key === "event" && value === event, "Invalid result");
    if (typeof value === "number") ensure(Number.isFinite(value), "Invalid number");
    return value;
  });
}

// Never log request URLs, response bodies, exceptions, console messages or
// arbitrary page-owned keys. Keep just our fixed classification and counters.
export function requestKind(address) {
  const { pathname, search } = new URL(address);
  if (pathname === "/stage") return "stage";
  if (pathname === "/runtime-export/status") return "status";
  if (pathname === "/runtime-export/payload") return "payload";
  if (pathname === "/browser-source/client-diagnostics") return "diagnostic";
  if (!pathname.startsWith("/browser-source-assets/")) return "other";
  if (pathname.endsWith(".js")) return search ? "script" : "import";
  return pathname.endsWith(".css") ? "style" : "asset";
}

export function readDiagnostics() {
  const counters = window.receiverStats;
  const canvas = document.querySelector(".browser-source-stage-canvas");
  const metrics = {};
  for (const key of ["opens", "closes", "errors", "frames", "cleared", "renders"]) {
    metrics[key] = Number.isSafeInteger(counters?.[key]) ? counters[key] : null;
  }
  return { counters: !!counters, canvas: !!canvas, rendering:
    canvas?.parentElement?.dataset.browserSourceStageRenderStatus === "rendering", ...metrics };
}

// A document synthesized with route.fulfill lacks the real network response
// context in Chromium. Keep the Stage navigation native, but pause its response
// BEFORE any Location could be followed. All other HTTP remains intercepted.
export async function guardDocument(context, page, stage, fail) {
  const session = await bounded(() => context.newCDPSession(page));
  let accepted = 0;
  session.on("Fetch.requestPaused", async event => {
    const { requestId, request, responseStatusCode } = event;
    try {
      if (accepted || request.url !== stage.href || request.method !== "GET" || responseStatusCode !== 200) {
        fail();
        return await session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      }
      accepted++;
      await session.send("Fetch.continueResponse", { requestId });
    } catch {
      fail();
      await session.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {});
    }
  });
  await bounded(() => session.send("Fetch.enable", {
    patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Response" }]
  }));
  return () => accepted === 1;
}

async function run(argv) {
  const { single, pid } = args(argv);
  ensure(process.platform === "win32" && !process.env.DEBUG && !process.env.PWDEBUG &&
    !process.env.NODE_DEBUG && !process.env.NODE_USE_ENV_PROXY && !process.env.NODE_OPTIONS, "Unsafe environment");
  step = "saved-settings";
  const saved = readSaved(pid);
  const stage = new URL("http://127.0.0.1:" + saved.browser.preferredPort + "/stage");
  stage.searchParams.set("token", saved.browser.token);
  const target = "ws://127.0.0.1:" + saved.channel.preferredPort + "/channel?token=" + saved.channel.token;
  const seen = new Set(), current = new Set();
  const { env, record } = workspace();
  const require = createRequire(new URL("../../../../apps/editor/package.json", import.meta.url));
  let chromium, cdp, client, lines, page, errors = 0, hellos = 0, navigations = 0;
  const requests = {}, denied = {}, fulfilled = {};
  const diagnosis = { webErrors: 0, httpErrors: 0, fetchErrors: 0, fulfillErrors: 0, requestFailed: 0,
    sockets: 0, scriptErrors: 0, requests, denied, fulfilled };
  let inspection;
  const inspect = ownership(pid, saved, current, (name, detail) => {
    step = inspection + "-" + name;
    diagnosis.owner = detail;
    if (name === "http-close") diagnosis.closingHttp = detail;
  });
  const increment = (group, kind) => group[kind] = (group[kind] ?? 0) + 1;
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    inspection = "idle";
    await inspect("idle");
    step = "chromium";
    chromium = await require("@playwright/test").chromium.launch({
      channel: "chromium", headless: true, timeout: 20000, env,
      handleSIGINT: false, handleSIGTERM: false,
      args: ["--enable-webgl", "--use-angle=d3d11", "--disable-background-networking",
        "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]
    });
    cdp = await bounded(() => chromium.newBrowserCDPSession());
    const context = await bounded(() => chromium.newContext({
      viewport: size, deviceScaleFactor: 1, serviceWorkers: "block"
    }));
    context.setDefaultTimeout(10000);
    context.on("weberror", () => { errors++; diagnosis.webErrors++; });
    context.on("requestfailed", () => diagnosis.requestFailed++);
    context.on("console", message => { if (message.type() === "error") diagnosis.scriptErrors++; });
    await bounded(() => context.route("**/*", async route => {
      let failure = "fetchErrors";
      try {
        const request = route.request();
        const kind = requestKind(request.url());
        increment(requests, kind);
        if (!allowedHttp(request.url(), request.method(), stage)) {
          increment(denied, kind);
          return await route.abort();
        }
        if (kind === "stage") {
          ensure(request.isNavigationRequest() && request.frame() === page.mainFrame(), "Unexpected Stage navigation");
          await route.continue();
          increment(fulfilled, kind);
          return;
        }
        const response = await route.fetch({ maxRedirects: 0, timeout: 10000,
          headers: { ...await request.allHeaders(), connection: "close" } });
        failure = "httpErrors";
        ensure(response.ok(), "Invalid HTTP response");
        failure = "fulfillErrors";
        await route.fulfill({ response });
        increment(fulfilled, kind);
      } catch {
        errors++;
        diagnosis[failure]++;
        await route.abort().catch(() => {});
      }
    }));
    await bounded(() => context.addInitScript(observeSocket));
    page = await bounded(() => context.newPage());
    const documentAccepted = await guardDocument(context, page, stage, () => { errors++; diagnosis.httpErrors++; });
    page.on("websocket", () => diagnosis.sockets++);
    page.on("framenavigated", frame => { if (frame === page.mainFrame()) navigations++; });
    inspection = "exclusive";
    await inspect("idle");
    stop.signal.throwIfAborted();
    step = "control-hello";
    client = await connectChannel(target, {
      WebSocketImpl: passiveSocket(WebSocket, target),
      onTrace(event) {
        if (event === "channel.hello") hellos++;
        if (["channel.close", "channel.socket.error", "channel.request.send"].includes(event)) errors++;
      }
    });
    inspection = "channel";
    await inspect("channel");
    stop.signal.throwIfAborted();
    step = "browser-navigation";
    ensure((await page.goto(stage.href, { timeout: 20000 }))?.ok() && documentAccepted(), "Stage failed");
    step = "browser-socket";
    await page.waitForFunction(() => window.receiverStats?.opens > 0, undefined, { timeout: 20000 });
    step = "browser-live";
    await page.waitForFunction(() => window.receiverStats.frames > 1, undefined, { timeout: 30000 });
    step = "browser-render";
    await page.waitForFunction(() => window.receiverStats.renders > 1, undefined, { timeout: 15000 });
    step = "browser-processes";
    await collectProcesses(cdp, seen);
    let exportStatus, previous;
    async function sample() {
      const result = await bounded(() => page.evaluate(async () => {
        const target = new URL("/runtime-export/status", location.href);
        target.search = location.search;
        const response = await fetch(target, { redirect: "error", cache: "no-store" });
        if (!response.ok) throw Error("Status unavailable");
        const status = await response.json();
        const canvas = document.querySelector(".browser-source-stage-canvas");
        const gl = canvas?.getContext("webgl2");
        const info = gl?.getExtension("WEBGL_debug_renderer_info");
        const model = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
        const active = Boolean(model && /D3D11|Direct3D11/i.test(model) &&
          !/SwiftShader|WARP|Microsoft Basic/i.test(model) && !gl.isContextLost() &&
          canvas.width === 1080 && canvas.height === 1920 && getComputedStyle(canvas).visibility === "visible" &&
          canvas.parentElement.dataset.browserSourceStageRenderStatus === "rendering");
        return { status, counters: { ...window.receiverStats, active, time: performance.now() } };
      }));
      stop.signal.throwIfAborted();
      ensure(result.status.loaded && result.status.summary?.packageId === saved.model.packageId &&
        result.status.summary.packageRevision === 844, "Unexpected partner package");
      exportStatus ??= result.status;
      ensure(same(result.status, exportStatus) && page.url() === stage.href && navigations === 1 &&
        !errors && hellos === 1 && diagnosis.sockets === 1, "Interrupted connection");
      renderer(result.counters);
      return result.counters;
    }
    async function shot() {
      return decodePng(await page.screenshot({ type: "png", omitBackground: true }), size);
    }
    async function check(label) {
      step = label + "-cdp";
      current.clear();
      try { await collectProcesses(cdp, current); }
      finally { for (const id of current) seen.add(id); }
      inspection = label;
      await inspect("live");
      step = label + "-status";
      const start = await sample();
      if (previous) renderer(start, previous);
      step = label + "-image";
      const before = await shot();
      coverage(before, size);
      await delay(1200, undefined, { signal: stop.signal });
      const after = await shot();
      step = label + "-end-status";
      const end = await sample();
      step = label + "-progress";
      renderer(end, start);
      const difference = imageDifference(before, after);
      ensure(difference > 0, "Stationary image");
      record(label, { ...size, ...renderer(end, previous ?? start), pixels: coverage(after, size),
        difference, sameChannel: true, revisionMatches: true, ownerRetries: diagnosis.owner.retries,
        chromiumEstablished: diagnosis.owner.established, chromiumFinishing: diagnosis.owner.finishing });
      previous = end;
    }
    await check("initial");
    if (!single) {
      lines = createInterface({ input: process.stdin, terminal: false });
      const commands = lines[Symbol.asyncIterator]();
      for (const expected of ["three", "returned", "finish"]) {
        step = "synchronization";
        stop.signal.throwIfAborted();
        const cancel = () => lines.close();
        stop.signal.addEventListener("abort", cancel, { once: true });
        try {
          const command = await bounded(() => commands.next(), 180000);
          ensure(command.value === expected, "Unexpected command");
        } finally { stop.signal.removeEventListener("abort", cancel); }
        await check(expected);
      }
    } else await check("finish");
    step = "shutdown";
  } catch {
    const snapshot = page ? await bounded(() => page.evaluate(readDiagnostics), 2500).catch(() => null) : null;
    record("diagnostics", { ...diagnosis, snapshot, hellos, navigations, errors });
    throw Error("Partner receive failed");
  } finally {
    lines?.close();
    if (lines) process.stdin.pause();
    const complete = !cdp || await collectProcesses(cdp, seen).then(() => true, () => false);
    const beforeClose = errors;
    const results = await Promise.allSettled([
      bounded(() => chromium?.close(), 40000), bounded(() => client?.close())
    ]);
    await confirmExit(seen);
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    ensure(complete && !beforeClose && !chromium?.isConnected() &&
      results.every(r => r.status === "fulfilled"), "Shutdown failed");
  }
  inspection = "closing";
  try {
    const deadline = performance.now() + 10000;
    while (!await inspect("closing")) {
      ensure(performance.now() < deadline, "Client shutdown timed out");
      await delay(150);
    }
  } catch {
    record("diagnostics", { owner: diagnosis.owner, closingHttp: diagnosis.closingHttp });
    throw Error("Client release check failed");
  }
  record("closed", { chromiumExited: seen.size, clientsReleased: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await run(process.argv.slice(2)); }
  catch {
    console.error("Partner verification failed at " + step + ". Check the Player and receiver state.");
    process.exitCode = 1;
  }
}
