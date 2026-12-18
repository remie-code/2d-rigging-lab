import { ipcRenderer as ipc } from "electron";
import { createStaticStageCanvasRenderer } from "../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts";
import { createBrowserSourceStageRenderer } from "../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-renderer.ts";
import { checkRender, createReplay } from "./replay.mjs";

const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
const now = () => performance.timeOrigin + performance.now();

window.addEventListener("DOMContentLoaded", () => {
  run().catch(error => ipc.send("failure", error.stack ?? String(error)));
});

async function run() {
  const { plan, payload, frames, identity, periodMs, offsetMs } = await ipc.invoke("load");
  const canvas = document.querySelector("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const stage = plan.mode === "native"
    ? createStaticStageCanvasRenderer(canvas)
    : createBrowserSourceStageRenderer(canvas).renderer;
  const gl = canvas.getContext("webgl2");
  if (!stage || !gl) throw new Error("WebGL2 Stage unavailable");
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const metrics = () => stage.getRenderMetricsSnapshot();
  const setPayload = data => {
    stage.setPayload(data);
    const { packageId, packageRevision } = data.summary;
    return { packageId, packageRevision, loadedAtIso: data.loadedAtIso };
  };
  let runtimeExport = setPayload(payload);
  const render = async ({ sequence, sourceFrameTimestampMs, parameterValues }) => {
    const before = metrics();
    stage.setLiveParameterFrame({
      schemaVersion: "runtime-player-live-parameter-frame-v1",
      runtimeExport, sequence, sourceFrameTimestampMs, parameterValues, producedAtIso: new Date().toISOString()
    });
    // Stage registered its rAF first. Observe only after its scheduled draw has returned.
    await tick();
    const after = metrics();
    checkRender(before, after);
    return after;
  };
  const latest = createReplay(frames, { periodMs, offsetMs }, plan);
  const rows = [];
  const startMs = await ipc.invoke("ready");
  while (now() < startMs - plan.warmupMs) await tick();
  const before = metrics();
  let last;
  for (;;) {
    const offeredMs = now() - startMs;
    if (offeredMs >= plan.measureMs) break;
    const frame = latest(offeredMs);
    if (!frame) {
      await tick();
      continue;
    }
    const after = await render(frame);
    last = frame;
    rows.push({
      offeredMs, completedMs: now() - startMs,
      slot: frame.slot, frameIndex: frame.frameIndex, sourceFrameTimestampMs: frame.sourceFrameTimestampMs,
      stageDurationMs: after.lastScheduledFrameDurationMs,
      evaluateDurationMs: after.lastLiveRenderInputEvaluationDurationMs,
      poseDurationMs: after.lastPoseEvaluationDurationMs,
      drawDurationMs: after.lastRenderDurationMs
    });
  }
  const after = metrics();
  await ipc.invoke("finished");
  if (!last || after.canvasWidth !== plan.width || after.canvasHeight !== plan.height ||
      after.devicePixelRatio !== 1 || gl.isContextLost()) throw new Error("Invalid Stage run");

  stage.clearLiveParameterFrame();
  await tick();
  const cleared = metrics();
  if (cleared.immediateRenderCount !== after.immediateRenderCount + 1 ||
      cleared.runtimeModelInstanceCacheInvalidationCount !== after.runtimeModelInstanceCacheInvalidationCount + 1 ||
      cleared.liveRenderInputEvaluationDurationSampleCount !== after.liveRenderInputEvaluationDurationSampleCount) {
    throw new Error("Expected a reset without live input");
  }
  await render({ ...last, sequence: last.sequence + 1, sourceFrameTimestampMs: last.sourceFrameTimestampMs + 100 });
  stage.clear();
  const reload = await ipc.invoke("load");
  if (reload.payload.loadedAtIso === runtimeExport.loadedAtIso) throw new Error("Expected fresh Export");
  runtimeExport = setPayload(reload.payload);
  await render({ sequence: 0, sourceFrameTimestampMs: 0, parameterValues: reload.frames[0].parameterValues });
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error("WebGL2 error");
  stage.dispose();
  ipc.send("complete", {
    identity, gpu, periodMs, offsetMs, before, after, rows, resumed: true, reloaded: true
  });
}
