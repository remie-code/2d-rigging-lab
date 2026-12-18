import { afterEach, describe, expect, it, vi } from "vitest";

import { defaultStageFrame, type StageFrame } from "../shared/stage-frame";
import { StageWindowApp } from "./stage-window-app";

// Run the actual preview effect with independent, delayed IPC reads and no DOM or GPU.
const hooks = vi.hoisted(() => ({
  effect: vi.fn<(start: () => () => void) => void>(),
  renderer: vi.fn()
}));
vi.mock("react", () => ({
  useEffect: hooks.effect,
  useRef: () => ({ current: {} }),
  useState: (value: unknown) => [value, vi.fn()]
}));
vi.mock("../runtimes/two-d/renderer/static-stage-canvas-renderer", () => ({
  createStaticStageCanvasRenderer: hooks.renderer
}));

const wideFrame: StageFrame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };
const view = { coordinateSpace: "stage-frame-center-v2", zoomScale: 1.25, pan: { x: 320, y: -80 } };

function deferred<T>() {
  let finish!: (value: T) => void;
  const result = new Promise<T>((resolve) => { finish = resolve; });
  return { read: () => result, finish };
}

function event<T>() {
  const unsubscribe = vi.fn();
  const on = vi.fn((_listener: (value: T) => void) => unsubscribe);
  return { on, unsubscribe, send: (value: T) => on.mock.calls[0]![0](value) };
}

function mountPreview() {
  const frame = deferred<StageFrame>();
  const transform = deferred<typeof view>();
  const model = deferred<string | null>();
  const live = deferred<number>();
  const frameChanged = event<StageFrame>();
  const viewChanged = event<typeof view>();
  const loaded = event<string>();
  const status = event<{ status: string }>();
  const sample = event<number>();
  const listen = () => () => {};
  const renderer = {
    setFrame: vi.fn(), setViewTransform: vi.fn(), setLiveParameterFrame: vi.fn(),
    setPayload: vi.fn(() => ({ runtimeDiagnosticDetails: [] })),
    setViewInteractionEnabled: vi.fn(), setActiveVariantSelection: vi.fn(),
    setDynamicsTuning: vi.fn(), clear: vi.fn(), dispose: vi.fn()
  };
  hooks.renderer.mockReturnValue(renderer);
  vi.stubGlobal("window", {
    runtimePlayerStage: {
      stageView: {
        reportStatus: async () => {}, getFrame: frame.read, getViewTransform: transform.read,
        onFrameChanged: frameChanged.on, onApplyViewTransformRequested: viewChanged.on,
        onApplyDisplayViewTransformRequested: listen, onArrangeStateChanged: listen,
        getArrangeState: async () => ({ arrangeModeEnabled: false })
      },
      runtimeExport: {
        getLoadedPayload: model.read, onLoadedPayload: loaded.on, onStatusChanged: status.on
      },
      liveParameters: { getLatestFrame: live.read, onFrame: sample.on, onCleared: listen },
      variants: { getStatus: async () => ({ activeVariantSelection: null }), onStatusChanged: listen },
      dynamicsTuning: { getEffectiveProfile: async () => null, onEffectiveProfileChanged: listen },
      stagePngCapture: { onCaptureRequested: listen }
    }
  });
  StageWindowApp();
  const close = hooks.effect.mock.calls.at(-1)![0]();
  return { renderer, frame, transform, model, live, frameChanged, viewChanged, loaded, status, sample, close };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Stage preview restoration", () => {
  it("holds the latest model until frame and view arrive and ignores older replies", async () => {
    const preview = mountPreview();
    const { renderer } = preview;
    preview.loaded.send("intermediate");
    preview.loaded.send("current");
    preview.viewChanged.send(view);
    expect(renderer.setPayload).not.toHaveBeenCalled();
    preview.frameChanged.send(wideFrame);
    expect(renderer.setPayload).toHaveBeenCalledWith("current");
    expect(renderer.setFrame.mock.invocationCallOrder[0]).toBeLessThan(renderer.setPayload.mock.invocationCallOrder[0]!);
    expect(renderer.setViewTransform.mock.invocationCallOrder[0]).toBeLessThan(renderer.setPayload.mock.invocationCallOrder[0]!);
    preview.sample.send(9);
    preview.live.finish(3);
    preview.model.finish("stale");
    preview.frame.finish(defaultStageFrame);
    preview.transform.finish({ ...view, zoomScale: 1 });
    await Promise.resolve();
    expect(renderer.setPayload).toHaveBeenCalledOnce();
    expect(renderer.setFrame.mock.calls).toEqual([[wideFrame]]);
    expect(renderer.setViewTransform.mock.calls).toEqual([
      [{ zoomScale: view.zoomScale, pan: view.pan }, { notify: false }]
    ]);
    expect(renderer.setLiveParameterFrame.mock.calls).toEqual([[9]]);
    preview.close();
    expect(preview.frameChanged.unsubscribe).toHaveBeenCalledOnce();
    expect(renderer.dispose).toHaveBeenCalledOnce();
  });

  it("clears a pending model before restoring a frame and keeps late replies out of a closed preview", async () => {
    const preview = mountPreview();
    preview.loaded.send("removed");
    preview.status.send({ status: "empty" });
    preview.frame.finish(wideFrame);
    preview.transform.finish(view);
    await Promise.resolve();
    expect(preview.renderer.clear).toHaveBeenCalledOnce();
    expect(preview.renderer.setPayload).not.toHaveBeenCalled();
    preview.loaded.send("replacement");
    expect(preview.renderer.setPayload).toHaveBeenCalledWith("replacement");
    preview.close();
    preview.model.finish("old");
    preview.live.finish(17);
    await Promise.resolve();
    expect(preview.renderer.setPayload).toHaveBeenCalledOnce();
    expect(preview.renderer.setLiveParameterFrame).not.toHaveBeenCalled();
  });
});
