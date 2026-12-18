import { ipcRenderer } from "electron";

import { createSpout2Renderer } from "../outputs/spout2/spout2-renderer";
import { spout2Channels as channels, type Spout2Update } from "./spout2-contract";

let failed = false;
function fail(error: unknown) {
  if (failed) return;
  failed = true;
  ipcRenderer.send(channels.failure, error instanceof Error ? error.message : String(error));
}

window.addEventListener("error", (event) => fail(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => fail(event.reason));
window.addEventListener("DOMContentLoaded", () => {
  try {
    const canvas = document.querySelector("canvas");
    if (!canvas) throw new Error("Missing Spout2 canvas");
    canvas.addEventListener("webglcontextlost", () => fail("Spout2 WebGL context lost"));
    let renderer: ReturnType<typeof createSpout2Renderer> | undefined;
    ipcRenderer.on(channels.update, (_, update: Spout2Update) => {
      if (failed) return;
      try {
        if (!renderer) {
          if (!update.frame) throw new Error("Missing Spout2 stage frame");
          renderer = createSpout2Renderer(
            canvas,
            (generation, pixels) => ipcRenderer.invoke(channels.pixels, generation, pixels),
            fail,
            update.frame
          );
        } else if (update.frame) {
          throw new Error("Unexpected Spout2 stage frame change");
        }
        renderer.update(update);
      } catch (error) {
        fail(error);
      }
    });
    window.addEventListener("pagehide", () => renderer?.dispose(), { once: true });
    ipcRenderer.send(channels.ready);
  } catch (error) {
    fail(error);
  }
}, { once: true });
