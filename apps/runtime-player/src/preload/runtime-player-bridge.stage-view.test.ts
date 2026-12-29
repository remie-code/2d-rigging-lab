import { beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn()
}));

vi.mock("electron", () => ({
  contextBridge: {
    exposeInMainWorld: electronMocks.exposeInMainWorld
  },
  ipcRenderer: {
    invoke: electronMocks.invoke,
    on: electronMocks.on,
    removeListener: electronMocks.removeListener
  }
}));

import type {
  RuntimePlayerApi,
  RuntimePlayerStageStateSnapshot,
  RuntimePlayerStageViewTransform
} from "./runtime-player-bridge-contract";
import type {
  RuntimePlayerStageRenderMetricsSnapshot
} from "./performance-diagnostics-contract";
import { installRuntimePlayerBridge } from "./runtime-player-bridge";
import { stageViewBridgeChannels } from "./stage-view-bridge-channels";
import { windowBridgeChannels } from "./window-bridge-channels";
import { inputBridgeChannels } from "./input-bridge-channels";
import { inputProfileBridgeChannels } from "./input-profile-bridge-channels";
import { channelBridgeChannels } from "./channel-bridge-channels";
import { inputPreferencesBridgeChannels } from "./input-preferences-bridge-channels";
import { handTrackingBridgeChannels as hand } from "./hand-tracking-bridge-channels";

describe("installRuntimePlayerBridge stageView", () => {
  beforeEach(() => {
    electronMocks.exposeInMainWorld.mockReset();
    electronMocks.invoke.mockReset();
    electronMocks.on.mockReset();
    electronMocks.removeListener.mockReset();
  });

  it("routes hand controls independently and removes the exact preview and status subscriptions", () => {
    const api = installAndReadRuntimePlayerApi().handTracking;
    api.getStatus();
    api.listCameras();
    api.update({ enabled: false });
    api.update({ cameraId: "test" });
    api.setPreview(true);
    api.setPreview(false);
    expect(electronMocks.invoke.mock.calls).toEqual([
      [hand.getStatus], [hand.listCameras], [hand.update, { enabled: false }], [hand.update, { cameraId: "test" }],
      [hand.setPreview, true], [hand.setPreview, false]
    ]);
    const status = vi.fn(), preview = vi.fn();
    const unsubscribe = api.onStatusChanged(status), close = api.onPreview(preview);
    const calls = electronMocks.on.mock.calls.slice(-2);
    expect(calls.map(([channel]) => channel)).toEqual([hand.statusChanged, hand.preview]);
    calls[0]![1]({}, { state: "idle" });
    calls[1]![1]({}, { preview: "mock" });
    expect(status).toHaveBeenCalledWith({ state: "idle" });
    expect(preview).toHaveBeenCalledWith({ preview: "mock" });
    unsubscribe();
    close();
    expect(electronMocks.removeListener.mock.calls.slice(-2)).toEqual(calls);
  });

  it("routes window operations without target IDs and preserves saved input defaults", () => {
    const api = installAndReadRuntimePlayerApi();
    api.windows.getContext();
    api.windows.openSettings();
    api.windows.minimize();
    api.windows.close();
    api.input.connect();
    api.input.connect({ receivePort: 51027 });
    api.inputPreferences.getStatus();
    api.channel.setAutoOpen(false);
    expect(electronMocks.invoke.mock.calls).toEqual([
      [windowBridgeChannels.getContext], [windowBridgeChannels.openSettings],
      [windowBridgeChannels.minimize], [windowBridgeChannels.close],
      [inputBridgeChannels.connect], [inputBridgeChannels.connect, { receivePort: 51027 }],
      [inputPreferencesBridgeChannels.getStatus], [channelBridgeChannels.setAutoOpen, false]
    ]);
  });

  it("forwards the displayed profile and generation for look-forward without changing legacy requests", () => {
    const api = installAndReadRuntimePlayerApi();
    const request = { kind: "3d", profileId: "profile", generation: 7 } as const;
    api.inputProfile.lookForward();
    api.inputProfile.lookForward(request);
    expect(electronMocks.invoke.mock.calls).toEqual([
      [inputProfileBridgeChannels.lookForward], [inputProfileBridgeChannels.lookForward, request]
    ]);
  });

  it("returns the current Stage snapshot after retrying the window save", async () => {
    const api = installAndReadRuntimePlayerApi();
    const snapshot = { persistence: { status: "saved" } };
    electronMocks.invoke.mockResolvedValueOnce(snapshot);
    expect(await api.stageView.retryWindowSave()).toBe(snapshot);
    expect(stageViewBridgeChannels.retryWindowSave).toBe("runtime-player:stage-view:retry-window-save");
    expect(electronMocks.invoke.mock.calls).toEqual([[stageViewBridgeChannels.retryWindowSave]]);
  });

  it("maps Control stageView invocations to the Stage view IPC channels", () => {
    const api = installAndReadRuntimePlayerApi();
    const transform = createTransform({
      zoomScale: 1.5,
      pan: { x: -8, y: 16 }
    });

    api.stageView.getState();
    api.stageView.getViewTransform();
    api.stageView.getRenderMetrics();
    api.stageView.reportViewTransform(transform);
    api.stageView.focusStage();
    api.stageView.resetView();
    api.stageView.centerModel();
    api.stageView.setArrangeMode(true);
    api.stageView.setClickThrough(true);
    api.stageView.setAlwaysOnTop(true);
    api.stageView.updateStageMotionSettings({ enabled: true });
    api.stageView.copyWindowTitle();
    api.focusStage();
    api.resetStagePosition();

    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      1,
      stageViewBridgeChannels.getState
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      2,
      stageViewBridgeChannels.getViewTransform
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      3,
      stageViewBridgeChannels.getRenderMetrics
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      4,
      stageViewBridgeChannels.reportViewTransform,
      transform
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      5,
      stageViewBridgeChannels.focusStage
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      6,
      stageViewBridgeChannels.resetView
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      7,
      stageViewBridgeChannels.centerModel
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      8,
      stageViewBridgeChannels.setArrangeMode,
      true
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      9,
      stageViewBridgeChannels.setClickThrough,
      true
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      10,
      stageViewBridgeChannels.setAlwaysOnTop,
      true
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      11,
      stageViewBridgeChannels.updateStageMotionSettings,
      { enabled: true }
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      12,
      stageViewBridgeChannels.copyWindowTitle
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      13,
      stageViewBridgeChannels.focusStage
    );
    expect(electronMocks.invoke).toHaveBeenNthCalledWith(
      14,
      stageViewBridgeChannels.resetView
    );
  });

  it("delivers stageView stateChanged payloads and cleans up subscriptions", () => {
    const api = installAndReadRuntimePlayerApi();
    const callback = vi.fn();
    const payload = {
      stageView: {
        transform: createTransform({
          zoomScale: 1.25,
          pan: { x: 0, y: 0 }
        })
      }
    } as RuntimePlayerStageStateSnapshot;

    const unsubscribe = api.stageView.onStateChanged(callback);

    expect(electronMocks.on).toHaveBeenCalledWith(
      stageViewBridgeChannels.stateChanged,
      expect.any(Function)
    );
    const listener = electronMocks.on.mock.calls[0]?.[1] as
      | ((event: unknown, payload: RuntimePlayerStageStateSnapshot) => void)
      | undefined;
    expect(listener).toBeTypeOf("function");

    listener?.({}, payload);
    unsubscribe();

    expect(callback).toHaveBeenCalledWith(payload);
    expect(electronMocks.removeListener).toHaveBeenCalledWith(
      stageViewBridgeChannels.stateChanged,
      listener
    );
  });

  it("delivers stageView renderMetricsChanged payloads and cleans up subscriptions", () => {
    const api = installAndReadRuntimePlayerApi();
    const callback = vi.fn();
    const payload = createRenderMetrics();

    const unsubscribe = api.stageView.onRenderMetricsChanged(callback);

    expect(electronMocks.on).toHaveBeenCalledWith(
      stageViewBridgeChannels.renderMetricsChanged,
      expect.any(Function)
    );
    const listener = electronMocks.on.mock.calls[0]?.[1] as
      | ((event: unknown, payload: RuntimePlayerStageRenderMetricsSnapshot | null) => void)
      | undefined;
    expect(listener).toBeTypeOf("function");

    listener?.({}, payload);
    listener?.({}, null);
    unsubscribe();

    expect(callback.mock.calls).toEqual([[payload], [null]]);
    expect(electronMocks.removeListener).toHaveBeenCalledWith(
      stageViewBridgeChannels.renderMetricsChanged,
      listener
    );
  });
});

function installAndReadRuntimePlayerApi(): RuntimePlayerApi {
  installRuntimePlayerBridge();
  expect(electronMocks.exposeInMainWorld).toHaveBeenCalledWith(
    "runtimePlayer",
    expect.any(Object)
  );
  return electronMocks.exposeInMainWorld.mock.calls[0]?.[1] as RuntimePlayerApi;
}

function createTransform(input: {
  readonly zoomScale: number;
  readonly pan: RuntimePlayerStageViewTransform["pan"];
}): RuntimePlayerStageViewTransform {
  return {
    zoomScale: input.zoomScale,
    pan: input.pan,
    coordinateSpace: "stage-frame-center-v2"
  };
}

function createRenderMetrics(): RuntimePlayerStageRenderMetricsSnapshot {
  return {
    renderCount: 10,
    scheduledRenderCount: 8,
    immediateRenderCount: 2,
    liveFrameMessageCount: 12,
    stageViewTransformMessageCount: 3,
    stageDisplayTransformMessageCount: 4,
    duplicateTransformSkipCount: 1,
    coalescedLiveFrameCount: 2,
    lastRafDeltaMs: 16,
    rafDeltaSampleCount: 7,
    lastRenderDurationMs: 4,
    renderDurationSampleCount: 10,
    canvasWidth: 1280,
    canvasHeight: 720,
    devicePixelRatio: 1
  };
}
