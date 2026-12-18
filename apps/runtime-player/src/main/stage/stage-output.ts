import type { RuntimePlayerEffectiveDynamicsTuningProfile } from "../../preload/dynamics-tuning-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerStageViewTransform } from "../../preload/runtime-player-bridge-contract";
import { canApplyLiveParameterFrame } from "../../shared/stage-live-parameter-frame-match";
import { defaultStageFrame, type StageFrame } from "../../shared/stage-frame";
import {
  registerBrowserSourceBridgeHandlers,
  type RuntimePlayerBrowserSourceStatusProvider
} from "../broadcast-source/browser-source-bridge-handlers";
import type { RuntimePlayerBrowserSourceServer } from "../broadcast-source/browser-source-server";
import { LocalPreviewLiveRenderSuspensionPolicy } from "../broadcast-source/local-preview-live-render-suspension";
import {
  registerLiveParameterBridgeHandlers,
  type RuntimePlayerLiveParameterBridgeRegistration
} from "../live-parameter-bridge-handlers";
import type { RuntimePlayerInputSubsystem } from "../role-composition/input-subsystem";
import { RuntimePlayerStageMotionRuntime } from "../stage-motion/stage-motion-runtime";
import {
  createRuntimePlayerStageMotionDisplayState,
  publishRuntimePlayerStageMotionDisplayState,
  type RuntimePlayerStageMotionTransportNotification
} from "../stage-motion/stage-motion-transport";
import { registerStageViewBridgeHandlers } from "../stage-view-bridge-handlers";
import type { RuntimePlayerVariantBridgeRegistration } from "../variant-controller/runtime-variant-bridge-handlers";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import type { RuntimePlayerWindowStateController } from "../window-state/window-state-controller";

// Synchronous delivery only. Each output owns async errors, status, and resource shutdown.
export type StageOutputSink = Pick<RuntimePlayerBrowserSourceServer,
  | "publishRuntimeExportLoaded"
  | "clearRuntimeExport"
  | "publishActiveVariantSelection"
  | "publishDynamicsTuningProfile"
  | "publishLiveParameterFrame"
  | "clearLatestFrame"
  | "publishStageDisplayState"
>;

export type StageOutput = ReturnType<typeof createStageOutput>;

export function createStageOutput(input: {
  readonly windows: RuntimePlayerWindowSet;
  readonly windowState: RuntimePlayerWindowStateController;
  readonly getFrame?: () => StageFrame;
  readonly browserSourceServer: RuntimePlayerBrowserSourceStatusProvider;
  readonly runtimeVariantBridge: RuntimePlayerVariantBridgeRegistration;
  readonly onCaptureStateChanged: () => void;
  readonly onStageWindowReopened: () => void;
  readonly focusThreeDPreview?: () => Promise<void> | null;
  readonly isThreeD?: () => boolean;
  readonly getInputSubsystem: () => Pick<RuntimePlayerInputSubsystem,
    "getLatestTrackingFrame" | "getActiveInputProfile" | "getSessionNeutral" | "getStageMotionDrive" | "getMotionMirror"
  > | null;
}) {
  const { windows, windowState, browserSourceServer, runtimeVariantBridge } = input;
  const getFrame = input.getFrame ?? (() => defaultStageFrame);
  const sinks = new Set<StageOutputSink>();
  let disposed = false;
  let payload: RuntimeExportLoadedPayload | null = null;
  let emptyLabel: string | undefined;
  let selection = runtimeVariantBridge.getStatus().activeVariantSelection;
  let dynamics: RuntimePlayerEffectiveDynamicsTuningProfile | null = null;
  let displayTransform = windowState.getStageViewTransform();
  let displayFrame = getFrame();
  let nativeTransform: RuntimePlayerStageViewTransform | null = null;
  let previewSuspended = false;

  function publish(send: (sink: StageOutputSink) => void): void {
    for (const sink of sinks) {
      try {
        send(sink);
      } catch (error) {
        // A failed renderer must not abort model exchange or interrupt another output.
        sinks.delete(sink);
        console.error("Stage output disconnected after delivery failed", error);
      }
    }
  }

  const browserBridge = registerBrowserSourceBridgeHandlers({
    windows,
    statusProvider: browserSourceServer
  });
  const unsubscribeVariants = runtimeVariantBridge.onStatusChanged((status) => {
    selection = status.activeVariantSelection;
    publish((sink) => sink.publishActiveVariantSelection(selection));
  });
  const preview = registerLiveParameterBridgeHandlers({ windows });
  const motion = new RuntimePlayerStageMotionRuntime();
  let requested = 0;
  let applied = 0;
  let lastRequestedMirror = true;

  function resetStageMotion(): void {
    applied = ++requested;
    motion.reset();
  }

  function stageBounds() {
    return windows.stageWindow.isDestroyed() ? null : windows.stageWindow.getBounds();
  }

  function publishDisplay(notify: RuntimePlayerStageMotionTransportNotification): void {
    displayFrame = getFrame();
    publishRuntimePlayerStageMotionDisplayState({
      frame: displayFrame,
      browserSourceTransform: displayTransform,
      nativeDisplayTransform: nativeTransform,
      stageWindowBounds: stageBounds(),
      deliverToNativeStageWindow: !previewSuspended,
      notify,
      publishBrowserSourceStageDisplayState: (state, options) =>
        publish((sink) => sink.publishStageDisplayState(state, options)),
      publishNativeStageDisplayTransform: (transform) =>
        stageViewBridge.publishDisplayViewTransform(transform)
    });
  }

  async function updateMotion(notify: RuntimePlayerStageMotionTransportNotification) {
    if (disposed) return;
    const request = ++requested;
    const source = payload === null ? null : input.getInputSubsystem();
    const mirror = source?.getMotionMirror?.() ?? true;
    if (lastRequestedMirror !== mirror) {
      // Invalidate older profile reads immediately, without resetting depth smoothing.
      applied = request - 1;
      lastRequestedMirror = mirror;
    }
    const trackingFrame = source?.getLatestTrackingFrame() ?? null;
    let inputProfile;
    try {
      inputProfile = await source?.getActiveInputProfile();
    } catch (error) {
      if (!disposed && request > applied) {
        console.error("Could not read Stage Motion input profile", error);
      }
      return;
    }
    // Do not advance smoothing history across a reset or a newer completed frame.
    if (request <= applied || disposed) return;
    applied = request;
    const result = motion.update({
      baseTransform: windowState.getStageViewTransform(),
      settings: windowState.getStageMotionSettings(),
      trackingFrame,
      mirror,
      inputProfile: inputProfile ?? null,
      sessionNeutral: source?.getSessionNeutral() ?? null,
      drive: source?.getStageMotionDrive() ?? null
    });
    displayTransform = result.browserSourceTransform;
    nativeTransform = result.nativeDisplayTransform;
    publishDisplay(notify);
  }

  function requestStageMotionRepublish(): void {
    if (disposed) return;
    // Frame changes do not depend on an input profile or advance motion history.
    const frame = getFrame();
    if (frame.logicalWidth !== displayFrame.logicalWidth ||
        frame.pixelWidth !== displayFrame.pixelWidth ||
        frame.pixelHeight !== displayFrame.pixelHeight) {
      publishDisplay("immediate");
      return;
    }
    void updateMotion("immediate");
  }

  function replayPreview(): void {
    if (disposed || previewSuspended) return;
    preview.publishLatestFrameToStageWindow({ resetBeforePublish: true });
    stageViewBridge.publishDisplayViewTransform(nativeTransform);
  }

  const stageViewBridge = registerStageViewBridgeHandlers({
    windows,
    windowState,
    focusThreeDPreview: () => input.focusThreeDPreview?.() ?? null,
    isThreeD: () => input.isThreeD?.() ?? false,
    getFrame,
    onCaptureStateChanged: input.onCaptureStateChanged,
    onStageWindowReopened: () => {
      if (disposed) return;
      input.onStageWindowReopened();
      runtimeVariantBridge.publishStatus();
      replayPreview();
    },
    onStageMotionSettingsChanged: () => {
      resetStageMotion();
      requestStageMotionRepublish();
    }
  });
  const unsubscribeWindow = windowState.subscribe(requestStageMotionRepublish);
  const policy = new LocalPreviewLiveRenderSuspensionPolicy({
    onStateChanged: ({ suspended }) => {
      if (disposed || suspended === previewSuspended) return;
      previewSuspended = suspended;
      preview.setStageWindowLiveFrameDeliveryEnabled(!suspended);
      if (suspended) {
        preview.clearStageWindowLiveParameterFrame();
        stageViewBridge.publishDisplayViewTransform(null);
      } else {
        replayPreview();
      }
    }
  });
  const unsubscribeBrowser = browserSourceServer.onStatusChanged((status) => {
    policy.updateConnectedClientCount(status.connectedClientCount);
  });
  policy.updateConnectedClientCount(browserSourceServer.getStatus().connectedClientCount);

  const liveParameters: RuntimePlayerLiveParameterBridgeRegistration = {
    ...preview,
    publishFrame: (frame) => {
      if (disposed || !canApplyLiveParameterFrame(frame, payload)) return;
      preview.publishFrame(frame, { deliverToStageWindow: !previewSuspended });
      publish((sink) => sink.publishLiveParameterFrame(frame));
      void updateMotion("sampled");
    },
    clear: () => {
      if (disposed) return;
      resetStageMotion();
      preview.clear();
      publish((sink) => sink.clearLatestFrame());
      displayTransform = windowState.getStageViewTransform();
      nativeTransform = null;
      publishDisplay("immediate");
    }
  };

  function resetModelMotion(): void {
    if (preview.getLatestFrame() !== null || nativeTransform !== null) {
      liveParameters.clear();
    } else {
      resetStageMotion();
    }
  }

  function replayDisplay(sink: StageOutputSink): void {
    sink.publishStageDisplayState(createRuntimePlayerStageMotionDisplayState({
      frame: getFrame(),
      stageWindowBounds: stageBounds(),
      transform: displayTransform
    }), { notify: "immediate" });
  }

  // Replay synchronously before subscribing, so a startup error leaves no subscription.
  function connectOutput(sink: StageOutputSink): () => void {
    if (disposed) throw new Error("Stage output is disposed");
    if (sinks.has(sink)) throw new Error("Stage output is already connected");
    replayDisplay(sink);
    if (payload === null) {
      sink.clearRuntimeExport(emptyLabel);
    } else {
      sink.publishRuntimeExportLoaded(payload, selection, dynamics);
    }
    const frame = preview.getLatestFrame();
    if (payload !== null) {
      if (frame === null) sink.clearLatestFrame();
      else sink.publishLiveParameterFrame(frame);
    }
    sinks.add(sink);
    return () => { sinks.delete(sink); };
  }

  return {
    stageViewBridge,
    liveParameters,
    resetStageMotion,
    requestStageMotionRepublish,
    connectOutput,
    publishRuntimeExportLoaded: (
      next: RuntimeExportLoadedPayload,
      variants = runtimeVariantBridge.getStatus().activeVariantSelection,
      profile = dynamics
    ) => {
      if (disposed) return;
      resetModelMotion();
      payload = next;
      selection = variants;
      dynamics = profile;
      displayTransform = windowState.getStageViewTransform();
      publishDisplay("immediate");
      publish((sink) => sink.publishRuntimeExportLoaded(next, variants, profile));
    },
    clearRuntimeExport: (statusLabel?: string) => {
      if (disposed) return;
      resetModelMotion();
      payload = null;
      emptyLabel = statusLabel;
      dynamics = null;
      publish((sink) => sink.clearRuntimeExport(statusLabel));
    },
    publishDynamicsTuningProfile: (profile: RuntimePlayerEffectiveDynamicsTuningProfile | null) => {
      if (disposed || (profile !== null && payload === null)) return;
      dynamics = profile;
      publish((sink) => sink.publishDynamicsTuningProfile(profile));
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      policy.dispose();
      unsubscribeBrowser();
      unsubscribeWindow();
      unsubscribeVariants();
      browserBridge.dispose();
      sinks.clear();
      payload = null;
    }
  };
}
