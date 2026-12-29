import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { isolatedBuild } from "./isolated-build.mjs";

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

export const { local, executable, helper } = isolatedBuild();
assert(!Object.keys(process.env).some(k => k.startsWith("STAGE_TEST_GPU_") || k === "STAGE_TEST_INPUT_TRACE"));
export const model = await readStage3dManifest(process.argv[2]);
export const view = { coordinateSpace: "stage-frame-center-v2", zoomScale: 1, pan: { x: 0, y: 0 } };
export const inspect = name => inspectSpout2Sender(helper, name);
export const present = name => ({ state: "present", name, width: 1980, height: 1920, dxgiFormat: 28 });

export async function start(name, prefix, injection = {}, onFailure = e => console.error(e)) {
  assert.match(name, /^RiggingLab-Stage-test-[a-f0-9-]{36}$/);
  assert.deepEqual(await inspect(name), { state: "absent", name });
  Object.assign(process.env, injection, { STAGE_TEST_FRAME_TIMES: prefix });
  const windowed = process.env.STAGE_TEST_WINDOWED === "1";
  const spawn = childProcess.spawn;
  if (windowed) {
    // Restrict the Windows startup visibility override to this isolated test player.
    childProcess.spawn = (file, args, options) => spawn(file, args,
      file === executable ? { ...options, windowsHide: true } : options);
    syncBuiltinESMExports();
  }
  try {
    return await startThreeDRuntime({
      executable, args: [...(windowed ? [] : ["-batchmode"]), "-force-d3d11", "-logFile", prefix + ".log"],
      configure: {
        manifestPath: model.manifestPath, modelId: model.packageId, sha256: model.sha256,
        frame: { logicalWidth: 1980, logicalHeight: 1920, pixelWidth: 1980, pixelHeight: 1920 },
        view, revision: 0, senderName: name, previewVisible: false
      }, onFailure
    });
  } finally {
    if (windowed) {
      childProcess.spawn = spawn;
      syncBuiltinESMExports();
    }
    delete process.env.STAGE_TEST_FRAME_TIMES;
    for (const key of Object.keys(injection)) delete process.env[key];
  }
}

const zero = { x: 0, y: 0, z: 0 };
const pose = { headDeg: zero, positionM: zero, leftEyeDeg: zero, rightEyeDeg: zero };
const weights = [
  "jawOpen", "mouthFunnel", "mouthPucker", "mouthClose", "eyeBlink_L", "eyeBlink_R",
  "mouthSmile_L", "mouthSmile_R", "mouthStretch_L", "mouthStretch_R", "mouthLowerDown_L",
  "mouthLowerDown_R", "mouthUpperUp_L", "mouthUpperUp_R"
];
export function sample(sampleSeq, yaw, jaw) {
  return {
    ...pose, sampleSeq, observedMs: performance.now(), tracked: true,
    headDeg: { x: 0, y: yaw, z: yaw * 0.2 },
    weights: weights.map(name => ({ name, value: name === "jawOpen" ? jaw : 0 })),
    calibration: { ...pose, valid: true, revision: 1 }
  };
}
