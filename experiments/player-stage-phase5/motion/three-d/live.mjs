// Node 24 with --experimental-transform-types. No UDP, preview or sender.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = join(import.meta.dirname, "../../../..");
const player = new URL("../../../../apps/runtime-player/src/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const source = id => import(new URL("main/" + id + ".ts", player));
const { readStage3dManifest } = await source("models/three-d/stage3d-manifest");
const { ThreeDTracking } = await source("controllers/tracking/three-d/three-d-tracking");
const { startThreeDRuntime } = await source("stage/three-d/three-d-runtime");
hook.deregister();

const local = join(import.meta.dirname, "local");
mkdirSync(local, { recursive: true });
const executable = join(root, "apps/player-3d/local/build-isolated/Stage3D.exe");
const manifest = join(root, "experiments/player-stage-phase3/export/local/model/model.stage3d.json");
for (const path of [local, executable, manifest]) assert.equal(realpathSync(path), path);
assert(!process.env.STAGE_TEST_CAPTURE_DIR && !process.env.STAGE_TEST_FRAME_TIMES);
const userDataPath = mkdtempSync(join(local, "live-"));
console.log(userDataPath);
const log = join(userDataPath, "unity.log");
const { manifestPath, packageId: modelId, sha256 } = await readStage3dManifest(manifest);
let mirror = false;
const tracker = new ThreeDTracking({ userDataPath, getMotionMirror: () => mirror });
const runtime = await startThreeDRuntime({
  executable, args: ["-batchmode", "-force-d3d11", "-logFile", log],
  configure: {
    manifestPath, modelId, sha256,
    frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 540, pixelHeight: 960 },
    view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } },
    revision: 1, senderName: "RiggingLab-Stage-test-" + randomUUID(), previewVisible: false
  }
});
const detach = tracker.bind(runtime);
const weights = ["jawOpen", "mouthFunnel", "mouthPucker", "mouthClose",
  ...["eyeBlink", "mouthSmile", "mouthStretch", "mouthLowerDown", "mouthUpperUp"]
    .flatMap(name => [name + "_L", name + "_R"])].map(name => name + "-0").join("|");
const packet = head => "trackingStatus-1|" + weights + "|=head#" + head + "|leftEye#0,7,0|rightEye#0,8,0|";
try {
  const calibrated = tracker.lookForward();
  for (let i = 0; i < 40; ++i) {
    assert(tracker.observe(packet("4,179,-179,.03,.02,-.08")));
    await delay(25);
  }
  assert.equal((await calibrated).result, "ok");
  for (const direction of [false, true, false]) {
    mirror = direction;
    tracker.refreshMotionMirror();
    for (let i = 0; i < 12; ++i) {
      assert(tracker.observe(packet("4,-158,160,.1,.02,-.08")));
      await delay(20);
    }
    await runtime.ping();
  }
  assert.equal(tracker.getStatus().revision, 1);
} finally {
  detach();
  await runtime.stop();
}
const lines = readFileSync(log, "utf8").split(/\r?\n/).filter(line => line.includes("INPUT state=Tracking revision=1 valid=True"));
const states = lines.map(line => /motionMirror=(True|False)/.exec(line)?.[1]);
assert.deepEqual(states.filter((value, index) => value !== states[index - 1]), ["False", "True", "False"]);
console.log(lines.join("\n"));
