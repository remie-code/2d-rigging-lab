import { ipcRenderer as ipc } from "electron";
import { createStaticStageCanvasRenderer } from "../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts";
import { parameters } from "./motion.mjs";

const tick = () => new Promise(resolve => requestAnimationFrame(resolve));
const now = () => performance.now();

window.addEventListener("DOMContentLoaded", () => {
  run().catch(error => ipc.send("failure", error.stack ?? String(error)));
});

async function run() {
  const config = await ipc.invoke("config");
  const { width, height, legs, fps, warmupMs, ipcLimit } = config;
  const canvas = document.querySelector("canvas");
  canvas.width = width;
  canvas.height = height;
  const stage = createStaticStageCanvasRenderer(canvas);
  const gl = canvas.getContext("webgl2");
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const payload = await ipc.invoke("payload");
  const { packageId, packageRevision } = payload.summary;
  const runtimeExport = { packageId, packageRevision, loadedAtIso: payload.loadedAtIso };
  const stride = width * 4;
  const pixels = new Uint8Array(stride * height);
  const rgba = new Uint8Array(pixels.length);
  for (const [index, mode] of legs.entries()) {
    const measureMs = config.durations[index];
    stage.setPayload(payload);
    if (width !== canvas.width || height !== canvas.height) throw new Error("Canvas size changed");
    await ipc.invoke("start", index, { gpu, attributes: gl.getContextAttributes() });
    await tick();
    const start = now();
    const frames = [];
    const pending = new Set();
    let beforeMeasure;
    let previous = -1;
    while (true) {
      const time = now() - start;
      if (time >= warmupMs + measureMs) break;
      if (!beforeMeasure && time >= warmupMs) {
        beforeMeasure = stage.getRenderMetricsSnapshot();
        ipc.send("cpu-start");
      }
      // Drive at most one live render per animation frame. Do not catch up in bursts.
      const slot = Math.floor(time * fps / 1000);
      if (slot === previous) {
        await tick();
        continue;
      }
      previous = slot;
      const before = stage.getRenderMetricsSnapshot();
      stage.setLiveParameterFrame({
        schemaVersion: "runtime-player-live-parameter-frame-v1",
        runtimeExport, sequence: slot, producedAtIso: new Date().toISOString(),
        sourceFrameTimestampMs: slot * 1000 / fps,
        parameterValues: parameters(slot, fps)
      });
      // Stage's rAF was registered first. Its drawing buffer is readable now.
      await tick();
      const metrics = stage.getRenderMetricsSnapshot();
      if (metrics.liveRenderInputEvaluationDurationSampleCount !== before.liveRenderInputEvaluationDurationSampleCount + 1 ||
          metrics.scheduledRenderCount !== before.scheduledRenderCount + 1) {
        throw new Error("Live frame was not evaluated and rendered");
      }
      const row = {
        slot, time, rendered: now() - start, stageMs: metrics.lastScheduledFrameDurationMs,
        evaluateMs: metrics.lastLiveRenderInputEvaluationDurationMs,
        poseMs: metrics.lastPoseEvaluationDurationMs,
        drawMs: metrics.lastRenderDurationMs
      };
      frames.push(row);
      if (mode === "local") continue;
      row.inFlight = pending.size;
      row.checkedAt = Date.now();
      if (pending.size >= ipcLimit) {
        row.ipcBusy = true;
        continue;
      }
      const read = now();
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error("WebGL readback failed");
      for (let y = 0; y < height; ++y) {
        rgba.set(pixels.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
      }
      row.readMs = now() - read;
      if (mode === "readback") continue;
      // Bound outstanding IPC frames; structured clone takes its own copy.
      const queued = now();
      row.queuedAt = Date.now();
      const request = ipc.invoke("publish", slot, rgba)
        .then(reply => {
          row.ipcRoundTripMs = now() - queued;
          Object.assign(row, reply);
        })
        .catch(error => ipc.send("failure", String(error)))
        .finally(() => { pending.delete(request); });
      pending.add(request);
      row.enqueueMs = now() - queued;
    }
    const elapsed = now() - start;
    const afterMeasure = stage.getRenderMetricsSnapshot();
    ipc.send("cpu-end");
    await Promise.all(pending);
    await ipc.invoke("finish", { frames, elapsed, beforeMeasure, afterMeasure });
  }
  stage.dispose();
  ipc.send("complete");
}
