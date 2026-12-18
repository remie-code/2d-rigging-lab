import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerLiveParameterFrame } from "../../preload/live-parameter-bridge-contract";
import { spout2FrameBytes, spout2Size } from "../../preload/spout2-contract";
import { defaultStageFrame } from "../../shared/stage-frame";
import { createSpout2Renderer } from "./spout2-renderer";

const createStage = vi.hoisted(() => vi.fn());
vi.mock("../../runtimes/two-d/renderer/static-stage-canvas-renderer", () => ({
  createStaticStageCanvasRenderer: createStage
}));

function setup(frame = defaultStageFrame) {
  let draw!: () => void;
  let value = 0;
  const stage = {
    clear: vi.fn(() => { value = 0; draw(); }),
    setPayload: vi.fn(() => { value = 7; draw(); }),
    setDynamicsTuning: vi.fn(),
    setActiveVariantSelection: vi.fn(),
    clearLiveParameterFrame: vi.fn(),
    setViewInteractionEnabled: vi.fn(),
    setDisplayViewTransform: vi.fn(),
    setLiveParameterFrame: vi.fn(() => { value = 9; }),
    requestRender: vi.fn(),
    dispose: vi.fn()
  };
  createStage.mockImplementation((_, options) => {
    draw = options.onFrameRendered;
    draw();
    return stage;
  });
  const gl = {
    RGBA: 6408, UNSIGNED_BYTE: 5121, NO_ERROR: 0,
    drawingBufferWidth: frame.pixelWidth, drawingBufferHeight: frame.pixelHeight,
    isContextLost: vi.fn(() => false), getError: () => 0,
    readPixels: vi.fn((_x, _y, _w, _h, _format, _type, pixels: Uint8Array) => {
      pixels[0] = value;
    })
  };
  const canvas = { getContext: () => gl } as unknown as HTMLCanvasElement;
  const images: number[][] = [];
  const finish: (() => void)[] = [];
  const fail = vi.fn();
  const renderer = createSpout2Renderer(canvas, (generation, pixels) => {
    images.push([generation, pixels[0]!, pixels.byteLength]);
    return new Promise((resolve) => { finish.push(resolve); });
  }, fail, frame);
  return { renderer, stage, draw, images, finish, gl, fail };
}

const load = {
  kind: "load", payload: {} as RuntimeExportLoadedPayload, dynamics: null, selection: null
} as const;

describe("Spout2 offscreen readback", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("renders the wider logical frame into the selected pixel size and rejects a resized buffer", () => {
    const frame = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };
    const h = setup(frame);
    expect(createStage.mock.calls[0]![1]).toMatchObject({ frame, fixedCanvasSize: { width: 1080, height: 1280 } });
    h.renderer.update({ generation: 1, frame, commands: [load] });
    h.draw();
    expect(h.images).toEqual([[1, 7, 1080 * 1280 * 4]]);
    expect(h.gl.readPixels.mock.calls[0]?.slice(0, 6)).toEqual([0, 0, 1080, 1280, 6408, 5121]);
    h.gl.drawingBufferHeight = 1920;
    h.draw();
    expect(h.fail.mock.calls[0]?.[0].message).toContain("size changed");
    expect(h.gl.readPixels).toHaveBeenCalledOnce();
  });

  it("rejects invalid aspect before allocating the renderer", () => {
    expect(() => setup({ ...defaultStageFrame, logicalWidth: 1620 })).toThrow(/Invalid/);
    expect(createStage).not.toHaveBeenCalled();
  });

  it("publishes a still model on the first scheduled render without a live source", () => {
    const h = setup();
    expect(createStage.mock.calls[0]![1].fixedCanvasSize).toEqual(spout2Size);
    h.renderer.update({ generation: 1, commands: [
      load, { kind: "display", transform: null }, { kind: "reset" }
    ] });
    expect(h.images).toEqual([]);
    expect(h.stage.setPayload).toHaveBeenCalledWith(load.payload, { activeVariantSelection: null });
    expect(h.stage.setDisplayViewTransform).toHaveBeenCalledWith(null);
    expect(h.stage.clearLiveParameterFrame).toHaveBeenCalledOnce();
    expect(h.stage.requestRender).toHaveBeenCalledOnce();
    h.draw();
    expect(h.images).toEqual([[1, 7, spout2FrameBytes]]);
    expect(h.gl.readPixels.mock.calls[0]?.slice(0, 6)).toEqual([0, 0, 1080, 1920, 6408, 5121]);
  });

  it("applies replayed live values and accepts subsequent variant and dynamics updates", () => {
    const h = setup();
    const frame = {} as RuntimePlayerLiveParameterFrame;
    h.renderer.update({ generation: 1, commands: [load, { kind: "live", frame }] });
    h.draw();
    expect(h.images).toEqual([[1, 9, spout2FrameBytes]]);
    const selection = {
      schemaVersion: "runtime-player-active-variant-selection-v1", state: "ready",
      activeSelections: [], updatedAtIso: null
    } as const;
    h.renderer.update({ generation: 1, commands: [{ kind: "variants", selection }] });
    h.renderer.update({ generation: 1, commands: [{ kind: "dynamics", dynamics: null }] });
    expect(h.stage.setActiveVariantSelection).toHaveBeenCalledWith(selection);
    expect(h.stage.setDynamicsTuning).toHaveBeenCalledTimes(2);
  });

  it("skips readback with two IPCs in flight and retries a final clear after an old IPC settles", async () => {
    const h = setup();
    h.renderer.update({ generation: 1, commands: [load] });
    h.draw();
    h.draw();
    h.renderer.update({ generation: 2, commands: [{ kind: "clear" }] });
    h.renderer.update({ generation: 1, commands: [load] });
    expect(h.gl.readPixels).toHaveBeenCalledTimes(2);
    expect(h.renderer.getSkippedFrameCount()).toBe(1);
    expect(h.stage.setPayload).toHaveBeenCalledOnce();
    h.finish[0]!();
    await Promise.resolve();
    expect(h.stage.requestRender).toHaveBeenCalledTimes(2);
    h.draw();
    expect(h.images[2]).toEqual([2, 0, spout2FrameBytes]);
    h.draw();
    h.renderer.dispose();
    h.finish[1]!();
    await Promise.resolve();
    expect(h.stage.requestRender).toHaveBeenCalledTimes(2);
    expect(h.stage.dispose).toHaveBeenCalledOnce();
  });

  it("reports readback failure instead of sending the previous image", () => {
    const h = setup();
    h.gl.isContextLost.mockReturnValue(true);
    h.renderer.update({ generation: 1, commands: [{ kind: "clear" }] });
    expect(h.fail.mock.calls[0]?.[0].message).toMatch(/readback failed/);
    expect(h.images).toEqual([]);
  });

  it("stops before the scheduled render error's fallback clear and ignores later updates", () => {
    const h = setup();
    h.renderer.update({ generation: 1, commands: [load] });
    const error = new Error("pose evaluation failed");
    const report = createStage.mock.calls[0]![1].onScheduledRenderError;
    report(error);
    h.stage.clear();
    report(new Error("late failure"));
    h.renderer.update({ generation: 2, commands: [load] });
    expect(h.fail).toHaveBeenCalledExactlyOnceWith(error);
    expect(h.gl.readPixels).not.toHaveBeenCalled();
    expect(h.stage.setPayload).toHaveBeenCalledOnce();
    expect(h.images).toEqual([]);
    h.renderer.dispose();
    expect(h.stage.dispose).toHaveBeenCalledOnce();
  });

  it("does not retry a skipped frame after a scheduled render failure", async () => {
    const h = setup();
    h.renderer.update({ generation: 1, commands: [load] });
    h.draw();
    h.draw();
    h.draw();
    createStage.mock.calls[0]![1].onScheduledRenderError(new Error("draw failed"));
    h.stage.clear();
    h.finish[0]!();
    await Promise.resolve();
    expect(h.renderer.getSkippedFrameCount()).toBe(1);
    expect(h.stage.requestRender).toHaveBeenCalledOnce();
    expect(h.fail).toHaveBeenCalledOnce();
  });
});
