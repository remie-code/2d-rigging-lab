import { compileRuntimeModel } from "../../../../packages/runtime-core/src/runtime-core.ts";
import { createWebGl2RendererFromCanvas } from "../../../../packages/render-webgl2/src/webgl2-renderer.ts";
const { ipcRenderer: ipc } = require("electron");

// W0 paper camera. Evaluate each side from the sampled pose and the same neutral scene.
window.addEventListener("DOMContentLoaded", async () => {
  try {
    const { graph, template, jobs } = await ipc.invoke("load");
    const lookup = new Map(template.drawables.map(d => [d.drawableId, d]));
    const model = compileRuntimeModel(graph);
    const canvas = document.createElement("canvas");
    canvas.width = 624;
    canvas.height = 660;
    const renderer = createWebGl2RendererFromCanvas(canvas);
    if (!renderer) throw Error("No WebGL2");
    const gl = canvas.getContext("webgl2");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    ipc.send("perf", info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "no GPU info");
    const pairCanvas = document.createElement("canvas");
    pairCanvas.width = 1248;
    pairCanvas.height = 660;
    const context = pairCanvas.getContext("2d", { alpha: false, willReadFrequently: true });
    const start = performance.now();
    let done = 0;
    for (const job of jobs) {
      await ipc.invoke("begin", job.id);
      const instances = [model.createInstance(), model.createInstance()];
      for (const [frameIndex, pair] of job.frames.entries()) {
        context.fillStyle = "#e7e5eb";
        context.fillRect(0, 0, 1248, 660);
        for (const [side, { values, y, z }] of pair.entries()) {
          const { frame } = instances[side].evaluateRenderFrame({
            schemaVersion: "runtime-evaluation-input-v1", frameIndex, deltaTimeMs: 0,
            resetReasons: ["packageLoad"], authoredParameterValues: values, targetIds: []
          }, { controlOptions: { snapshotValidation: "skip" } });
          const drawables = frame.drawables.map(({ drawableId, vertices, opacity, visible, drawOrder }) => {
            const base = lookup.get(drawableId);
            return { ...base, mesh: { ...base.mesh, vertices }, opacity, visible, drawOrder };
          });
          const scale = 0.6 * z;
          renderer.render({ ...template, drawables }, {
            width: 624, height: 660, stageToViewport: { scale, translate: { x: 312 - 1060 * scale, y: 330 - 510 * scale + y } }
          });
          context.drawImage(canvas, side * 624, 0);
        }
        await ipc.invoke("frame", context.getImageData(0, 0, 1248, 660).data);
        done++;
      }
      await ipc.invoke("end", done, performance.now() - start);
    }
    ipc.send("finish", "");
  } catch (error) {
    ipc.send("finish", error.stack ?? String(error));
  }
});
