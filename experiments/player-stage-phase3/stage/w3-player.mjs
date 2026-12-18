import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { checkSpout2Resources } from "../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";

const root = import.meta.dirname;
const { _electron } = createRequire(join(root, "../../../apps/editor/package.json"))("@playwright/test");
export const json = path => JSON.parse(readFileSync(path, "utf8"));
export const sha = path => createHash("sha256").update(readFileSync(path)).digest("hex");

export async function until(check, description, timeout = 15000) {
  const end = performance.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (performance.now() < end);
  throw new Error("Timed out waiting for " + description);
}

export async function verifyPackage(build, dir, missing) {
  assert.match(build, /^player-[a-zA-Z0-9]{6}$/);
  const project = join(root, "local", build);
  const manifest = json(join(project, "manifest.json"));
  const app = join(project, "win-unpacked");
  const resources = join(app, "resources");
  assert.equal(realpathSync(app), app);
  assert.equal(sha(join(app, "Runtime Player.exe")), manifest.sha256.exe);
  assert.equal(sha(join(resources, "app.asar")), manifest.sha256.asar);
  assert.equal(sha(join(project, "out/main/main.js")), manifest.sha256.main);
  for (const kind of ["stage3d", "spout2"]) {
    for (const [file, hash] of Object.entries(manifest[kind])) {
      const path = join(resources, kind, file);
      assert.equal(realpathSync(path), path);
      assert.equal(sha(path), hash, file);
    }
  }
  await checkSpout2Resources(join(resources, "spout2"), true);
  await checkStage3dResources(join(resources, "stage3d"), true);
  const product = join(resources, "stage3d/Stage3D_Data/app.info");
  assert.deepEqual(readFileSync(product, "utf8").trim().split(/\r?\n/), ["RiggingLab", "Stage3D-isolated"]);
  if (!missing) return app;
  const copy = join(dir, "without-3d");
  cpSync(app, copy, { recursive: true, filter: src => src !== join(resources, "stage3d") });
  assert(!existsSync(join(copy, "resources/stage3d")));
  assert.equal(sha(join(copy, "resources/app.asar")), manifest.sha256.asar);
  await checkSpout2Resources(join(copy, "resources/spout2"), true);
  return copy;
}

export function setup(dir) {
  const slotName = "test-" + randomUUID();
  const profile = join(dir, "data");
  const slot = join(profile, "slots", slotName);
  mkdirSync(slot, { recursive: true });
  assert.equal(realpathSync(slot), slot);
  return { dir, profile, slot, name: "RiggingLab-Stage-" + slotName };
}

export function disableOutputs(slot) {
  mkdirSync(join(slot, "outputs"), { recursive: true });
  for (const kind of ["browser", "spout2"]) {
    writeFileSync(join(slot, "outputs", kind + ".json"), JSON.stringify({ version: 1, enabled: false }), { flag: "wx" });
  }
}

export async function withPlayer(options, verify) {
  const { appDir, dir, profile, slot, name, record, role = "trackingHost" } = options;
  assert(["trackingHost", "autonomousHost"].includes(role));
  const executablePath = join(appDir, "Runtime Player.exe");
  const stageExe = join(appDir, "resources/stage3d/Stage3D.exe");
  const slotName = basename(slot);
  assert.equal(slot, join(dir, "data/slots", slotName));
  assert.match(slotName, /^test-[a-f0-9-]{36}$/);
  const env = { ...process.env, APPDATA: dir, LOCALAPPDATA: dir };
  for (const key of ["ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "STAGE_TEST_CAPTURE_DIR", "STAGE_TEST_FRAME_TIMES", "STAGE_TEST_2D_FRAME_TIMES", "STAGE_TOKEN"]) {
    delete env[key];
  }
  if (options.measureFrames === true) {
    assert.equal(realpathSync(dir), dir);
    assert.match(dir.slice(join(root, "local").length), /^\\w5-[A-Za-z0-9]{6}\\(trackingHost|autonomousHost)$/);
    assert(dir.startsWith(join(root, "local", "w5-")) && basename(dir) === role);
    env.STAGE_TEST_2D_FRAME_TIMES = join(dir, "twod");
    if (role === "trackingHost") env.STAGE_TEST_FRAME_TIMES = join(dir, "unity");
  }
  const app = await _electron.launch({
    executablePath, cwd: dir, env, timeout: 30000,
    args: ["--user-data-dir=" + profile, "--profile=" + slotName, "--role=" + role,
      "--remote-debugging-address=127.0.0.1", "--disable-background-networking",
      "--disable-renderer-backgrounding", "--disable-background-timer-throttling"]
  });
  const processHandle = app.process();
  // Playwright's Windows launcher may return the shell handle instead of the Player PID.
  const pid = await app.evaluate(() => process.pid);
  const lockPath = join(slot, "slot.lock");
  const preview = async action => {
    const { stdout } = await promisify(execFile)("pwsh.exe", [
      "-NoProfile", "-NonInteractive", "-File", join(root, "w3-preview.ps1"), "-ParentId", String(pid),
      "-Executable", stageExe, "-Log", join(slot, "stage3d.log"), "-Action", action
    ], { windowsHide: true, timeout: 10000 });
    if (action === "Absent") return;
    const response = JSON.parse(stdout);
    record("preview-action", { ...response, action });
    return response;
  };
  let control;
  const capture = async label => {
    assert.match(label, /^[a-z0-9-]+$/);
    await control.evaluate(() => document.fonts.ready);
    await control.screenshot({ path: join(dir, label + ".png"), fullPage: true, timeout: 6000 });
    record("control-capture", { label });
  };
  try {
    control = await until(() => app.windows().find(page => page.url().endsWith("/control/index.html")), "Control");
    control.setDefaultTimeout(10000);
    const initial = await app.evaluate(({ app }) => ({
      slot: app.getPath("userData"), packaged: app.isPackaged, archive: app.getAppPath()
    }));
    assert.deepEqual(initial, { slot, packaged: true, archive: join(appDir, "resources/app.asar") });
    const lock = json(lockPath);
    assert.equal(lock.pid, pid);
    assert.equal(lock.role, role);
    const outputs = await until(async () => {
      const status = await control.evaluate(() => window.runtimePlayer.outputs.getStatus());
      assert.equal(status.senderName, name);
      return status.browser.state === "stopped" &&
        (options.restoreSpout2 === true || status.spout2.state === "stopped") && status;
    }, "disabled outputs");
    if (role === "trackingHost") {
      const input = await control.evaluate(() => window.runtimePlayer.input.getStatus());
      assert.equal(input.connectionState, "idle");
    }
    record("player-ready", { pid, name, role, spout2: outputs.spout2.state });
    await verify({ ...options, control, app, preview, capture, pid, role });
    if (options.crashExpected !== true || !control.isClosed()) {
      assert.equal((await control.pageErrors()).length, 0, "Control renderer errors");
    }
  } catch (error) {
    if (control) await capture("failure").catch(() => {});
    throw error;
  } finally {
    const ended = () => processHandle.exitCode !== null || processHandle.signalCode !== null;
    try {
      if (control && !control.isClosed()) {
        const window = await app.browserWindow(control);
        await window.evaluate(win => { setImmediate(() => win.close()); });
        await until(ended, "Control close and Stage shutdown", 20000);
      } else if (!ended()) await app.close();
    } finally {
      if (!ended()) await app.close();
      await until(ended, "Player exit");
      if (options.crashExpected === true) {
        await until(() => preview("Absent").then(() => true, () => false), "3D child after crash");
      } else {
        await preview("Absent");
        assert.equal(processHandle.exitCode, 0);
        assert(!existsSync(lockPath), "Profile lock still present");
      }
      record("player-exit", { pid, code: processHandle.exitCode, lock: existsSync(lockPath) });
    }
  }
}
