// Exercise the installed Unity preview through the Stage runtime's actual TCP session.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { isolatedBuild } from "./isolated-build.mjs";
import { assertView, expectedView } from "./preview/expect.mjs";

const player = new URL("../../runtime-player/src/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const source = id => import(new URL("main/" + id + ".ts", player));
const { startThreeDRuntime } = await source("stage/three-d/three-d-runtime");
const { readStage3dManifest } = await source("models/three-d/stage3d-manifest");
const { inspectSpout2Sender } = await source("outputs/spout2/spout2-inspect");
hook.deregister();

const { root, local, executable, helper } = isolatedBuild();
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const model = await readStage3dManifest(join(root, "experiments/player-stage-phase3/export/local/model/model.stage3d.json"));
const directory = mkdtempSync(join(local, "preview-"));
console.log(directory);
const record = data => appendFileSync(join(directory, "events.jsonl"), JSON.stringify(data) + "\n");
const name = "RiggingLab-Stage-test-" + randomUUID();
const inspect = () => inspectSpout2Sender(helper, name);
const absent = { state: "absent", name };
const frame = { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 };
let view = { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } };
let revision = 0;

async function windowAction(runtime, action, ...args) {
  // Keep session identification local to this test. Never forward the child token.
  const pid = runtime.pid;
  const { stdout } = await promisify(execFile)("pwsh", [
    "-NoProfile", "-File", join(import.meta.dirname, "preview/window.ps1"),
    "-PlayerProcessId", String(pid), "-Executable", executable, "-Session", runtime.child.session,
    "-Action", action, ...args.map(String)
  ], { windowsHide: true, timeout: 10000 }).catch(() => { throw new Error("Preview window action failed: " + action); });
  const result = JSON.parse(stdout);
  assert.equal(result.playerProcessId, pid);
  record(result);
  return result;
}

function sendSample(runtime) {
  const zero = { x: 0, y: 0, z: 0 };
  const pose = { headDeg: zero, positionM: zero, leftEyeDeg: zero, rightEyeDeg: zero };
  const weights = [
    "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
    "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
    "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R"
  ].map(name => ({ name, value: 0 }));
  runtime.sendInput({
    ...pose, sampleSeq: 1, tracked: true, weights, observedMs: performance.now(),
    calibration: { ...pose, revision: 7, valid: true }
  });
}

async function session(restoring) {
  const run = mkdtempSync(join(directory, restoring ? "restart-" : "initial-"));
  const log = join(run, "unity.log");
  const pending = [];
  await assertAbsent();
  process.env.STAGE_TEST_CAPTURE_DIR = run;
  const runtime = await startThreeDRuntime({
    executable, args: ["-force-d3d11", "-logFile", log],
    configure: {
      manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
      frame, view, revision, senderName: name, previewVisible: true
    },
    onViewChanged(next, baseRevision) {
      record({ event: "viewChanged", next, baseRevision });
      pending.push({ next, baseRevision });
    }
  });
  delete process.env.STAGE_TEST_CAPTURE_DIR;
  const action = (...args) => windowAction(runtime, ...args);
  let count = 0;
  async function snapshot(label) {
    await assertAbsent();
    await runtime.setOutput(true);
    assert.deepEqual(await inspect(), { state: "present", name, width: 1080, height: 1920, dxgiFormat: 28 });
    await runtime.setOutput(false);
    await assertAbsent();
    const sha256 = hash(join(run, "sender-" + ++count + ".png"));
    record({ label, sha256 });
    return sha256;
  }
  async function proposal(expected) {
    const deadline = performance.now() + 3000;
    while (!pending.length && performance.now() < deadline) await wait(20);
    assert.equal(pending.length, 1, "Expected one viewChanged at revision " + revision);
    assert.equal(pending[0].baseRevision, revision);
    assertView(pending[0].next, expected);
  }
  async function accept() {
    view = pending.shift().next;
    await runtime.setView(view, ++revision);
    record({ event: "viewState", revision, view });
  }

  try {
    record({ event: "ready", pid: runtime.pid, view, revision });
    assert.equal((await action("Inspect")).visible, true);
    if (restoring) return await snapshot("restarted");
    const initial = await snapshot("initial");
    const drag = expectedView(view, frame, await action("Drag"));
    await proposal(drag);
    // Delay the parent's response until two more gestures have completed.
    const second = expectedView(drag, frame, await action("Drag", "-DeltaX", -24, "-DeltaY", 16));
    const latest = expectedView(second, frame, await action("Drag", "-DeltaX", 12, "-DeltaY", -32));
    assert.equal(pending.length, 1);
    await accept();
    await proposal(latest);
    await accept();
    const zoom = expectedView(view, frame, await action("Wheel", "-OffsetX", 16, "-OffsetY", -12));
    await proposal(zoom);
    await accept();
    const edited = await snapshot("edited");
    assert.notEqual(edited, initial);
    await runtime.setPreview(false);
    assert.equal((await action("Inspect")).visible, false);
    sendSample(runtime);
    assert.equal(await snapshot("hidden"), edited);
    await runtime.setPreview(true);
    assert.equal((await action("Inspect")).visible, true);
    assert.equal(await snapshot("shown"), edited);
    assert.equal(pending.length, 0);
    return edited;
  } finally {
    await runtime.stop();
    await assertAbsent();
    record({ event: "released" });
    if (!restoring && count === 4) assert.match(readFileSync(log, "utf8"), /INPUT state=Tracking revision=7 valid=True samples=1\b/);
  }
}

async function assertAbsent() {
  assert.deepEqual(await inspect(), absent);
}

const edited = await session(false);
assert.equal(await session(true), edited);
console.log("PASS preview drag, coalescing, wheel zoom, hide/show and restored output");
