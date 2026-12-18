import { ipcRenderer } from "electron";
import { createStaticStageCanvasRenderer } from "../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts";

window.addEventListener("DOMContentLoaded", () => {
  capture().catch(error => ipcRenderer.send("failure", error.stack ?? String(error)));
});

async function capture() {
  const payload = await ipcRenderer.invoke("payload");
  const canvas = document.querySelector("canvas");
  const stage = createStaticStageCanvasRenderer(canvas);
  const gl = canvas.getContext("webgl2");
  const attributes = gl.getContextAttributes();
  if (!attributes?.alpha || !attributes.premultipliedAlpha) {
    throw new Error("Expected premultiplied alpha");
  }
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);

  // setPayload draws synchronously. Read before Chromium recycles the drawing buffer.
  const { runtimeDiagnosticDetails } = stage.setPayload(payload);
  const { width, height } = canvas;
  const stride = width * 4;
  const pixels = new Uint8Array(stride * height);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  const error = gl.getError();
  if (error !== gl.NO_ERROR || gl.isContextLost()) throw new Error("WebGL error " + error);
  const rgba = new Uint8Array(pixels.length);
  for (let y = 0; y < height; ++y) {
    rgba.set(pixels.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
  }
  stage.dispose();
  ipcRenderer.send("frame", rgba, {
    width, height, gpu, attributes, runtimeDiagnosticDetails, devicePixelRatio: window.devicePixelRatio
  });
}
