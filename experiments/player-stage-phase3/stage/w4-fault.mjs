// node experiments/player-stage-phase3/stage/w4-fault.mjs player-XXXXXX [--run|--neighbor|--quit] [--check-disconnect]
// No flag: verify disposable copies + the ownership guard. No Player, Unity or helper process.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";
import { startMonitor } from "../frame/w4/monitor.mjs";
import { disableOutputs, json, setup, sha, until, verifyPackage, withPlayer } from "./w3-player.mjs";
import { button, choose, displayed, register, state } from "./w4-dual-common.mjs";

const [build, mode = "--prepare", ...extra] = process.argv.slice(2);
const checkDisconnect = extra.length === 1 && extra[0] === "--check-disconnect";
assert(["--prepare", "--run", "--neighbor", "--quit"].includes(mode) && (!extra.length || checkDisconnect));
if (checkDisconnect) assert(["--run", "--neighbor"].includes(mode));
const local = join(import.meta.dirname, "local");
assert.equal(realpathSync(local), local);
const dir = mkdtempSync(join(local, "w4-fault-"));
const env = setup(dir);
const { slot, name } = env;
const started = performance.now();
function record(event, details = {}) {
  const line = JSON.stringify({ event, utc: new Date().toISOString(), ms: Math.round(performance.now() - started), ...details });
  appendFileSync(join(dir, "events.jsonl"), line + "\n");
  console.log(line);
}

async function guard(action, parent, child) {
  const args = ["-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "w4-fault-owner.ps1"),
    "-Run", basename(dir), "-SlotName", basename(slot), "-Action", action];
  if (parent) args.push("-ParentId", String(parent));
  if (child) args.push("-ChildId", String(child));
  const { stdout } = await promisify(execFile)("pwsh.exe", args, { windowsHide: true, timeout: 30000 });
  const result = JSON.parse(stdout);
  record(action, result);
  return result;
}

async function checkExited(parent) {
  const result = await guard("Reap", parent);
  assert(!result.cleanup && !result.orphan && !result.inspector, "Helper or child outlived Player");
}

function checkedInspector(result) {
  assert(Number.isSafeInteger(result.inspector) && result.inspector > 0);
  assert.equal(result.inspectorExit, 0);
}

const source = join(import.meta.dirname, "../export/local/model");
const source2d = join(import.meta.dirname, "../frame/real/local/run-hy6RKD/model");
const model2d = join(dir, "model-2d");
const model3d = join(dir, "model-3d");
const manifest = join(model3d, "model.stage3d.json");
const bundle = join(model3d, "avatar.bundle");
const selection = join(slot, "stage-selection/runtime-player.json");
const appDir = join(dir, "without-3d");
const runtime = join(appDir, "resources/stage3d");
const helper = join(appDir, "resources/spout2/spout2-sender.exe");

async function installRuntime() {
  assert(!existsSync(runtime));
  cpSync(join(local, build, "win-unpacked/resources/stage3d"), runtime, { recursive: true });
  for (const [file, hash] of Object.entries(json(join(local, build, "manifest.json")).stage3d)) {
    const copy = join(runtime, file);
    assert.equal(realpathSync(copy), copy);
    assert.equal(sha(copy), hash);
  }
  await checkStage3dResources(runtime, true);
  record("runtime-installed");
}

function restoreBundle() {
  assert.equal(realpathSync(model3d), model3d);
  copyFileSync(join(source, "avatar.bundle"), bundle);
  assert.equal(realpathSync(bundle), bundle);
  assert.equal(sha(bundle), json(manifest).sha256);
  record("model-restored", { sha256: sha(bundle) });
}

async function prepare() {
  record("start", { dir, build, mode, name });
  assert.equal(await verifyPackage(build, dir, true), appDir);
  const { sha256, spout2 } = json(join(local, build, "manifest.json"));
  assert.equal(sha(join(appDir, "Runtime Player.exe")), sha256.exe);
  assert.equal(sha(helper), spout2["spout2-sender.exe"]);
  record("verified", { ...sha256, helper: sha(helper) });
  assert.equal(realpathSync(source), source);
  assert.equal(realpathSync(source2d), source2d);
  cpSync(source2d, model2d, { recursive: true });
  assert.equal(json(join(model2d, "runtime-export.json")).sourcePackage.packageRevision, 2242);
  mkdirSync(model3d);
  copyFileSync(join(source, "model.stage3d.json"), manifest);
  restoreBundle();
  disableOutputs(slot);
  assert.deepEqual(await guard("Validate"), {
    player: join(appDir, "Runtime Player.exe"), runtime: join(runtime, "Stage3D.exe"), log: join(slot, "stage3d.log")
  });
}

async function sender(label, present, target = name) {
  assert.match(target, /^RiggingLab-Stage-test-[a-f0-9-]{36}$/);
  const { stdout, stderr } = await promisify(execFile)(helper, ["inspect", target],
    { windowsHide: true, timeout: 5000, maxBuffer: 4096 });
  assert.equal(stderr.trim(), "");
  const result = JSON.parse(stdout);
  record("sender", { label, ...result });
  const size = target === name ? { width: 1080, height: 1920 } : { width: 64, height: 48 };
  assert.deepEqual(result, present
    ? { name: target, state: "present", ...size, dxgiFormat: 28 }
    : { name: target, state: "absent" });
}

async function output(control, label, enabled) {
  await until(async () => {
    const status = await control.evaluate(() => window.runtimePlayer.outputs.getStatus());
    assert.equal(status.senderName, name);
    assert.equal(status.browser.state, "stopped");
    if (status.spout2.error) {
      record("output-error", { label, error: status.spout2.error });
      throw Error("Spout2 failure during " + label);
    }
    return status.spout2.enabled === enabled && status.spout2.state === (enabled ? "running" : "stopped");
  }, "output " + label);
  await sender(label, enabled);
}

const select = (control, model) => control.evaluate(id => window.runtimePlayer.characters.select(id), model.modelId);
async function failure(session, label, requested, saved, reason) {
  const { control, preview, capture } = session;
  const status = await until(async () => {
    const { status } = await state(control);
    return !status.loading && status.errorMessage && reason.test(status.errorMessage) && status;
  }, label + " selection failure", 35000);
  record("empty", { label, ...status });
  assert.equal(status.requestedModelId, requested.modelId);
  assert.equal(status.displayedModelId, null);
  assert.equal(status.displayedKind, null);
  assert.equal(status.savedModelId, saved.modelId);
  assert.equal(json(selection).selectedModelId, saved.modelId);
  await preview("Absent");
  await button(control, "Retry Selection").waitFor();
  if (checkDisconnect && label === "child-crash") {
    const message = "Lost connection to the 3D runtime. Choose Retry Selection to restart it.";
    assert.equal(status.errorMessage, message);
    await control.getByText(message, { exact: true }).first().waitFor({ state: "visible" });
    record("disconnect-visible", { message });
  }
  await capture(label);
}

async function retry(session, model) {
  const { control, preview } = session;
  await button(control, "Retry Selection").click();
  await until(async () => !(await state(control)).status.errorMessage, "retry started");
  await displayed(control, model);
  if (checkDisconnect) {
    await control.getByText("Lost connection to the 3D runtime.", { exact: false }).first().waitFor({ state: "hidden" });
  }
  const { playerProcessId } = await preview("Inspect");
  record("retried", { id: model.modelId, child: playerProcessId });
  return playerProcessId;
}

async function cancelAndReselect({ control, pid, preview }, two, three) {
  // Control disables duplicate clicks during load. Exercise the same preload
  // channel from Control without depending on a particular button timing.
  const watching = guard("Watch", pid);
  await Promise.race([watching, until(() => existsSync(join(dir, "watching")), "watcher ready")]);
  const launch = select(control, three);
  const { child } = await watching;
  const { status } = await state(control);
  const [first, last] = await Promise.all([launch, select(control, two)]);
  record("cancel", { child, status, first, last });
  assert(status.loading && status.requestedModelId === three.modelId && status.savedModelId === two.modelId);
  assert.equal(first.result, "superseded");
  assert.equal(last.result, "loaded");
  await displayed(control, two);
  await preview("Absent");
  const ids = [three, three, two, three, two].map(model => model.modelId);
  const results = await control.evaluate(ids =>
    Promise.all(ids.map(id => window.runtimePlayer.characters.select(id))), ids);
  record("rapid", { ids, results });
  assert.deepEqual(results.map(reply => reply.result), [...ids.slice(1).map(() => "superseded"), "loaded"]);
  await displayed(control, two);
  await preview("Absent");
  assert.equal(json(selection).selectedModelId, two.modelId);
}

async function quitDuringLoad(config) {
  await installRuntime();
  let two, three;
  async function closeAfter(label, action) {
    let parent;
    try {
      // withPlayer requests normal Control close as soon as this callback returns.
      await withPlayer({ ...config, restoreSpout2: !!three }, async session => {
        parent = session.pid;
        await action(session);
      });
    } finally {
      if (parent) await checkExited(parent);
    }
    await sender(label, false);
    assert(!existsSync(join(slot, "slot.lock")));
  }
  await closeAfter("seed-3d", async session => {
    const { control } = session;
    three = await register(session, "3d");
    two = await register(session, "2d", three.characterId);
    await choose(control, three);
    await button(control, "Start Spout2").click();
    await output(control, "saved-running", true);
  });
  assert.equal(json(selection).selectedModelId, three.modelId);
  await closeAfter("startup-closed", async ({ control }) => {
    const status = await until(async () => {
      const { status } = await state(control);
      return status.requestedModelId === three.modelId && status;
    }, "startup restoration");
    record("close-startup", { status });
    assert(status.loading && status.savedModelId === three.modelId && status.displayedModelId === null);
  });
  assert.equal(json(selection).selectedModelId, three.modelId);
  await closeAfter("exchange-closed", async ({ control, preview, pid }) => {
    await displayed(control, three);
    await output(control, "restored-after-early-close", true);
    await choose(control, two);
    await preview("Absent");
    await output(control, "before-exchange", true);
    const watching = guard("Watch", pid);
    await Promise.race([watching, until(() => existsSync(join(dir, "watching")), "watcher ready")]);
    await control.getByRole("combobox", { name: "Model", exact: true }).selectOption(three.modelId);
    await button(control, "Show on Stage").click();
    const { child } = await watching;
    const { status } = await state(control);
    record("close-exchange", { child, status });
    assert(status.loading && status.requestedModelId === three.modelId && status.savedModelId === two.modelId);
  });
  assert.equal(json(selection).selectedModelId, two.modelId);
}

async function scenarios(session) {
  const { control, pid, preview } = session;
  const two = await register(session, "2d");
  await choose(control, two);
  const three = await register(session, "3d", two.characterId);
  assert.equal((await select(control, three)).result, "error");
  await failure(session, "missing", three, two, /Stage3D\.exe/);
  await installRuntime();
  try {
    appendFileSync(bundle, "corrupt disposable copy");
    assert.notEqual(sha(bundle), json(manifest).sha256);
    record("corrupt-copy", { sha256: sha(bundle) });
    await button(control, "Retry Selection").click();
    await failure(session, "corrupt", three, two, /registered files/);
  } finally {
    restoreBundle();
  }
  await retry(session, three);
  await choose(control, two);
  await preview("Absent");
  await cancelAndReselect(session, two, three);
  await choose(control, three);
  const { playerProcessId: child } = await preview("Inspect");
  await sender("before-output", false);
  await button(control, "Start Spout2").click();
  await output(control, "before-child-crash", true);
  const killed = await guard("KillChild", pid, child);
  assert(!killed.cleanup && killed.childExit !== 0);
  await failure(session, "child-crash", three, three, /3D/i);
  await sender("child-exited", false);
  checkedInspector(killed);
  const restarted = await retry(session, three);
  assert.notEqual(restarted, child);
  await output(control, "before-parent-crash", true);
  const result = await guard("KillParent", pid, restarted);
  await until(() => control.isClosed(), "Control disconnected");
  await sender("parent-exited", false);
  assert.notEqual(result.parentExit, 0);
  assert(!result.cleanup, "Child needed manual cleanup after Player exit");
  checkedInspector(result);
  return three;
}

async function neighbor(config) {
  await installRuntime();
  const other = "RiggingLab-Stage-test-" + randomUUID();
  await sender("neighbor-before", false, other);
  const environment = { ...process.env };
  delete environment.STAGE_TEST_FRAME_TIMES;
  delete environment.STAGE_TEST_2D_FRAME_TIMES;
  const marker = spawn(helper, ["send", other, "64", "48"], {
    cwd: dir, windowsHide: true, env: environment, stdio: ["pipe", "pipe", "inherit"]
  });
  const closed = once(marker, "close");
  const lines = createInterface({ input: marker.stdout });
  let parent, monitor;
  try {
    const ready = once(lines, "line", { signal: AbortSignal.timeout(10000) });
    const sent = new Promise((resolve, reject) => {
      marker.stdin.once("error", reject);
      marker.stdin.write(Buffer.alloc(64 * 48 * 4, 255), resolve);
    });
    const [[line]] = await Promise.race([Promise.all([ready, sent]), closed.then(() => assert.fail("marker exited"))]);
    assert.deepEqual(JSON.parse(line), { name: other, width: 64, height: 48 });
    record("neighbor-start", { pid: marker.pid, name: other });
    await sender("neighbor-ready", true, other);
    monitor = await startMonitor({ name, width: 1080, height: 1920, record });
    await monitor.expectAbsent("initial");
    await withPlayer(config, async session => {
      const { control, pid, preview } = session;
      parent = pid;
      const three = await register(session, "3d");
      await choose(control, three);
      const { playerProcessId } = await preview("Inspect");
      await button(control, "Start Spout2").click();
      await output(control, "before-child-crash", true);
      const first = await monitor.capture("before-crash");
      assert(!first.zero);
      await sender("neighbor-before-crash", true, other);
      const lost = await guard("KillChild", pid, playerProcessId);
      assert(!lost.cleanup && lost.childExit !== 0);
      await failure(session, "child-crash", three, three, /3D/i);
      await sender("neighbor-after-crash", true, other);
      await monitor.expectAbsent("mapping-gone");
      // An inconsistent registry must still exercise Retry and record its actual result.
      const absent = await sender("child-exited", false).then(() => true, error => {
        record("inspect-failed", { code: error.code, reason: error.stderr?.trim() });
        return false;
      });
      try {
        const next = await retry(session, three);
        assert.notEqual(next, playerProcessId);
        await output(control, "recovered", true);
        const after = await monitor.capture("recovered");
        assert(!after.zero && after.connection > first.connection);
        record("receiver-reconnected", { pid: monitor.pid, before: first.connection, after: after.connection });
      } finally {
        await sender("neighbor-after-retry", true, other);
        const { status } = await state(control);
        const { spout2 } = await control.evaluate(() => window.runtimePlayer.outputs.getStatus());
        record("neighbor-retry", { status, spout2 });
      }
      assert(absent, "Sender did not disappear before retry");
      checkedInspector(lost);
    });
    await sender("neighbor-still-open", true, other);
    await sender("after-shutdown", false);
    await monitor.expectAbsent("final");
  } finally {
    lines.close();
    marker.stdin.end();
    const timer = setTimeout(() => marker.kill(), 5000);
    try {
      const [code] = await closed;
      record("neighbor-exit", { pid: marker.pid, code });
      assert.equal(code, 0);
      await sender("neighbor-closed", false, other);
      await sender("after-neighbor-closed", false);
    } finally {
      clearTimeout(timer);
      try { await monitor?.stop(); }
      finally { if (parent) await checkExited(parent); }
    }
  }
}

async function run() {
  const config = { ...env, appDir, record, model2d, manifest };
  if (mode === "--neighbor") return neighbor(config);
  if (mode === "--quit") return quitDuringLoad(config);
  let three, previous;
  try {
    await withPlayer({ ...config, crashExpected: true }, async session => {
      previous = session.pid;
      three = await scenarios(session);
    });
  } finally {
    if (previous) await checkExited(previous);
  }
  assert.equal(json(selection).selectedModelId, three.modelId);
  await withPlayer({ ...config, restoreSpout2: true }, async ({ pid, control, preview, capture }) => {
    assert.notEqual(pid, previous);
    await displayed(control, three);
    await preview("Inspect");
    await output(control, "restored", true);
    await capture("restored");
    await button(control, "Stop Spout2").click();
    await output(control, "stopped", false);
  });
  await sender("after-shutdown", false);
}

try {
  await prepare();
  if (mode === "--prepare") await installRuntime();
  else await run();
  record("complete");
} catch (error) {
  record("failed", { code: error.code ?? error.name });
  throw error;
}
