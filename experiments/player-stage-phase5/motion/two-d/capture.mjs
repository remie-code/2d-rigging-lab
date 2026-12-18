import { ipcRenderer as ipc } from "electron";
import { createStaticStageCanvasRenderer } from "../../../../apps/runtime-player/src/runtimes/two-d/renderer/static-stage-canvas-renderer.ts";

window.addEventListener("DOMContentLoaded", () => {
  run().catch(error => ipc.send("failure", error.stack ?? String(error)));
});

async function run() {
  const { payload, cases, frame } = await ipc.invoke("fixture");
  const canvas = document.body.appendChild(document.createElement("canvas"));
  canvas.style.width = frame.pixelWidth + "px";
  canvas.style.height = frame.pixelHeight + "px";
  const stage = createStaticStageCanvasRenderer(canvas);
  const gl = canvas.getContext("webgl2");
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  stage.setFrame(frame);
  stage.setPayload(payload);
  for (const { label, pose, view } of cases) {
    stage.setDisplayViewTransform(view);
    stage.setLiveParameterFrame(pose);
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || canvas.width !== frame.pixelWidth ||
        canvas.height !== frame.pixelHeight) throw new Error("Render failed");
    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    await ipc.invoke("record", label, new Uint8Array(await png.arrayBuffer()));
  }
  stage.dispose();
  ipc.send("done", gpu);
}
