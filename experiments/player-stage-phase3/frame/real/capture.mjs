import { ipcRenderer as ipc } from "electron";
import { createStaticStageCanvasRenderer } from "../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts";
import { createBrowserSourceStageRenderer } from "../../../../apps/runtime-player/src/stage/browser-source/browser-source-stage-renderer.ts";
import { captures, pose } from "./cases.mjs";

window.addEventListener("DOMContentLoaded", () => {
  run().then(() => ipc.send("done")).catch(error => ipc.send("failure", error.stack ?? String(error)));
});

async function run() {
  const { payload, view } = await ipc.invoke("fixture");
  for (const browser of [false, true]) {
    const canvas = document.body.appendChild(document.createElement("canvas"));
    const stage = browser
      ? createBrowserSourceStageRenderer(canvas).renderer
      : createStaticStageCanvasRenderer(canvas);
    if (!stage) throw new Error("Renderer unavailable");
    const gl = canvas.getContext("webgl2");
    const attrs = gl.getContextAttributes();
    if (!attrs?.alpha || !attrs.premultipliedAlpha || devicePixelRatio !== 1) throw new Error("Unexpected canvas");
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    stage.setPayload(payload);
    if (browser) stage.setViewTransform(view);
    else stage.setDisplayViewTransform(view);
    for (const [label, entry] of Object.entries(captures)) {
      if (!!entry.browser !== browser) continue;
      const { frame, width, height } = entry;
      canvas.style.width = width + "px";
      canvas.style.height = height + "px";
      stage.setFrame(frame);
      const before = stage.getRenderMetricsSnapshot();
      if (!entry.neutral) stage.setLiveParameterFrame(pose(payload));
      // The stage registers its callback first. Read pixels in the same rAF.
      await new Promise(resolve => requestAnimationFrame(resolve));
      const after = stage.getRenderMetricsSnapshot();
      if (after.scheduledRenderCount <= before.scheduledRenderCount ||
          after.liveRenderInputEvaluationDurationSampleCount - before.liveRenderInputEvaluationDurationSampleCount !== Number(!entry.neutral) ||
          width !== gl.drawingBufferWidth || height !== gl.drawingBufferHeight) {
        throw new Error("Unexpected render for " + label);
      }
      const stride = width * 4;
      const pixels = new Uint8Array(stride * height);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error("Readback failed");
      const rgba = new Uint8Array(pixels.length);
      for (let y = 0; y < height; ++y) {
        rgba.set(pixels.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
      }
      await ipc.invoke("record", label, rgba, gpu);
    }
    stage.dispose();
    canvas.remove();
  }
}
