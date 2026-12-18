// Node 24 / Windows x64. Only an explicit W2 invocation may start local processes.
import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same, promisify } from "node:util";
import { readers } from "../../migration/audit.mjs";
import { remieDirectory, verifyRemie } from "../../migration/remie.mjs";
import { bounded } from "../observe/common.mjs";
import { approvedSource, check, createRun, inputs, json, makeEndpoints, neutralClips, normalEndpoints, pinCalibration,
  prepare, readPlan, regular, restored, roles, verifiedApp, verifyEndpoints } from "./guard.mjs";
import { inputReady, outputReady, ownerPid, round } from "./scenario.mjs";

const stage = resolve(import.meta.dirname, "../../../player-stage-phase3/stage");
let phase = "arguments";

export function summaryLine(event, summary) {
  check(["ready", "exit", "initial", "three", "returned", "restart", "hostStopped", "partnerStopped",
    "restored", "complete", "replay"].includes(event));
  return JSON.stringify({ event, summary }, (key, value) => {
    // Observation results are numeric measurements and flags. Never persist a raw
    // IPC object, network endpoint, model path or Playwright exception.
    if (typeof value === "string") check(key === "event" && value === event || key === "role" && roles.includes(value));
    else if (typeof value === "number") check(Number.isFinite(value));
    return value;
  });
}

async function powershell(script, args = []) {
  const { stdout, stderr } = await promisify(execFile)("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", script, ...args
  ], { windowsHide: true, timeout: 15000, maxBuffer: 4096 });
  check(!stderr.trim());
  return JSON.parse(stdout);
}

async function idle(args = []) {
  check(await powershell(join(import.meta.dirname, "idle.ps1"), args) === true);
}

// Probe only the three freshly chosen loopback ports. No socket connects to a saved target.
// Player could still fall back after the probe, so verify actual ports before observing.
async function probe(endpoints) {
  verifyEndpoints(endpoints, normalEndpoints());
  for (const { preferredPort } of endpoints) {
    const server = createServer(socket => socket.destroy());
    await new Promise((ok, fail) => {
      server.once("error", fail);
      server.listen({ port: preferredPort, host: "127.0.0.1", exclusive: true }, () => server.close(ok));
    });
  }
}

async function allocate() {
  const normal = normalEndpoints();
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const endpoints = makeEndpoints(Array.from({ length: 3 }, () => randomInt(51000, 65536)), normal);
      await probe(endpoints);
      return endpoints;
    } catch (error) {
      if (error.code && !["EACCES", "EADDRINUSE"].includes(error.code)) throw error;
    }
  }
  throw Error("Ports unavailable");
}

export function launchOptions({ appDir, dir, data, slots }, role) {
  const slot = slots[role];
  check(roles.includes(role) && /^test-[a-f0-9-]{36}$/.test(slot));
  const env = { APPDATA: dir, LOCALAPPDATA: dir, TEMP: dir, TMP: dir };
  for (const key of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "ProgramFiles", "ProgramFiles(x86)",
    "ProgramData", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "USERPROFILE", "USERNAME", "USERDOMAIN"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (role === "trackingHost") {
    env.STAGE_TEST_2D_FRAME_TIMES = join(dir, "twod");
    env.STAGE_TEST_FRAME_TIMES = join(dir, "unity");
  }
  return {
    executablePath: join(appDir, "Runtime Player.exe"), env, cwd: dir, timeout: 30000,
    args: ["--user-data-dir=" + data, "--profile=" + slot, "--role=" + role,
      "--remote-debugging-address=127.0.0.1", "--disable-background-networking",
      "--disable-renderer-backgrounding", "--disable-background-timer-throttling"]
  };
}

async function adapter(ctx, plan, record) {
  const { data, slots, endpoints: [, browser, channel], appDir, dir } = ctx;
  const { _electron } = createRequire(resolve(stage, "../../../apps/editor/package.json"))("@playwright/test");
  const { until } = await import("../../../player-stage-phase3/stage/w3-player.mjs");
  const { button, displayed } = await import("../../../player-stage-phase3/stage/w4-dual-common.mjs");
  const { openPartner } = await import("../observe/partner.mjs");
  const { openHost } = await import("../observe/host.mjs");
  const live = {};
  const checkOwnership = () => idle(["-AppDir", appDir, "-RunnerId", String(process.pid),
    "-Tracking", String(live.trackingHost ?? 0), "-Autonomous", String(live.autonomousHost ?? 0)]);
  const view = (control, model) => bounded(() => displayed(control, model), 70000);

  async function outputs({ control, role }) {
    const port = role === "trackingHost" ? null : browser.preferredPort;
    await until(async () => {
      const state = await bounded(() => control.evaluate(async () => ({
        outputs: await window.runtimePlayer.outputs.getStatus(),
        browser: await window.runtimePlayer.browserSource.getStatus()
      })));
      return outputReady(state, slots[role], port);
    }, "restored outputs", 30000);
  }

  async function player(role, action) {
    phase = "launch-" + role;
    await checkOwnership();
    const slot = regular(join(data, "slots", slots[role]), true);
    const lock = join(slot, "slot.lock");
    check(!existsSync(lock));
    const app = await _electron.launch(launchOptions(ctx, role));
    const child = app.process();
    const ended = () => child.exitCode !== null || child.signalCode !== null;
    let control;
    try {
      const initial = await bounded(() => app.evaluate(({ app }) => ({
        pid: process.pid, slot: app.getPath("userData"), packaged: app.isPackaged, archive: app.getAppPath()
      })));
      const owner = json(lock);
      check(initial.slot === slot && initial.packaged && initial.archive === join(appDir, "resources/app.asar") &&
        owner.pid === initial.pid && owner.role === role);
      control = await until(() => app.windows().find(p => p.url().endsWith("/control/index.html")), "Control");
      control.setDefaultTimeout(10000);
      live[role] = initial.pid;
      const session = { role, control, app, slot: slots[role], pid: initial.pid };
      phase = "base-" + role;
      const current = plan[role].model;
      check(same(await view(control, current), plan[role].framing[current.modelId]));
      phase = "outputs-" + role;
      await outputs(session);
      record("ready", { role });
      await action(session);
      check(!control.isClosed() && (await bounded(() => control.pageErrors())).length === 0);
    } finally {
      try {
        if (control && !control.isClosed()) {
          const window = await bounded(() => app.browserWindow(control));
          await bounded(() => window.evaluate(win => { setImmediate(() => win.close()); }));
          await until(ended, "graceful quit", 20000);
        }
      } finally {
        if (!ended()) await bounded(() => app.close(), 40000);
      }
      await until(ended, "Player exit");
      check(child.exitCode === 0 && !existsSync(lock));
      delete live[role];
      record("exit", { role, unlocked: true });
    }
  }

  async function children({ pid, slot }) {
    return powershell(join(stage, "w5-children.ps1"), [
      "-ParentId", String(pid), "-AppDir", appDir, "-Sender", "RiggingLab-Stage-" + slot
    ]);
  }
  async function validate(host, partner, kind) {
    phase = "verify-" + kind;
    for (const session of [host, partner]) {
      const { model, framing } = plan[session.role];
      const current = session === host && kind === "3d" ? plan.three : model;
      check(same(await view(session.control, current), framing[current.modelId]));
      await outputs(session);
    }
    const info = await bounded(() => host.control.evaluate(async () => ({
      input: await window.runtimePlayer.input.getStatus(), profile: await window.runtimePlayer.inputProfile.getStatus(),
      mapping: await window.runtimePlayer.modelMapping.getStatus()
    })));
    check(inputReady(info, plan.profile, kind));
    check((await children(partner)).length === 0);
    const pid = ownerPid(await children(host), kind);
    if (kind === "3d") regular(join(data, "slots", host.slot, "stage3d.log"));
    return pid;
  }
  return {
    player, validate, record, outputs, children,
    openHost() {
      phase = "receiver";
      return openHost({ dir, slot: slots.trackingHost });
    },
    openPartner({ control, slot }) {
      phase = "partner";
      const { framing, model } = plan.autonomousHost;
      return openPartner({
        control, slot, browser, channel, dir, expectedView: framing[model.modelId], neutral: ctx.neutral,
        report(step) {
          check(/^[a-z-]{1,32}$/.test(step));
          phase = step;
        }
      });
    },
    async switchModel({ control }, kind, mark) {
      phase = "switch-" + kind;
      await checkOwnership();
      const next = kind === "3d" ? plan.three : plan.trackingHost.model;
      await control.getByRole("combobox", { name: "Model", exact: true }).selectOption(next.modelId);
      await mark?.();
      await button(control, "Show on Stage").click();
    }
  };
}

async function main(args) {
  const request = inputs(args);
  check(process.platform === "win32" && process.arch === "x64" && !process.env.DEBUG && !process.env.PWDEBUG);
  phase = "preflight";
  await idle();
  const source = approvedSource(request);
  const plan = readPlan(source);
  for (const { directoryPath } of [plan.three, plan.trackingHost.model, plan.autonomousHost.model]) {
    check(/^[A-Za-z]:\\/.test(directoryPath));
    regular(directoryPath, true);
  }
  const api = await readers();
  check(plan.three.directoryPath === remieDirectory &&
    (await verifyRemie(api, remieDirectory, true)).packageId === plan.three.packageId);
  const appDir = await verifiedApp(request);
  const endpoints = await allocate();
  const run = createRun();
  const ctx = { ...prepare(run, source, endpoints), neutral: neutralClips(source) };
  console.log("Isolated run", basename(run));
  const record = (event, summary) => {
    const line = summaryLine(event, summary);
    appendFileSync(join(run, "observation.jsonl"), line + "\n");
    console.log(event);
  };
  for (const restart of [false, true]) {
    phase = restart ? "restart" : "first";
    const dir = join(run, phase);
    mkdirSync(dir);
    process.env.TEMP = process.env.TMP = regular(dir, true);
    const io = await adapter({ ...ctx, appDir, dir }, plan, record);
    if (restart) await verifiedApp(request);
    restored(ctx, !restart, api);
    await probe(endpoints);
    await idle();
    try {
      if (!request.replay) await round(io, restart);
      else {
        const { runReplay } = await import("../input/replay.mjs");
        const excludedPorts = [17308, 17309, 17310, 49983,
          ...[...normalEndpoints(), ...endpoints].map(config => config.preferredPort)];
        await runReplay({ io, dir, slot: ctx.slots.trackingHost, plan, restart, excludedPorts });
      }
    } finally {
      await idle();
    }
    phase = "persistence";
    if (request.replay && !restart) await pinCalibration(ctx, plan.profile, api);
    restored(ctx, false, api);
    approvedSource(request);
    record("restored", { restart });
  }
  await verifiedApp(request);
  await verifyRemie(api, remieDirectory, true);
  record("complete", { sourceIntact: true, packageIntact: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); }
  catch {
    console.error("Isolated verification failed at " + phase + ". No normal process will be stopped.");
    process.exitCode = 1;
  }
}
