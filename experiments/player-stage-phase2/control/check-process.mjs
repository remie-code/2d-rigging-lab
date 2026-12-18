// Node 24, repository root. Omit --run for a build and fixture preflight only.
// node experiments/player-stage-phase2/control/check-process.mjs --run
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { launch, until, verifyBuild } from "./packaged-process.mjs";

const root = import.meta.dirname;
const player = resolve(root, "../../../apps/runtime-player");
const requirePlayer = createRequire(join(player, "package.json"));
const build = await verifyBuild();
const dir = await mkdtemp(join(root, "local/process-"));
const userData = join(dir, "data");
console.log(dir);
await mkdir(userData);
await requirePlayer("vite").build({
  root, configFile: false, logLevel: "warn",
  build: {
    ssr: true, target: "es2023", outDir: dir, emptyOutDir: false,
    lib: { entry: join(player, "src/main/stage/selection/stage-export.test-support.ts"), formats: ["cjs"] },
    rollupOptions: { output: { entryFileNames: "fixture.cjs" } }
  },
  ssr: { noExternal: true }
});
const { writeStageExport } = requirePlayer(join(dir, "fixture.cjs"));
for (const id of ["x", "y"]) await writeStageExport(join(dir, id), "pkg_" + id);
if (process.argv[2] !== "--run") process.exit(0);

const report = { build, events: [], passed: false };
const log = (event, values) => report.events.push({ at: new Date().toISOString(), event, ...values });
const view = (zoomScale, x, y) => ({ zoomScale, pan: { x, y }, coordinateSpace: "stage-viewport-px-v1" });
const trackingView = view(1.8, 12, -9);
const autonomousView = view(1.4, -16, 20);
const exchangedView = view(2.3, -11, 25);
const profiles = { trackingHost: "test-" + randomBytes(8).toString("hex"), autonomousHost: "test-" + randomBytes(8).toString("hex") };
const running = new Set();
const sockets = new Set();
async function start(role, browser = "running") {
  const host = await launch({ dir, userData, lineNumber: build.lineNumber, role, profile: profiles[role], events: report.events });
  running.add(host);
  await until(async () => {
    const status = await host.control(api => api.outputs.getStatus());
    return status.browser.state === browser && status.spout2.state === "stopped";
  }, role + " initial outputs");
  if (role === "trackingHost") {
    const input = await host.control(async api => (await api.input.getStatus()).connectionState);
    assert.equal(input, "idle");
    log("tracking-input", { input });
  }
  return host;
}
async function quit(host) {
  await host.quit();
  running.delete(host);
}
async function register(host, id) {
  await host.main(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, join(dir, id));
  const result = await host.control((api, name) => api.characters.register({
    characterName: "Synthetic " + name, modelName: "Outfit " + name
  }), id);
  assert.equal(result.result, "registered", result.message);
  log("registered", { role: host.role, id, modelId: result.modelId });
  return result.modelId;
}
async function select(host, modelId, transform) {
  const result = await host.control((api, id) => api.characters.select(id), modelId);
  assert.equal(result.result, "loaded", result.message);
  if (transform) await host.stage((api, view) => api.stageView.reportViewTransform(view), transform);
}
async function verify(host, modelId, packageId, transform, browser = "running") {
  const state = await host.control(async api => ({
    status: (await api.characters.read()).status,
    transform: await api.stageView.getViewTransform(),
    packageId: (await api.runtimeExport.getLoadedPayload())?.summary.packageId,
    outputs: await api.outputs.getStatus()
  }));
  assert.equal(state.status.selectedModelId, modelId);
  assert.equal(state.status.warningMessage, null);
  assert.equal(state.packageId, packageId);
  assert.deepEqual(state.transform, transform);
  for (const kind of ["browser", "spout2"]) {
    const expected = kind === "browser" ? browser : "stopped";
    assert.deepEqual(state.outputs[kind], { enabled: expected === "running", state: expected, error: null, settingsError: null });
  }
  log("verified", { role: host.role, pid: host.pid, ...state });
}
async function browserUrl(host) {
  const status = await host.control(api => api.browserSource.getStatus());
  const url = new URL(status.browserSourceUrl);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.protocol, "http:");
  assert.equal(url.pathname, "/stage");
  assert(url.searchParams.get("token") && !["", "17308", "17309"].includes(url.port));
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(4000) });
  assert.equal(response.status, 200);
  assert((await response.text()).includes("runtime-player-browser-source-root"));
  log("stage-http", {
    role: host.role, pid: host.pid, port: url.port, status: response.status,
    urlSha256: createHash("sha256").update(url.href).digest("hex")
  });
  return url;
}
async function subscribe(url, packageId) {
  const endpoint = new URL(url);
  endpoint.protocol = "ws:";
  endpoint.pathname = "/ws";
  const socket = new WebSocket(endpoint);
  sockets.add(socket);
  const stream = { count: 0, last: -1, resync: null, failure: null };
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === "runtime-export-resync") {
      stream.resync = message.runtimeExport?.summary.packageId;
      stream.transform = message.stageDisplayState.stageView.transform;
    } else if (message.type === "live-parameter-frame") {
      const frame = message.frame;
      if (frame.runtimeExport.packageId !== packageId || frame.sequence <= stream.last) stream.failure = "unexpected frame identity or order";
      stream.last = frame.sequence;
      stream.count++;
    } else if (message.type === "runtime-export-changed" || message.type === "live-parameter-cleared") {
      stream.failure = "unexpected export change or frame clear";
    }
  });
  socket.addEventListener("error", () => { stream.failure = "websocket error"; });
  socket.addEventListener("close", () => { stream.failure = "websocket closed"; });
  await until(() => stream.resync, "initial Browser Source resync");
  assert.equal(stream.resync, packageId);
  return {
    stream,
    close() { socket.close(); sockets.delete(socket); },
    async progress(phase) {
      const previous = stream.count;
      await until(() => stream.count >= previous + 5 || stream.failure, phase + " frame delivery");
      assert.equal(stream.failure, null);
      assert.equal(socket.readyState, WebSocket.OPEN);
      log(phase, { sequence: stream.last, received: stream.count, packageId, port: endpoint.port });
    }
  };
}

try {
  let tracking = await start("trackingHost");
  const autonomous = await start("autonomousHost");
  assert.notEqual(tracking.pid, autonomous.pid);
  const [x, y] = await Promise.all([register(tracking, "x"), register(autonomous, "y")]);
  const lists = await Promise.all([tracking, autonomous].map(host => host.control(api => api.characters.read())));
  assert.deepEqual(lists[0], lists[1]);
  assert.equal(lists[0].status.selectedModelId, null);
  assert.deepEqual(lists[0].list.models.map(m => m.modelId).sort(), [x, y].sort());
  log("shared-list", lists[0]);
  await select(tracking, x, trackingView);
  await select(autonomous, y, autonomousView);
  await verify(tracking, x, "pkg_x", trackingView);
  await verify(autonomous, y, "pkg_y", autonomousView);
  const aUrl = await browserUrl(autonomous);
  const tUrl = await browserUrl(tracking);
  assert.notEqual(aUrl.port, tUrl.port);
  const receiver = await subscribe(aUrl, "pkg_y");
  const unchanged = async phase => {
    await receiver.progress(phase);
    await verify(autonomous, y, "pkg_y", autonomousView);
    const status = await autonomous.control(api => api.browserSource.getStatus());
    assert(status.browserSourceUrl === aUrl.href, "Autonomous URL changed");
    assert.equal(status.connectedClientCount, 1);
  };
  await unchanged("before-exchange");
  // Both slots now show the same model with distinct compositions.
  await select(tracking, y, exchangedView);
  await verify(tracking, y, "pkg_y", exchangedView);
  await unchanged("after-exchange");
  await select(tracking, x);
  await verify(tracking, x, "pkg_x", trackingView);
  await select(tracking, y);
  await verify(tracking, y, "pkg_y", exchangedView);
  await tracking.control(api => api.outputs.setEnabled("browser", false));
  await verify(tracking, y, "pkg_y", exchangedView, "stopped");
  await quit(tracking);
  await unchanged("tracking-exited");
  tracking = await start("trackingHost", "stopped");
  await until(async () => (await tracking.control(api => api.runtimeExport.getLoadedPayload()))?.summary.packageId === "pkg_y",
    "automatic model restore");
  await verify(tracking, y, "pkg_y", exchangedView, "stopped");
  await tracking.control(api => api.outputs.setEnabled("browser", true));
  await verify(tracking, y, "pkg_y", exchangedView);
  const restoredUrl = await browserUrl(tracking);
  assert(restoredUrl.href === tUrl.href, "Tracking URL changed after restart");
  const restored = await subscribe(restoredUrl, "pkg_y");
  assert.deepEqual(restored.stream.transform, exchangedView);
  log("restored-resync", { packageId: restored.stream.resync, transform: restored.stream.transform });
  restored.close();
  await unchanged("tracking-restarted");
  await quit(tracking);
  await unchanged("tracking-exited-again");
  receiver.close();
  await quit(autonomous);
  report.passed = true;
} catch (error) {
  report.failure = error.stack;
  process.exitCode = 1;
} finally {
  for (const socket of sockets) socket.close();
  for (const host of running) {
    try { await host.quit(); } catch { await host.abort(); }
  }
  await writeFile(join(dir, "report.json"), JSON.stringify(report, null, 2));
  console.log(report.passed ? "PASS" : "FAIL: see local report.json");
}
