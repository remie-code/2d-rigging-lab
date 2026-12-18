import type { Spout2Command, Spout2Update } from "../../preload/spout2-contract";
import { defaultStageFrame, parseStageFrame, type StageFrame } from "../../shared/stage-frame";
import { createStaticStageCanvasRenderer } from "../../runtimes/two-d/renderer/static-stage-canvas-renderer";

export function createSpout2Renderer(
  canvas: HTMLCanvasElement,
  send: (generation: number, pixels: Uint8Array) => Promise<void>,
  onError: (error: unknown) => void,
  frame: StageFrame = defaultStageFrame
) {
  if (!parseStageFrame(frame)) throw new Error("Invalid Spout2 stage frame");
  const { pixelWidth: width, pixelHeight: height } = frame;
  let generation = 0;
  let inFlight = 0;
  let skipped = 0;
  let retry = false;
  let applying = false;
  let stopped = false;
  const pixels = new Uint8Array(width * height * 4);
  const stage = createStaticStageCanvasRenderer(canvas, {
    frame,
    fixedCanvasSize: { width, height },
    onFrameRendered: readFrame,
    onScheduledRenderError: fail
  });
  stage.setViewInteractionEnabled(false);
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("Spout2 requires WebGL2");

  function fail(error: unknown) {
    if (stopped) return;
    // The Stage clears its canvas synchronously after a failed scheduled draw.
    // Block that draw and pending retries before notifying the host.
    stopped = true;
    onError(error);
  }

  function readFrame() {
    // Ignore construction and intermediate poses during a Stage replay.
    if (!generation || applying || stopped || !gl) return;
    if (inFlight >= 2) {
      skipped++;
      retry = true;
      return;
    }
    retry = false;
    try {
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
        throw new Error("Spout2 drawing buffer size changed");
      }
      // WebGL's default drawing buffer is only readable in this render task.
      // The bridge clones these bytes synchronously before we reuse the array.
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        throw new Error("Spout2 WebGL readback failed");
      }
      const sent = send(generation, pixels);
      inFlight++;
      void sent.then(() => {
        inFlight--;
        // A skipped frame may have been the last still image or a clear.
        if (!stopped && retry) {
          retry = false;
          stage.requestRender();
        }
      }).catch(fail);
    } catch (error) {
      fail(error);
    }
  }

  function apply(command: Spout2Command) {
    switch (command.kind) {
      case "load":
        stage.clear();
        stage.setDynamicsTuning(command.dynamics);
        stage.setPayload(command.payload, { activeVariantSelection: command.selection });
        break;
      case "clear":
        stage.clear();
        stage.setDynamicsTuning(null);
        break;
      case "variants": stage.setActiveVariantSelection(command.selection); break;
      case "dynamics": stage.setDynamicsTuning(command.dynamics); break;
      case "live": stage.setLiveParameterFrame(command.frame); break;
      case "reset": stage.clearLiveParameterFrame(); break;
      case "display": stage.setDisplayViewTransform(command.transform); break;
    }
  }

  return {
    update(update: Spout2Update) {
      if (stopped || update.generation < generation) return;
      generation = update.generation;
      const batch = update.commands.length > 1 || update.commands[0]?.kind === "load";
      applying = batch;
      try {
        for (const command of update.commands) apply(command);
        if (batch) stage.requestRender();
      } catch (error) {
        fail(error);
      } finally {
        applying = false;
      }
    },
    getSkippedFrameCount: () => skipped,
    dispose() {
      stopped = true;
      stage.dispose();
    }
  };
}
