import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultStageFrame, type StageFrame } from "../../shared/stage-frame";
import type { RuntimePlayerLiveParameterFrame } from "../../preload/live-parameter-bridge-contract";
import { liveParameterBridgeChannels as live } from "../../preload/live-parameter-bridge-channels";
import { stageViewBridgeChannels } from "../../preload/stage-view-bridge-channels";
import { RuntimePlayerBrowserSourceSession } from "../broadcast-source/browser-source-session";
import { createModelMappingProfileTestPayload } from "../models/two-d/mapping/profiles/model-mapping-profile-test-fixtures.test-support";
import { RuntimePlayerStageMotionRuntime } from "../stage-motion/stage-motion-runtime";
import { registerRuntimeVariantBridgeHandlers } from "../variant-controller/runtime-variant-bridge-handlers";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { RuntimePlayerWindowStateController } from "../window-state/window-state-controller";
import { createEmptyRuntimePlayerWindowStateDocument } from "../window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "../window-state/window-state-store";
import { createStageOutput, type StageOutputSink } from "./stage-output";

const handlers = new Map<string, (event?: unknown) => unknown>();
vi.mock("electron", () => ({
  get ipcMain() { return { handle: handlers.set.bind(handlers) }; }
}));

const transformChannel = stageViewBridgeChannels.applyDisplayViewTransformRequested;
const model = createModelMappingProfileTestPayload();
const loadedAtIso = model.loadedAtIso;

function frame(sequence: number, packageId = model.summary.packageId): RuntimePlayerLiveParameterFrame {
  return {
    schemaVersion: "runtime-player-live-parameter-frame-v1",
    runtimeExport: { packageId, packageRevision: 1, loadedAtIso },
    producedAtIso: loadedAtIso,
    sequence,
    sourceFrameTimestampMs: sequence,
    parameterValues: { angleX: sequence }
  };
}

function outputSink() {
  return {
    publishRuntimeExportLoaded: vi.fn(),
    clearRuntimeExport: vi.fn(),
    publishActiveVariantSelection: vi.fn(),
    publishDynamicsTuningProfile: vi.fn(),
    publishLiveParameterFrame: vi.fn(),
    clearLatestFrame: vi.fn(),
    publishStageDisplayState: vi.fn()
  } satisfies StageOutputSink;
}

function setup(getFrame: () => StageFrame = () => defaultStageFrame) {
  let closed = false;
  const send = vi.fn();
  const stageWindow = {
    isDestroyed: () => closed,
    getBounds: () => ({ x: 1, y: 2, width: 640, height: 480 }),
    webContents: { isDestroyed: () => closed, mainFrame: {}, send },
    isMinimized: () => false,
    setIgnoreMouseEvents: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    focus: vi.fn(),
    show: vi.fn()
  };
  const windows = {
    stageWindow,
    controlWindow: { ...stageWindow, webContents: { isDestroyed: () => false, send: vi.fn() } },
    stageWindowLifecycle: {
      onStageWindowChanged: vi.fn(),
      async reopenStageWindow() {
        closed = false;
        return stageWindow;
      }
    }
  } as unknown as RuntimePlayerWindowSet;
  const windowState = new RuntimePlayerWindowStateController({
    store: new RuntimePlayerWindowStateStore({ windowStateFilePath: "unused" }),
    snapshot: {
      document: createEmptyRuntimePlayerWindowStateDocument(),
      warningMessages: [],
      state: "missing"
    }
  });
  const browser = new RuntimePlayerBrowserSourceSession({ token: "fixture" });
  const variants = registerRuntimeVariantBridgeHandlers({ windows });
  const getActiveInputProfile = vi.fn(async () => null);
  const getMotionMirror = vi.fn(() => true);
  const onStageWindowReopened = vi.fn();
  let offset = 0;
  const output = createStageOutput({
    getFrame, windows,
    windowState,
    browserSourceServer: browser,
    runtimeVariantBridge: variants,
    onCaptureStateChanged: vi.fn(),
    onStageWindowReopened,
    getInputSubsystem: () => ({
      getLatestTrackingFrame: () => null,
      getMotionMirror,
      getSessionNeutral: () => null,
      getActiveInputProfile,
      getStageMotionDrive: () => ({
        settings: windowState.getStageMotionSettings(),
        timestampMs: ++offset,
        horizontalInput: null,
        depthInput: null,
        stageYOffsetPx: offset
      })
    })
  });
  output.connectOutput(browser);
  output.publishRuntimeExportLoaded(model);
  send.mockClear();
  return {
    output, browser, variants, send, onStageWindowReopened, getActiveInputProfile, getMotionMirror,
    stageEvent: { sender: stageWindow.webContents, senderFrame: stageWindow.webContents.mainFrame },
    close: () => { closed = true; }
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  handlers.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Stage output", () => {
  it.each(["old", "new"])("drops pre-switch motion without resetting depth when the %s profile finishes first", async first => {
    const { output, getMotionMirror, getActiveInputProfile } = setup();
    const update = vi.spyOn(RuntimePlayerStageMotionRuntime.prototype, "update");
    const reset = vi.spyOn(RuntimePlayerStageMotionRuntime.prototype, "reset");
    output.liveParameters.publishFrame(frame(1));
    await Promise.resolve();
    expect(update.mock.calls[0]?.[0].mirror).toBe(true);
    reset.mockClear();
    let resolveOld!: (profile: null) => void;
    let resolveNew!: (profile: null) => void;
    getActiveInputProfile.mockReturnValueOnce(new Promise((done) => { resolveOld = done; }));
    getActiveInputProfile.mockReturnValueOnce(new Promise((done) => { resolveNew = done; }));
    output.liveParameters.publishFrame(frame(2));
    getMotionMirror.mockReturnValue(false);
    output.requestStageMotionRepublish();
    if (first === "old") resolveOld(null);
    else resolveNew(null);
    await Promise.resolve();
    expect(update).toHaveBeenCalledTimes(first === "old" ? 1 : 2);
    if (first === "old") resolveNew(null);
    else resolveOld(null);
    await Promise.resolve();
    expect(reset).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1]?.[0]).toMatchObject({
      mirror: false, baseTransform: update.mock.calls[0]?.[0].baseTransform
    });
  });

  it("retains the frame through a closed preview and pending motion sample without waiting for a profile", async () => {
    let currentFrame = defaultStageFrame;
    const { output, browser, getActiveInputProfile, send, close, stageEvent } = setup(() => currentFrame);
    const sink = outputSink();
    output.connectOutput(sink);
    expect(handlers.get(stageViewBridgeChannels.getFrame)!(stageEvent)).toEqual(defaultStageFrame);
    let finish!: (profile: null) => void;
    getActiveInputProfile.mockImplementationOnce(() => new Promise<null>((resolve) => { finish = resolve; }));
    output.liveParameters.publishFrame(frame(1));
    close();
    currentFrame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };
    output.stageViewBridge.publishFrame(currentFrame);
    output.requestStageMotionRepublish();
    expect(getActiveInputProfile).toHaveBeenCalledOnce();
    expect(browser.getStatus().stageDisplayState).toMatchObject({
      frame: currentFrame, stageWindow: { bounds: null }, stageView: { transform: { pan: { y: 0 } } }
    });
    expect(send).not.toHaveBeenCalledWith(stageViewBridgeChannels.frameChanged, currentFrame);
    finish(null);
    await Promise.resolve();
    expect(sink.publishStageDisplayState.mock.calls.at(-1)?.[0]).toMatchObject({
      frame: currentFrame, stageView: { transform: { pan: { y: 1 } } }
    });
    await output.stageViewBridge.focusStage();
    expect(handlers.get(stageViewBridgeChannels.getFrame)!(stageEvent)).toEqual(currentFrame);
    output.stageViewBridge.publishFrame(currentFrame);
    expect(send).toHaveBeenCalledWith(stageViewBridgeChannels.frameChanged, currentFrame);
    const late = outputSink();
    output.connectOutput(late);
    expect(late.publishStageDisplayState.mock.calls[0]?.[0]).toMatchObject({ frame: currentFrame });
    expect(late.publishStageDisplayState.mock.invocationCallOrder[0])
      .toBeLessThan(late.publishRuntimeExportLoaded.mock.invocationCallOrder[0]!);
  });

  it("drops frames and motion from unattached models and previous loads", async () => {
    const { output, getActiveInputProfile, send } = setup();
    const sink = outputSink();
    output.connectOutput(sink);
    output.clearRuntimeExport();
    send.mockClear();
    output.liveParameters.publishFrame(frame(1));
    output.requestStageMotionRepublish();
    await Promise.resolve();
    expect(getActiveInputProfile).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalledWith(transformChannel, expect.anything());
    expect(output.liveParameters.getLatestFrame()).toBeNull();
    output.publishRuntimeExportLoaded({ ...model, loadedAtIso: "2026-09-01T00:00:00.000Z" });
    output.liveParameters.publishFrame(frame(2));
    expect(output.liveParameters.getLatestFrame()).toBeNull();
    expect(send).not.toHaveBeenCalledWith(live.frame, expect.anything());
    expect(sink.publishLiveParameterFrame).not.toHaveBeenCalled();
  });

  it("replays the current model, variants, tuning, transform and frame to a late output", async () => {
    const { output, variants } = setup();
    const sink = outputSink();
    const selection = {
      ...variants.getStatus().activeVariantSelection,
      updatedAtIso: loadedAtIso
    };
    variants.publishStatus({ ...variants.getStatus(), activeVariantSelection: selection });
    const profile = {
      schemaVersion: "runtime-player-effective-dynamics-tuning-v1" as const,
      revision: 2, fingerprint: "fixture", updatedAtIso: loadedAtIso,
      exportIdentity: {
        packageId: model.summary.packageId, packageRevision: 1,
        packageHash: "hash", parameterSignatureHash: "parameters"
      },
      dynamicsSignatureHash: "dynamics", groups: {}
    };
    output.publishDynamicsTuningProfile(profile);
    output.liveParameters.publishFrame(frame(1));
    await Promise.resolve();
    const disconnect = output.connectOutput(sink);
    expect(sink.publishRuntimeExportLoaded).toHaveBeenCalledWith(model, selection, profile);
    expect(sink.publishStageDisplayState.mock.calls[0]?.[0]).toMatchObject({
      stageView: { transform: { pan: { y: 1 } } }
    });
    expect(sink.publishLiveParameterFrame).toHaveBeenCalledWith(frame(1));
    variants.publishStatus();
    output.publishDynamicsTuningProfile(null);
    expect(sink.publishActiveVariantSelection).toHaveBeenCalledWith(variants.getStatus().activeVariantSelection);
    expect(sink.publishDynamicsTuningProfile).toHaveBeenCalledWith(null);
    disconnect();
    output.clearRuntimeExport("changing");
    expect(sink.clearRuntimeExport).not.toHaveBeenCalled();
    const empty = outputSink();
    output.connectOutput(empty);
    expect(empty.clearRuntimeExport).toHaveBeenCalledWith("changing");
    expect(empty.publishRuntimeExportLoaded).not.toHaveBeenCalled();
    expect(empty.publishLiveParameterFrame).not.toHaveBeenCalled();
    expect(empty.publishStageDisplayState.mock.calls[0]?.[0]).toMatchObject({
      stageView: { transform: { pan: { y: 0 } } }
    });
  });

  it("suspends only preview, cancels resume on reconnect and replays after the last disconnect", async () => {
    const { output, browser, send, close, onStageWindowReopened, stageEvent } = setup();
    const sink = outputSink();
    output.connectOutput(sink);
    const client = { send: vi.fn(), close: vi.fn() };
    const id = browser.addClient(client);
    expect(send).toHaveBeenCalledWith(live.cleared);
    expect(send).toHaveBeenCalledWith(transformChannel, null);
    send.mockClear();
    output.liveParameters.publishFrame(frame(1));
    await Promise.resolve();
    expect(handlers.get(live.getLatestFrame)!(stageEvent)).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(browser.getStatus().latestFrame?.sequence).toBe(1);
    expect(sink.publishLiveParameterFrame).toHaveBeenCalledWith(frame(1));
    close();
    await output.stageViewBridge.focusStage();
    expect(onStageWindowReopened).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalledWith(live.frame, frame(1));
    expect(send).not.toHaveBeenCalledWith(transformChannel, expect.anything());
    browser.removeClient(id);
    vi.advanceTimersByTime(1999);
    const second = browser.addClient(client);
    vi.advanceTimersByTime(2000);
    expect(handlers.get(live.getLatestFrame)!(stageEvent)).toBeNull();
    browser.removeClient(second);
    output.liveParameters.publishFrame(frame(2));
    await Promise.resolve();
    vi.advanceTimersByTime(1999);
    expect(send).not.toHaveBeenCalledWith(live.frame, frame(2));
    vi.advanceTimersByTime(1);
    expect(handlers.get(live.getLatestFrame)!(stageEvent)).toEqual(frame(2));
    expect(send).toHaveBeenCalledWith(live.frame, frame(2));
    expect(send).toHaveBeenLastCalledWith(transformChannel, expect.objectContaining({ pan: { x: 0, y: 2 } }));
  });

  it("keeps delivering with no preview window and restores the latest native frame on reopen", async () => {
    const { output, browser, send, close } = setup();
    const sink = outputSink();
    output.connectOutput(sink);
    close();
    output.liveParameters.publishFrame(frame(1));
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    expect(browser.getStatus().latestFrame?.sequence).toBe(1);
    expect(sink.publishStageDisplayState.mock.calls.at(-1)?.[0]).toMatchObject({
      stageWindow: { bounds: null }, stageView: { transform: { pan: { y: 1 } } }
    });
    await output.stageViewBridge.focusStage();
    expect(send).toHaveBeenCalledWith(live.frame, frame(1));
    expect(send).toHaveBeenLastCalledWith(transformChannel, expect.objectContaining({ pan: { x: 0, y: 1 } }));
  });

  it("clears a reconnecting output's retained frame when input was cleared while disconnected", () => {
    const { output } = setup();
    const sink = outputSink();
    output.liveParameters.publishFrame(frame(1));
    const detach = output.connectOutput(sink);
    detach();
    output.liveParameters.clear();
    expect(sink.clearLatestFrame).not.toHaveBeenCalled();
    output.connectOutput(sink);
    expect(sink.clearLatestFrame).toHaveBeenCalledOnce();
    expect(sink.publishLiveParameterFrame).toHaveBeenCalledOnce();
  });

  it("cancels a pending preview resume and ignores a failed profile read on shutdown", async () => {
    const { output, browser, getActiveInputProfile, send, variants } = setup();
    const sink = outputSink();
    output.connectOutput(sink);
    const id = browser.addClient({ send: vi.fn(), close: vi.fn() });
    browser.removeClient(id);
    getActiveInputProfile.mockRejectedValueOnce(new Error("profile unavailable"));
    output.liveParameters.publishFrame(frame(1));
    output.dispose();
    vi.clearAllMocks();
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).not.toHaveBeenCalled();
    variants.publishStatus();
    expect(sink.publishActiveVariantSelection).not.toHaveBeenCalled();
    expect(() => output.connectOutput(sink)).toThrow("disposed");
  });

  it.each(["exchange", "clear", "dispose", "newer result"])(
    "ignores an input profile completed after %s, including motion history",
    async (action) => {
      const { output, getActiveInputProfile, send, browser } = setup();
      const update = vi.spyOn(RuntimePlayerStageMotionRuntime.prototype, "update");
      const publish = vi.spyOn(browser, "publishStageDisplayState");
      const sink = outputSink();
      output.connectOutput(sink);
      let resolve!: (profile: null) => void;
      getActiveInputProfile.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
      output.liveParameters.publishFrame(frame(1));
      if (action === "exchange") {
        output.clearRuntimeExport();
        output.publishRuntimeExportLoaded(createModelMappingProfileTestPayload({ packageId: "next" }));
      } else if (action === "clear") {
        output.liveParameters.clear();
      } else if (action === "dispose") {
        output.dispose();
      }
      if (action === "exchange" || action === "newer result") {
        output.liveParameters.publishFrame(frame(2, action === "exchange" ? "next" : model.summary.packageId));
        await Promise.resolve();
        expect(update).toHaveBeenCalledOnce();
      }
      vi.clearAllMocks();
      resolve(null);
      await Promise.resolve();
      expect(update).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
      expect(sink.publishStageDisplayState).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    }
  );

  it("isolates a throwing output from subsequent delivery and model exchange", () => {
    const { output, browser } = setup();
    const broken = outputSink();
    const healthy = outputSink();
    output.connectOutput(broken);
    output.connectOutput(healthy);
    const error = new Error("renderer closed");
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    broken.clearRuntimeExport.mockImplementation(() => { throw error; });
    output.clearRuntimeExport();
    output.publishRuntimeExportLoaded(model);
    expect(report).toHaveBeenCalledWith(expect.any(String), error);
    expect(broken.publishRuntimeExportLoaded).toHaveBeenCalledOnce();
    expect(healthy.publishRuntimeExportLoaded).toHaveBeenCalledTimes(2);
    expect(browser.getStatus().runtimeExport).toMatchObject({ state: "loaded" });
  });
});
