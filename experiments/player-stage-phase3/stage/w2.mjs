// Node 24: node --experimental-transform-types experiments/player-stage-phase3/stage/w2.mjs --check
// --static and --tracking each require an exclusive GPU slot and an isolated build.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";
import { createReceiver } from "../frame/receiver/receiver.mjs";
import { replay } from "./playback.mjs";
import { centered, exerciseStatic, exerciseTracking, portrait } from "./session-plan.mjs";

const [mode, ...extra] = process.argv.slice(2);
assert(["--check", "--static", "--tracking"].includes(mode) && !extra.length,
  "Specify --check (CPU), --static or --tracking");
const stage = import.meta.dirname;
const apps = join(stage, "../../../apps");
const build = join(apps, "player-3d/local/build-isolated");
const executable = join(build, "Stage3D.exe");
const plugin = join(build, "Stage3D_Data/Plugins/x86_64/StageSpout.dll");
const helper = join(apps, "runtime-player/native/spout2/out/isolated/spout2-sender-isolated.exe");
const helperHash = "d188e0ad00bb08f508472a304a167b6a45bdfa90ccff025a8bc3ad940670da99";
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");

// Resolve only the Player's extensionless TS imports, with no Electron or build output.
const player = new URL("../../../apps/runtime-player/src/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const source = id => import(new URL("main/" + id + ".ts", player));
const { readStage3dManifest } = await source("models/three-d/stage3d-manifest");
const { ThreeDTracking } = await source("controllers/tracking/three-d/three-d-tracking");
const { startThreeDRuntime } = await source("stage/three-d/three-d-runtime");
const { inspectSpout2Sender } = await source("outputs/spout2/spout2-inspect");
hook.deregister();

const local = join(stage, "local");
mkdirSync(local, { recursive: true });
assert.equal(realpathSync(local), local);
const directory = mkdtempSync(join(local, mode.slice(2) + "-"));
const origin = performance.now();
function record(event, details = {}) {
  const entry = { elapsedMs: performance.now() - origin, utc: new Date().toISOString(), event, ...details };
  appendFileSync(join(directory, "events.jsonl"), JSON.stringify(entry) + "\n");
  console.log(JSON.stringify(entry));
}

const abort = new AbortController();
const signal = abort.signal;
const deadline = setTimeout(() => abort.abort(new Error("Session deadline exceeded")), 90000);
process.once("SIGINT", () => abort.abort());
process.once("SIGTERM", () => abort.abort());

async function run() {
  record("prepare", { mode, run: basename(directory), node: process.version });
  const manifest = join(stage, "../export/local/model/model.stage3d.json");
  assert.equal(realpathSync(manifest), manifest);
  const { manifestPath, packageId: modelId, sha256 } = await readStage3dManifest(manifest);
  assert.equal(JSON.parse(readFileSync(manifest, "utf8")).motion?.version, 1);
  record("verified-model", { sha256, manifestSha256: digest(manifest) });
  const tracking = new ThreeDTracking({ userDataPath: join(directory, "profile") });
  await tracking.setProfile(null);
  if (mode === "--check") {
    let samples = 0;
    const detach = tracking.bind({ sendInput() { samples++; }, discardPendingInput() {} });
    try {
      await replay({ tracking, signal, record });
      record("cpu-checked", { samples });
    } finally {
      detach();
    }
    return;
  }

  for (const file of [helper, executable, plugin]) assert.equal(realpathSync(file), file);
  assertPrivateExecutable(helper, helperHash);
  const pluginHash = digest(plugin);
  assertPrivateExecutable(plugin, pluginHash);
  const name = "RiggingLab-Stage-test-" + randomUUID();
  const receiver = createReceiver({ name });
  record("isolated", { name, receiver: basename(receiver.directory), helperHash, pluginHash, exeHash: digest(executable) });
  const inspect = () => inspectSpout2Sender(helper, name);
  const absent = { state: "absent", name };
  assert.deepEqual(await inspect(), absent);

  const log = join(directory, "unity.log");
  const captureDirectory = join(directory, "reference");
  let runtime, detach, hiddenNotice = false;
  const preview = async (action) => {
    const pid = runtime.pid;
    await promisify(execFile)("pwsh.exe", [
      "-NoProfile", "-NonInteractive", "-File", join(stage, "preview.ps1"),
      "-ProcessId", String(pid), "-Action", action
    ], { windowsHide: true, timeout: 8000, signal });
    assert.equal(runtime.pid, pid);
    if (action === "close") {
      for (let i = 0; i < 40 && !hiddenNotice; i++) await delay(50, undefined, { signal });
      assert(hiddenNotice, "Missing preview close notification");
    }
  };
  try {
    assert.equal(process.env.STAGE_TEST_CAPTURE_DIR, undefined);
    if (mode === "--static") {
      mkdirSync(captureDirectory);
      process.env.STAGE_TEST_CAPTURE_DIR = captureDirectory;
    }
    try {
      runtime = await startThreeDRuntime({
        executable, args: ["-force-d3d11", "-logFile", log], signal,
        configure: {
          manifestPath, modelId, sha256, frame: portrait, view: centered,
          revision: 0, senderName: name, previewVisible: true
        },
        onFailure: error => abort.abort(error),
        onInputTimeout: () => abort.abort(new Error("Missing input ACK")),
        onPreviewState(visible) {
          hiddenNotice = !visible;
          record("preview", { visible });
        }
      });
    } finally {
      if (mode === "--static") delete process.env.STAGE_TEST_CAPTURE_DIR;
    }
    record("ready", { pid: runtime.pid });
    await runtime.ping();
    assert.deepEqual(await inspect(), absent);
    const options = { runtime, receiver, inspect, name, captureDirectory, signal, record };
    if (mode === "--static") await exerciseStatic(options);
    else {
      detach = tracking.bind(runtime);
      await exerciseTracking({
        ...options, tracking, closePreview: () => preview("close"), checkPreview: () => preview("visible")
      });
    }
    signal.throwIfAborted();
  } catch (error) {
    abort.abort(error);
    throw error;
  } finally {
    detach?.();
    try {
      if (runtime) {
        const stopping = runtime.stop();
        assert.equal(runtime.stop(), stopping);
        await stopping;
        record("exit");
      }
    } finally {
      assert.deepEqual(await inspect(), absent);
      await receiver.expectAbsent("exit");
      record("released");
    }
  }
  signal.throwIfAborted();
  if (mode === "--tracking") {
    const input = readFileSync(log, "utf8").matchAll(
      /\[Stage3D\] INPUT state=(\w+) revision=(\d+) valid=(True|False) samples=(\d+) maxReceiveRenderMs=([\d.]+)/g
    );
    const calibrated = [];
    let samples = 0, maxReceiveRenderMs = 0;
    for (const [, state, revision, valid, count, delayMs] of input) {
      if (valid === "True" && Number(revision) > 0) calibrated.push(state);
      samples = Number(count);
      maxReceiveRenderMs = Number(delayMs);
    }
    record("render-input", { calibrated, samples, maxReceiveRenderMs });
    assert(samples > 0 && Number.isFinite(maxReceiveRenderMs));
    assert.match(calibrated.join(" "), /Tracking.*Disconnected.*Tracking.*Untracked.*Tracking.*Untracked.*Tracking/);
  }
}

try {
  await run();
  record("complete");
} catch (error) {
  // Never copy diagnostic payloads or actual tracking data into the evidence.
  record("failed", { code: error.code ?? error.name });
  throw error;
} finally {
  clearTimeout(deadline);
  abort.abort();
}
