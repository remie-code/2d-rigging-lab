import { createStageFrameGl } from "./stage-frame-gl.fixture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rendererMocks = vi.hoisted(() => ({
  render: vi.fn(),
  dispose: vi.fn(),
  createWebGl2RendererFromCanvas: vi.fn(),
  createRenderScene: vi.fn((scene: unknown) => scene),
  createEvaluatedRuntimeExportStageRenderInput: vi.fn()
}));

vi.mock("@private-2d-rigging-lab/render-webgl2", () => ({
  createWebGl2RendererFromCanvas:
    rendererMocks.createWebGl2RendererFromCanvas
}));

vi.mock("@private-2d-rigging-lab/render-core", () => ({
  createRenderScene: rendererMocks.createRenderScene
}));

vi.mock("./evaluated-runtime-export-stage-scene", () => ({
  createEvaluatedRuntimeExportStageRenderInput:
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput
}));

import type { RuntimePlayerLiveParameterFrame } from "../../../preload/live-parameter-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../../preload/runtime-export-bridge-contract";
import {
  createStaticStageCanvasRenderer
} from "./static-stage-canvas-renderer";

// A 640 x 360 preview fits the 1080 x 1920 frame by height.
const displayScale = 360 / 1920;
const fittedScale = (1080 * 0.84 / 640) * displayScale;
const wideFrame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 } as const;

describe("StaticStageCanvasRenderer frame pacing", () => {
  beforeEach(() => {
    rendererMocks.render.mockReset();
    rendererMocks.dispose.mockReset();
    rendererMocks.createWebGl2RendererFromCanvas.mockReset();
    rendererMocks.createWebGl2RendererFromCanvas.mockReturnValue({
      render: rendererMocks.render,
      dispose: rendererMocks.dispose
    });
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput.mockReset();
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput.mockImplementation(
      (_payload: RuntimeExportLoadedPayload, liveInput?: { frameIndex?: number }) =>
        createRenderInput(liveInput?.frameIndex ?? 0)
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps fixed pixel dimensions across draws while normal canvases follow CSS and DPR", () => {
    const windowStub = installStageGlobals();
    vi.stubGlobal("window", { ...windowStub, devicePixelRatio: 1.75 });
    const canvas = createCanvasStub();
    const fixedCanvasSize = { width: 1080, height: 1920 };
    const renderer = createStaticStageCanvasRenderer(
      canvas as unknown as HTMLCanvasElement,
      { fixedCanvasSize }
    );
    expect(canvas).toMatchObject(fixedCanvasSize);
    canvas.width = 1;
    canvas.height = 1;
    renderer.requestRender();
    windowStub.runAnimationFrame(1);
    expect(canvas).toMatchObject(fixedCanvasSize);
    expect(renderer.getRenderMetricsSnapshot()).toMatchObject({
      canvasWidth: 1080, canvasHeight: 1920, devicePixelRatio: 1.75
    });
    renderer.dispose();

    const preview = createCanvasStub();
    createStaticStageCanvasRenderer(preview as unknown as HTMLCanvasElement).dispose();
    expect(preview).toMatchObject({ width: 1120, height: 630 });
  });

  it.each([
    { width: 0, height: 1080 },
    { width: 1920, height: -1 },
    { width: 1.5, height: 1080 },
    { width: 1920, height: Number.NaN }
  ])("rejects invalid fixed dimensions before creating a renderer (%o)", (fixedCanvasSize) => {
    expect(() => createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      { fixedCanvasSize }
    )).toThrow(RangeError);
    expect(rendererMocks.createWebGl2RendererFromCanvas).not.toHaveBeenCalled();
  });

  it("coalesces redraws with live input and reuses the held pose until new input arrives", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput.mockClear();
    rendererMocks.render.mockClear();

    renderer.requestRender();
    renderer.setLiveParameterFrame(createLiveParameterFrame(1));
    renderer.setLiveParameterFrame(createLiveParameterFrame(2));
    renderer.requestRender();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledOnce();
    windowStub.runAnimationFrame(1);
    expect(readLatestSceneFrameIndex()).toBe(2);

    renderer.requestRender();
    renderer.requestRender();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(2);
    windowStub.runAnimationFrame(2);
    expect(rendererMocks.render).toHaveBeenCalledTimes(2);
    expect(rendererMocks.render.mock.calls[1]?.[0]).toBe(rendererMocks.render.mock.calls[0]?.[0]);
    expect(rendererMocks.createEvaluatedRuntimeExportStageRenderInput).toHaveBeenCalledOnce();
    renderer.dispose();
    renderer.requestRender();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(2);
  });

  it("reports each completed draw synchronously, including transparent clears, but not metrics-only updates", () => {
    const windowStub = installStageGlobals();
    const draws: number[] = [];
    const onRenderMetricsChanged = vi.fn();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      {
        onFrameRendered: () => draws.push(rendererMocks.render.mock.calls.length),
        onRenderMetricsChanged
      }
    );
    expect(draws).toEqual([1]);
    renderer.setPayload(createPayload());
    expect(draws).toEqual([1, 2]);

    onRenderMetricsChanged.mockClear();
    renderer.setLiveParameterFrame(createLiveParameterFrame(1));
    renderer.setLiveParameterFrame(createLiveParameterFrame(2));
    expect(onRenderMetricsChanged).toHaveBeenCalled();
    expect(draws).toEqual([1, 2]);

    windowStub.runAnimationFrame(1);
    expect(draws).toEqual([1, 2, 3]);
    renderer.clear();
    expect(draws).toEqual([1, 2, 3, 4]);
    expect(rendererMocks.render.mock.calls.at(-1)?.[0]).toEqual({
      textureSources: [], drawables: []
    });
  });

  it("reports the original scheduled error once after logging and before the transparent draw", () => {
    const windowStub = installStageGlobals();
    const events: string[] = [];
    vi.stubGlobal("console", { ...console, error: () => events.push("log") });
    const onScheduledRenderError = vi.fn((_error: unknown) => events.push("error"));
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      { onScheduledRenderError, onFrameRendered: () => events.push("frame") }
    );
    renderer.setPayload(createPayload());
    renderer.requestRender();
    windowStub.runAnimationFrame(1);
    expect(onScheduledRenderError).not.toHaveBeenCalled();
    events.length = 0;

    const failure = new Error("draw failed");
    rendererMocks.render.mockImplementationOnce(() => { throw failure; });
    renderer.requestRender();
    windowStub.runAnimationFrame(2);
    expect(events).toEqual(["log", "error", "frame"]);
    expect(onScheduledRenderError).toHaveBeenCalledOnce();
    expect(onScheduledRenderError.mock.calls[0]?.[0]).toBe(failure);
    expect(rendererMocks.render.mock.calls.at(-1)?.[0]).toEqual({
      textureSources: [], drawables: []
    });
  });

  it("skips the recovery draw if the output disposes during evaluation failure notification", () => {
    const windowStub = installStageGlobals();
    vi.stubGlobal("console", { ...console, error: vi.fn() });
    const onFrameRendered = vi.fn();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      { onFrameRendered, onScheduledRenderError: () => renderer.dispose() }
    );
    renderer.setPayload(createPayload());
    onFrameRendered.mockClear();
    rendererMocks.render.mockClear();
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput.mockImplementationOnce(() => {
      throw new Error("evaluation failed");
    });
    renderer.setLiveParameterFrame(createLiveParameterFrame(1));
    windowStub.runAnimationFrame(1);
    expect(rendererMocks.dispose).toHaveBeenCalledOnce();
    expect(rendererMocks.render).not.toHaveBeenCalled();
    expect(onFrameRendered).not.toHaveBeenCalled();
  });

  it.each(["absent", "throws"])("recovers when the scheduled error handler is %s", (mode) => {
    const windowStub = installStageGlobals();
    const log = vi.fn();
    vi.stubGlobal("console", { ...console, error: log });
    const notificationError = new Error("output failed");
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      mode === "absent" ? {} : {
        onScheduledRenderError: () => { throw notificationError; }
      }
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockImplementationOnce(() => { throw new Error("draw failed"); });
    renderer.requestRender();
    windowStub.runAnimationFrame(1);
    expect(log).toHaveBeenCalledTimes(mode === "absent" ? 1 : 2);
    if (mode === "throws") {
      expect(log.mock.calls[1]?.[1]).toBe(notificationError);
    }
    expect(rendererMocks.render.mock.calls.at(-1)?.[0]).toEqual({
      textureSources: [], drawables: []
    });
    renderer.setLiveParameterFrame(createLiveParameterFrame(1));
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledOnce();
    renderer.setPayload(createPayload());
    expect(readLatestSceneFrameIndex()).toBe(0);
  });

  it("cancels queued frames on reload and dispose and rejects late inputs for the old load", () => {
    const windowStub = installStageGlobals();
    const onFrameRendered = vi.fn();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      { onFrameRendered }
    );
    renderer.setPayload(createPayload());
    const previous = createLiveParameterFrame(1);
    renderer.setLiveParameterFrame(previous);
    const loadedAtIso = "2026-06-23T01:01:00.000Z";
    renderer.setPayload({ ...createPayload(), loadedAtIso });
    expect(windowStub.cancelAnimationFrame).toHaveBeenCalledWith(1);
    onFrameRendered.mockClear();
    renderer.setLiveParameterFrame(previous);
    windowStub.runAnimationFrame(1);
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(onFrameRendered).not.toHaveBeenCalled();

    const current = {
      ...createLiveParameterFrame(2),
      runtimeExport: { ...previous.runtimeExport, loadedAtIso }
    };
    renderer.setLiveParameterFrame(current);
    windowStub.runAnimationFrame(2);
    expect(readLatestSceneFrameIndex()).toBe(2);
    expect(onFrameRendered).toHaveBeenCalledOnce();

    renderer.setLiveParameterFrame({ ...current, sequence: 3 });
    renderer.dispose();
    renderer.dispose();
    expect(windowStub.cancelAnimationFrame).toHaveBeenCalledWith(3);
    expect(rendererMocks.dispose).toHaveBeenCalledOnce();
    windowStub.runAnimationFrame(3);
    renderer.setLiveParameterFrame(current);
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(3);
    expect(onFrameRendered).toHaveBeenCalledOnce();
  });

  it("coalesces multiple live frames before RAF into one render", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockClear();

    renderer.setLiveParameterFrame(createLiveParameterFrame(1));
    renderer.setLiveParameterFrame(createLiveParameterFrame(2));

    expect(rendererMocks.render).not.toHaveBeenCalled();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(renderer.getRenderMetricsSnapshot().coalescedLiveFrameCount).toBe(1);

    windowStub.runAnimationFrame(1, 100);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestSceneFrameIndex()).toBe(2);
    expect(renderer.getRenderMetricsSnapshot()).toMatchObject({
      scheduledRenderCount: 1,
      immediateRenderCount: 2
    });
  });

  it("renders one final frame for a live frame plus view transform before RAF", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockClear();

    renderer.setLiveParameterFrame(createLiveParameterFrame(3));
    renderer.setViewTransform({
      zoomScale: 2,
      pan: { x: 50, y: 0 }
    }, {
      notify: false
    });

    expect(rendererMocks.render).not.toHaveBeenCalled();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(1);

    windowStub.runAnimationFrame(1, 100);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestSceneFrameIndex()).toBe(3);
    expect(readLatestViewportScale()).toBeCloseTo(2 * fittedScale, 9);
  });

  it("skips duplicate base and display transform updates without rendering", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockClear();

    renderer.setViewTransform({
      zoomScale: 1,
      pan: { x: 0, y: 0 }
    });
    renderer.setDisplayViewTransform(null);

    expect(rendererMocks.render).not.toHaveBeenCalled();
    expect(windowStub.requestAnimationFrame).not.toHaveBeenCalled();
    expect(renderer.getRenderMetricsSnapshot()).toMatchObject({
      duplicateTransformSkipCount: 2,
      scheduledRenderCount: 0
    });
  });

  it("represents a display transform update in the next scheduled render", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockClear();

    renderer.setDisplayViewTransform({
      zoomScale: 1,
      pan: { x: 40, y: 0 }
    });

    expect(rendererMocks.render).not.toHaveBeenCalled();

    windowStub.runAnimationFrame(1, 100);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestViewportTranslateX()).toBeCloseTo(320 - 320 * fittedScale + 40 * displayScale, 9);
  });

  it.each([
    { width: 1920, height: 1080, first: [0, 0, 504, 1080], last: [1416, 0, 504, 1080] },
    { width: 501, height: 1200, first: [0, 0, 501, 303], last: [0, 897, 501, 303] }
  ])("clears the bars on $width x $height after drawing and before capture", ({ width, height, first, last }) => {
    installStageGlobals();
    const canvas = createCanvasStub();
    const gl = canvas.getContext();
    const onFrameRendered = vi.fn();
    const renderer = createStaticStageCanvasRenderer(canvas as unknown as HTMLCanvasElement, {
      frame: wideFrame, fixedCanvasSize: { width, height }, onFrameRendered
    });
    onFrameRendered.mockClear();
    renderer.setPayload(createPayload());
    expect(gl.enable).toHaveBeenCalledWith(gl.SCISSOR_TEST);
    expect(gl.clearColor).toHaveBeenCalledWith(0, 0, 0, 0);
    expect(gl.scissor.mock.calls).toEqual([first, last]);
    expect(gl.clear.mock.calls).toEqual([[gl.COLOR_BUFFER_BIT], [gl.COLOR_BUFFER_BIT]]);
    expect(gl.disable).toHaveBeenCalledWith(gl.SCISSOR_TEST);
    expect(rendererMocks.render.mock.invocationCallOrder.at(-1)).toBeLessThan(gl.clear.mock.invocationCallOrder[0]!);
    expect(gl.disable.mock.invocationCallOrder[0]).toBeLessThan(onFrameRendered.mock.invocationCallOrder[0]!);
    renderer.dispose();
  });

  it("widens a held pose at a constant fit and does not change pan or zoom when output pixels change", () => {
    const windowStub = installStageGlobals();
    const canvas = createCanvasStub();
    const gl = canvas.getContext();
    const renderer = createStaticStageCanvasRenderer(canvas as unknown as HTMLCanvasElement);
    renderer.setPayload(createPayload());
    const initial = readLatestViewportTranslate();
    expect(gl.scissor.mock.calls[0]).toEqual([0, 0, 219, 360]);
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput.mockClear();
    renderer.setFrame(wideFrame);
    windowStub.runAnimationFrame(1);
    expect(gl.scissor.mock.calls.at(-1)).toEqual([472, 0, 168, 360]);
    expect(readLatestViewportTranslate()).toEqual(initial);
    expect(readLatestViewportScale()).toBeCloseTo(fittedScale, 9);
    renderer.setFrame({ ...wideFrame, pixelWidth: 1620, pixelHeight: 1920 });
    windowStub.runAnimationFrame(2);
    expect(readLatestViewportTranslate()).toEqual(initial);
    expect(readLatestViewportScale()).toBeCloseTo(fittedScale, 9);
    expect(rendererMocks.createEvaluatedRuntimeExportStageRenderInput).not.toHaveBeenCalled();
    renderer.dispose();
  });

  it.each([1, 2])("ignores bar starts, anchors inside zoom and continues captured drags across a bar at DPR %s", (dpr) => {
    const windowStub = installStageGlobals();
    vi.stubGlobal("window", { ...windowStub, devicePixelRatio: dpr });
    const canvas = {
      ...createCanvasStub(), clientWidth: 405, clientHeight: 800,
      getBoundingClientRect: () => ({ left: 50, top: 60, width: 405, height: 800 })
    };
    const onViewTransformChanged = vi.fn();
    const renderer = createStaticStageCanvasRenderer(canvas as unknown as HTMLCanvasElement, {
      frame: wideFrame, onViewTransformChanged
    });
    renderer.setPayload(createPayload());
    const event = { button: 0, buttons: 1, pointerId: 9, clientX: 277.5, clientY: 219, preventDefault: vi.fn() };
    canvas.dispatch("wheel", { ...event, deltaMode: 0, deltaY: -120 });
    canvas.dispatch("pointerdown", event);
    canvas.dispatch("pointermove", { ...event, clientY: 460 });
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(onViewTransformChanged).not.toHaveBeenCalled();
    // The CSS centre is (252.5,460), and each CSS pixel is four logical units.
    canvas.dispatch("wheel", { ...event, clientY: 410, deltaMode: 0, deltaY: -120 });
    const zoomed = renderer.getViewTransform();
    expect(zoomed.zoomScale).toBeGreaterThan(1);
    expect(zoomed.pan.x + 100 * zoomed.zoomScale).toBeCloseTo(100, 9);
    expect(zoomed.pan.y - 200 * zoomed.zoomScale).toBeCloseTo(-200, 9);
    canvas.dispatch("pointerdown", { ...event, clientY: 230 });
    canvas.dispatch("pointermove", { ...event, clientX: 290, clientY: 210 });
    expect(canvas.setPointerCapture).toHaveBeenCalledWith(9);
    expect(renderer.getViewTransform().pan).toEqual({
      x: expect.closeTo(zoomed.pan.x + 50, 9), y: expect.closeTo(zoomed.pan.y - 80, 9)
    });
    renderer.dispose();
  });

  it("reports manual wheel view changes synchronously and renders on RAF", () => {
    const windowStub = installStageGlobals();
    const onViewTransformChanged = vi.fn();
    const canvas = createCanvasStub();
    const renderer = createStaticStageCanvasRenderer(
      canvas as unknown as HTMLCanvasElement,
      { onViewTransformChanged }
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockClear();
    const preventDefault = vi.fn();

    canvas.dispatch("wheel", {
      deltaMode: 0,
      deltaY: -120,
      clientX: 320,
      clientY: 180,
      preventDefault
    });

    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onViewTransformChanged).toHaveBeenCalledOnce();
    expect(rendererMocks.render).not.toHaveBeenCalled();

    windowStub.runAnimationFrame(1, 100);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestViewportScale()).toBeGreaterThan(fittedScale);
  });

  it("reports manual pointer pan changes synchronously and renders on RAF", () => {
    const windowStub = installStageGlobals();
    const onViewTransformChanged = vi.fn();
    const canvas = createCanvasStub();
    const renderer = createStaticStageCanvasRenderer(
      canvas as unknown as HTMLCanvasElement,
      { onViewTransformChanged }
    );
    renderer.setPayload(createPayload());
    rendererMocks.render.mockClear();

    canvas.dispatch("pointerdown", {
      button: 0,
      pointerId: 7,
      clientX: 320,
      clientY: 180,
      preventDefault: vi.fn()
    });
    canvas.dispatch("pointermove", {
      buttons: 1,
      pointerId: 7,
      clientX: 350,
      clientY: 170,
      preventDefault: vi.fn()
    });

    expect(canvas.setPointerCapture).toHaveBeenCalledWith(7);
    expect(onViewTransformChanged).toHaveBeenCalledWith({
      zoomScale: 1,
      pan: { x: 160, y: expect.closeTo(-10 / displayScale, 9) }
    });
    expect(renderer.getViewTransform()).toEqual({
      zoomScale: 1,
      pan: { x: 160, y: expect.closeTo(-10 / displayScale, 9) }
    });
    expect(rendererMocks.render).not.toHaveBeenCalled();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(1);

    canvas.dispatch("pointermove", {
      buttons: 1,
      pointerId: 7,
      clientX: 370,
      clientY: 165,
      preventDefault: vi.fn()
    });

    expect(onViewTransformChanged).toHaveBeenLastCalledWith({
      zoomScale: 1,
      pan: { x: expect.closeTo(50 / displayScale, 9), y: -80 }
    });
    expect(rendererMocks.render).not.toHaveBeenCalled();
    expect(windowStub.requestAnimationFrame).toHaveBeenCalledTimes(1);

    windowStub.runAnimationFrame(1, 100);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestViewportTranslate()).toMatchObject({
      x: expect.closeTo(320 - 320 * fittedScale + 50, 9),
      y: expect.closeTo(180 - 180 * fittedScale - 15, 9)
    });
  });

  it("reports render metrics callbacks with deterministic render durations", () => {
    const windowStub = installStageGlobals();
    installPerformanceNowSequence([0, 4, 10, 17, 30, 42, 54]);
    const metricSnapshots: Array<{
      readonly renderCount: number;
      readonly scheduledRenderCount: number;
      readonly immediateRenderCount: number;
      readonly lastRenderDurationMs: number | null;
      readonly renderDurationSampleCount: number;
      readonly lastLiveRenderInputEvaluationDurationMs?: number | null;
      readonly liveRenderInputEvaluationDurationSampleCount?: number;
      readonly lastScheduledFrameDurationMs?: number | null;
      readonly scheduledFrameDurationSampleCount?: number;
    }> = [];
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      {
        onRenderMetricsChanged: (snapshot) => {
          metricSnapshots.push(snapshot);
        }
      }
    );

    expect(metricSnapshots).toHaveLength(1);
    expect(metricSnapshots.at(-1)).toMatchObject({
      renderCount: 1,
      immediateRenderCount: 1,
      scheduledRenderCount: 0,
      lastRenderDurationMs: 4,
      renderDurationSampleCount: 1,
      lastLiveRenderInputEvaluationDurationMs: null,
      liveRenderInputEvaluationDurationSampleCount: 0,
      lastScheduledFrameDurationMs: null,
      scheduledFrameDurationSampleCount: 0
    });

    renderer.setPayload(createPayload());

    expect(metricSnapshots).toHaveLength(2);
    expect(metricSnapshots.at(-1)).toMatchObject({
      renderCount: 2,
      immediateRenderCount: 2,
      scheduledRenderCount: 0,
      lastRenderDurationMs: 7,
      renderDurationSampleCount: 2,
      lastLiveRenderInputEvaluationDurationMs: null,
      liveRenderInputEvaluationDurationSampleCount: 0,
      lastScheduledFrameDurationMs: null,
      scheduledFrameDurationSampleCount: 0
    });

    renderer.setViewTransform({
      zoomScale: 1,
      pan: { x: 20, y: 0 }
    }, {
      notify: false
    });

    expect(metricSnapshots).toHaveLength(2);

    windowStub.runAnimationFrame(1, 100);

    expect(metricSnapshots).toHaveLength(3);
    expect(metricSnapshots.at(-1)).toMatchObject({
      renderCount: 3,
      immediateRenderCount: 2,
      scheduledRenderCount: 1,
      lastRenderDurationMs: 12,
      renderDurationSampleCount: 3,
      lastLiveRenderInputEvaluationDurationMs: null,
      liveRenderInputEvaluationDurationSampleCount: 0,
      lastScheduledFrameDurationMs: 24,
      scheduledFrameDurationSampleCount: 1
    });
    expect(renderer.getRenderMetricsSnapshot()).toMatchObject(
      metricSnapshots.at(-1) ?? {}
    );
  });

  it("reports live render-input evaluation and scheduled frame durations separately", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());

    installPerformanceNowSequence([100, 105, 108, 120, 132]);
    renderer.setLiveParameterFrame(createLiveParameterFrame(1));

    windowStub.runAnimationFrame(1, 100);

    const snapshot = renderer.getRenderMetricsSnapshot();

    expect(snapshot).toMatchObject({
      lastLiveRenderInputEvaluationDurationMs: 3,
      liveRenderInputEvaluationDurationSampleCount: 1,
      compiledRenderFrameCount: 1,
      publicSnapshotMaterializationCount: 0,
      lastPoseEvaluationDurationMs: 3,
      poseEvaluationDurationSampleCount: 1,
      lastSnapshotToRenderDrawableDurationMs: 4,
      snapshotToRenderDrawableDurationSampleCount: 1,
      lastRenderInputSceneBuildDurationMs: 5,
      renderInputSceneBuildDurationSampleCount: 1,
      lastRenderInputScaffoldBuildDurationMs: 0,
      renderInputScaffoldBuildDurationSampleCount: 1,
      lastRenderInputClippingBuildDurationMs: 0,
      renderInputClippingBuildDurationSampleCount: 1,
      lastRenderDurationMs: 12,
      renderDurationSampleCount: 3,
      lastScheduledFrameDurationMs: 32,
      scheduledFrameDurationSampleCount: 1
    });
    expect(snapshot).not.toHaveProperty(
      "lastRuntimeCoreParameterResolutionDurationMs"
    );
    expect(readLatestRuntimeCoreProfiling()).toBeUndefined();
  });

  it("counts public snapshot materialization from the cheap render-input profile", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput
      .mockImplementationOnce(
        (_payload: RuntimeExportLoadedPayload, liveInput?: { frameIndex?: number }) =>
          createRenderInput(liveInput?.frameIndex ?? 0, {
            compiledRenderFrameCount: 0,
            publicSnapshotMaterializationCount: 1,
            runtimeCoreProfile: undefined
          })
      );

    renderer.setLiveParameterFrame(createLiveParameterFrame(1));
    windowStub.runAnimationFrame(1, 100);

    expect(renderer.getRenderMetricsSnapshot()).toMatchObject({
      compiledRenderFrameCount: 0,
      publicSnapshotMaterializationCount: 1,
      transientCompileCount: 0,
      transientInstanceCount: 0
    });
    expect(renderer.getRenderMetricsSnapshot()).not.toHaveProperty(
      "lastRuntimeCoreParameterResolutionDurationMs"
    );
    expect(renderer.getRenderMetricsSnapshot()).not.toHaveProperty(
      "lastRuntimeCoreRenderFrameOutputDurationMs"
    );
  });

  it("schedules renders for center and reset operations", () => {
    const windowStub = installStageGlobals();
    const onViewTransformChanged = vi.fn();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement,
      { onViewTransformChanged }
    );
    renderer.setPayload(createPayload());
    renderer.setViewTransform({
      zoomScale: 2,
      pan: { x: 50, y: -20 }
    }, {
      notify: false
    });
    windowStub.runAnimationFrame(1, 100);
    rendererMocks.render.mockClear();
    onViewTransformChanged.mockClear();

    renderer.centerModel();

    expect(onViewTransformChanged).toHaveBeenCalledWith({
      zoomScale: 2,
      pan: { x: 0, y: 0 }
    });
    expect(rendererMocks.render).not.toHaveBeenCalled();

    windowStub.runAnimationFrame(2, 116);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestViewportScale()).toBeCloseTo(2 * fittedScale, 9);

    renderer.setViewTransform({
      zoomScale: 2,
      pan: { x: 50, y: -20 }
    }, {
      notify: false
    });
    windowStub.runAnimationFrame(3, 132);
    rendererMocks.render.mockClear();

    renderer.resetView();

    expect(rendererMocks.render).not.toHaveBeenCalled();

    windowStub.runAnimationFrame(4, 148);

    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
    expect(readLatestViewportScale()).toBeCloseTo(fittedScale, 9);
    expect(renderer.getRenderMetricsSnapshot()).toMatchObject({
      scheduledRenderCount: 4,
      rafDeltaSampleCount: 3,
      lastRafDeltaMs: 16
    });
  });

  it("does not rebuild evaluated runtime input for view transform changes", () => {
    const windowStub = installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    rendererMocks.createEvaluatedRuntimeExportStageRenderInput.mockClear();
    rendererMocks.render.mockClear();

    renderer.setViewTransform({
      zoomScale: 1,
      pan: { x: 20, y: 0 }
    }, {
      notify: false
    });
    renderer.setDisplayViewTransform({
      zoomScale: 1,
      pan: { x: 60, y: 0 }
    });

    expect(rendererMocks.createEvaluatedRuntimeExportStageRenderInput)
      .not.toHaveBeenCalled();

    windowStub.runAnimationFrame(1, 100);

    expect(rendererMocks.createEvaluatedRuntimeExportStageRenderInput)
      .not.toHaveBeenCalled();
    expect(rendererMocks.render).toHaveBeenCalledTimes(1);
  });

  it("clears renderer-owned evaluation cache on clear, reload, and dispose", () => {
    installStageGlobals();
    const renderer = createStaticStageCanvasRenderer(
      createCanvasStub() as unknown as HTMLCanvasElement
    );
    renderer.setPayload(createPayload());
    const cache = readLatestEvaluationCache();
    const clearSpy = vi.spyOn(cache, "clear");

    renderer.clear();
    renderer.setPayload(createPayload());
    renderer.dispose();

    expect(clearSpy).toHaveBeenCalledTimes(3);
  });
});

function installStageGlobals(): ReturnType<typeof createWindowStub> {
  const windowStub = createWindowStub();
  vi.stubGlobal("window", windowStub);
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("WheelEvent", {
    DOM_DELTA_LINE: 1,
    DOM_DELTA_PAGE: 2
  });

  return windowStub;
}

function installPerformanceNowSequence(values: readonly number[]): void {
  let index = 0;
  const now = vi.fn(() => {
    const value = values[Math.min(index, values.length - 1)] ?? 0;
    index += 1;
    return value;
  });

  vi.stubGlobal("performance", { now });
}

function createWindowStub(): {
  readonly devicePixelRatio: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly addEventListener: ReturnType<typeof vi.fn>;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
  readonly requestAnimationFrame: ReturnType<typeof vi.fn>;
  readonly cancelAnimationFrame: ReturnType<typeof vi.fn>;
  readonly runAnimationFrame: (handle: number, timestampMs?: number) => void;
} {
  const callbacks = new Map<number, (timestampMs: number) => void>();
  let nextHandle = 1;

  return {
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    requestAnimationFrame: vi.fn((callback: (timestampMs: number) => void) => {
      const handle = nextHandle;
      nextHandle += 1;
      callbacks.set(handle, callback);
      return handle;
    }),
    cancelAnimationFrame: vi.fn((handle: number) => {
      callbacks.delete(handle);
    }),
    runAnimationFrame: (handle: number, timestampMs = handle * 16) => {
      const callback = callbacks.get(handle);
      callbacks.delete(handle);
      callback?.(timestampMs);
    }
  };
}

function createCanvasStub(): {
  readonly getContext: () => ReturnType<typeof createStageFrameGl>;
  width: number;
  height: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly getBoundingClientRect: () => {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  readonly addEventListener: ReturnType<typeof vi.fn>;
  readonly removeEventListener: ReturnType<typeof vi.fn>;
  readonly dispatch: (type: string, event: Record<string, unknown>) => void;
  readonly setPointerCapture: ReturnType<typeof vi.fn>;
  readonly releasePointerCapture: ReturnType<typeof vi.fn>;
  readonly hasPointerCapture: ReturnType<typeof vi.fn>;
} {
  const listeners = new Map<string, Set<(event: Record<string, unknown>) => void>>();

  const gl = createStageFrameGl();
  return {
    getContext: () => gl,
    width: 0,
    height: 0,
    clientWidth: 640,
    clientHeight: 360,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 640,
      height: 360
    }),
    addEventListener: vi.fn((
      type: string,
      listener: (event: Record<string, unknown>) => void
    ) => {
      const listenersForType = listeners.get(type) ?? new Set();
      listenersForType.add(listener);
      listeners.set(type, listenersForType);
    }),
    removeEventListener: vi.fn((
      type: string,
      listener: (event: Record<string, unknown>) => void
    ) => {
      listeners.get(type)?.delete(listener);
    }),
    dispatch: (type, event) => {
      for (const listener of listeners.get(type) ?? []) {
        listener(event);
      }
    },
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => false)
  };
}

function createRenderInput(
  frameIndex: number,
  profilePatch: {
    readonly compiledRenderFrameCount?: number;
    readonly publicSnapshotMaterializationCount?: number;
    readonly runtimeCoreProfile?: ReturnType<typeof createRuntimeCoreProfile> | undefined;
  } = {}
) {
  const compiledRenderFrameCount = profilePatch.compiledRenderFrameCount ?? 1;
  const publicSnapshotMaterializationCount =
    profilePatch.publicSnapshotMaterializationCount ?? 0;
  const runtimeCoreProfile = "runtimeCoreProfile" in profilePatch
    ? profilePatch.runtimeCoreProfile
    : createRuntimeCoreProfile();

  return {
    scene: {
      frameIndex,
      textureSources: [],
      drawables: []
    },
    modelBounds: {
      x: 0,
      y: 0,
      width: 640,
      height: 360
    },
    poseEvaluation: {
      nextState: {
        frameIndex
      },
      snapshot: {
        diagnostics: []
      },
      evaluationProfile: {
        runtimeCoreEvaluationDurationMs: 2,
        compiledEvaluatorFrameCount: 1,
        compiledRenderFrameCount,
        publicSnapshotMaterializationCount,
        transientCompileCount: 0,
        transientInstanceCount: 0,
        ...(runtimeCoreProfile === undefined ? {} : { runtimeCoreProfile })
      }
    },
    evaluationProfile: {
      evaluationCacheStatus: frameIndex === 0 ? "miss" : "hit",
      runtimeCoreEvaluationDurationMs: 2,
      ...(runtimeCoreProfile === undefined ? {} : { runtimeCoreProfile }),
      compiledEvaluatorFrameCount: 1,
      compiledRenderFrameCount,
      publicSnapshotMaterializationCount,
      transientCompileCount: 0,
      transientInstanceCount: 0,
      poseEvaluationDurationMs: 3,
      snapshotToRenderDrawableDurationMs: 4,
      renderInputSceneBuildDurationMs: 5,
      renderInputScaffoldBuildDurationMs: 0,
      runtimeModelCompileDurationMs: 0,
      renderInputClippingBuildDurationMs: 0
    }
  };
}

function createRuntimeCoreProfile() {
  return {
    runtimeCoreEvaluationDurationMs: 2,
    inputValidationDurationMs: 0.1,
    stateCompatibilityDurationMs: 0.1,
    dynamicsEvaluationDurationMs: 0.1,
    runtimeSnapshotCreationDurationMs: 1.5,
    runtimeCoreRenderFrameOutputDurationMs: 0.6,
    parameterResolutionDurationMs: 0.2,
    keyformSamplingDurationMs: 0.3,
    keyformApplicationDurationMs: 0.4,
    deformerHierarchyEvaluationDurationMs: 0.7,
    warpDeformerVertexTransformDurationMs: 0.8,
    rotationDeformerVertexTransformDurationMs: 0.9,
    drawableSnapshotCreationDurationMs: 0.5,
    visibilityDrawOrderEvaluationDurationMs: 0.1,
    maskEvaluationDurationMs: 0.1,
    snapshotValidationDurationMs: 0.6,
    publicSnapshotMaterializationCount: 0
  };
}

function createPayload(): RuntimeExportLoadedPayload {
  return {
    loadedAtIso: "2026-06-23T01:00:00.000Z",
    summary: {
      packageId: "pkg_fixture",
      packageRevision: 7
    }
  } as unknown as RuntimeExportLoadedPayload;
}

function createLiveParameterFrame(sequence: number): RuntimePlayerLiveParameterFrame {
  return {
    schemaVersion: "runtime-player-live-parameter-frame-v1",
    runtimeExport: {
      packageId: "pkg_fixture",
      packageRevision: 7,
      loadedAtIso: "2026-06-23T01:00:00.000Z"
    },
    sequence,
    producedAtIso: `2026-06-23T01:00:0${sequence}.000Z`,
    sourceFrameTimestampMs: 1000 + sequence * 16,
    parameterValues: {
      ParamAngleX: sequence
    }
  };
}

function readLatestSceneFrameIndex(): number {
  const scene = rendererMocks.render.mock.calls.at(-1)?.[0] as
    | { frameIndex?: number }
    | undefined;

  return scene?.frameIndex ?? Number.NaN;
}

function readLatestViewportScale(): number {
  const viewport = rendererMocks.render.mock.calls.at(-1)?.[1] as
    | { stageToViewport?: { scale?: number } }
    | undefined;

  return viewport?.stageToViewport?.scale ?? Number.NaN;
}

function readLatestViewportTranslateX(): number {
  const viewport = rendererMocks.render.mock.calls.at(-1)?.[1] as
    | { stageToViewport?: { translate?: { x?: number } } }
    | undefined;

  return viewport?.stageToViewport?.translate?.x ?? Number.NaN;
}

function readLatestViewportTranslate(): { readonly x: number; readonly y: number } {
  const viewport = rendererMocks.render.mock.calls.at(-1)?.[1] as
    | { stageToViewport?: { translate?: { x?: number; y?: number } } }
    | undefined;

  return {
    x: viewport?.stageToViewport?.translate?.x ?? Number.NaN,
    y: viewport?.stageToViewport?.translate?.y ?? Number.NaN
  };
}

function readLatestEvaluationCache(): { readonly clear: () => void } {
  const options = rendererMocks.createEvaluatedRuntimeExportStageRenderInput
    .mock.calls.at(-1)?.[1] as
      | { readonly evaluationCache?: { readonly clear: () => void } }
      | undefined;
  const cache = options?.evaluationCache;
  if (cache === undefined) {
    throw new Error("Expected renderer evaluation cache option.");
  }

  return cache;
}

function readLatestRuntimeCoreProfiling(): string | undefined {
  const options = rendererMocks.createEvaluatedRuntimeExportStageRenderInput
    .mock.calls.at(-1)?.[1] as
      | { readonly runtimeCoreProfiling?: string }
      | undefined;

  return options?.runtimeCoreProfiling;
}
