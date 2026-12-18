import { clipboard, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { assertControlSender, isWindowSender, sendControlEvent } from "./window-management/control-ipc";

import { stageViewBridgeChannels } from "../preload/stage-view-bridge-channels";
import { defaultStageFrame, type StageFrame } from "../shared/stage-frame";
import type {
  RuntimePlayerStageRenderMetricsSnapshot
} from "../preload/performance-diagnostics-contract";
import type {
  RuntimePlayerStageArrangeState,
  RuntimePlayerStageCaptureState,
  RuntimePlayerStageMotionSettings,
  RuntimePlayerStageStateSnapshot,
  RuntimePlayerStageViewActionResult,
  RuntimePlayerStageViewStatus,
  RuntimePlayerStageViewStatusReport,
  RuntimePlayerStageViewTransform
} from "../preload/runtime-player-bridge-contract";
import { runtimePlayerStageWindowTitle } from "../preload/runtime-player-bridge-contract";
import {
  getRuntimePlayerStageWindowLifecycle,
  type RuntimePlayerWindowSet
} from "./window-management/runtime-player-windows";
import { RuntimePlayerStageViewStatusState } from "./stage-view-status-state";
import type { RuntimePlayerWindowStateController } from "./window-state/window-state-controller";
import {
  centerRuntimePlayerStageViewTransform,
  createResetRuntimePlayerStageViewTransform,
  normalizeRuntimePlayerStageViewTransform
} from "./window-state/window-state-document";
import {
  readRuntimePlayerStageRenderMetricsSnapshot
} from "./performance-diagnostics-metrics-validation";

export interface RegisterStageViewBridgeHandlersInput {
  readonly getFrame?: () => StageFrame;
  readonly windows: RuntimePlayerWindowSet;
  readonly windowState: RuntimePlayerWindowStateController;
  readonly state?: RuntimePlayerStageViewStatusState;
  readonly onCaptureStateChanged?: () => void;
  readonly onStageMotionSettingsChanged?: (
    settings: RuntimePlayerStageMotionSettings
  ) => void;
  readonly onStageWindowReopened?: () => void | Promise<void>;
  readonly focusThreeDPreview?: () => Promise<void> | null;
  readonly isThreeD?: () => boolean;
}

export interface RuntimePlayerStageViewBridgeRegistration {
  publishFrame(frame: StageFrame): void;
  readonly statusState: RuntimePlayerStageViewStatusState;
  getCaptureState(): RuntimePlayerStageCaptureState;
  focusStage(): Promise<RuntimePlayerStageViewActionResult>;
  publishDisplayViewTransform(
    transform: RuntimePlayerStageViewTransform | null
  ): void;
  disableClickThrough(): boolean;
}

export function registerStageViewBridgeHandlers(
  input: RegisterStageViewBridgeHandlersInput
): RuntimePlayerStageViewBridgeRegistration {
  const statusState = input.state ?? new RuntimePlayerStageViewStatusState();
  const mutableCaptureState = {
    arrangeModeEnabled: false,
    clickThroughEnabled: false
  };
  let latestRenderMetrics: RuntimePlayerStageRenderMetricsSnapshot | null = null;
  const getState = (): RuntimePlayerStageStateSnapshot =>
    createStageStateSnapshot(input, statusState.getStatus(), mutableCaptureState);
  const getArrangeState = (): RuntimePlayerStageArrangeState => ({
    arrangeModeEnabled: mutableCaptureState.arrangeModeEnabled
  });
  const publishState = (): void => {
    sendControlEvent(
      input.windows.controlWindow,
      stageViewBridgeChannels.stateChanged,
      getState()
    );
  };
  const publishArrangeState = (): void => {
    sendToWindow(
      input.windows.stageWindow,
      stageViewBridgeChannels.arrangeStateChanged,
      getArrangeState()
    );
  };
  const publishCaptureState = (): void => {
    publishState();
    publishArrangeState();
    input.onCaptureStateChanged?.();
  };
  const applyCurrentStageWindowEnvironment = (): void => {
    const stageWindow = input.windows.stageWindow;

    if (stageWindow.isDestroyed()) {
      return;
    }

    applyStageClickThrough(stageWindow, mutableCaptureState.clickThroughEnabled);
    applyStageAlwaysOnTop(stageWindow, input.windowState.getStageAlwaysOnTop());
  };

  applyStageClickThrough(input.windows.stageWindow, false);
  applyStageAlwaysOnTop(
    input.windows.stageWindow,
    input.windowState.getStageAlwaysOnTop()
  );
  getRuntimePlayerStageWindowLifecycle(input.windows)
    ?.onStageWindowChanged((event) => {
      if (event.reason === "closed") {
        latestRenderMetrics = null;
        sendControlEvent(input.windows.controlWindow, stageViewBridgeChannels.renderMetricsChanged, null);
        mutableCaptureState.arrangeModeEnabled = false;
        mutableCaptureState.clickThroughEnabled = false;
        const status = statusState.setReportedStatus(
          createStageWindowUnavailableStatusReport()
        );
        sendControlEvent(
          input.windows.controlWindow,
          stageViewBridgeChannels.statusChanged,
          status
        );
      }

      if (event.reason === "created") {
        applyCurrentStageWindowEnvironment();
      }

      publishCaptureState();
    });

  input.windowState.subscribe(publishState);

  const stageOnly = new Set<string>([
    stageViewBridgeChannels.getFrame, stageViewBridgeChannels.getArrangeState,
    stageViewBridgeChannels.reportStatus, stageViewBridgeChannels.reportViewTransform,
    stageViewBridgeChannels.reportRenderMetrics
  ]);
  const allowedInMain = new Set<string>([
    stageViewBridgeChannels.getStatus, stageViewBridgeChannels.getState, stageViewBridgeChannels.getViewTransform,
    stageViewBridgeChannels.getRenderMetrics, stageViewBridgeChannels.focusStage
  ]);
  function handle(channel: string, action: (event: IpcMainInvokeEvent, value: unknown) => unknown) {
    ipcMain.handle(channel, (event, value: unknown) => {
      if (stageOnly.has(channel)) {
        if (!isWindowSender(event, input.windows.stageWindow)) throw new Error("ステージからのみ操作できます。");
      } else if (channel !== stageViewBridgeChannels.getViewTransform || !isWindowSender(event, input.windows.stageWindow)) {
        assertControlSender(event, input.windows.controlWindow, allowedInMain.has(channel) ? "both" : "settings");
      }
      return action(event, value);
    });
  }

  handle(stageViewBridgeChannels.getStatus, () => statusState.getStatus());
  handle(stageViewBridgeChannels.getState, () => getState());
  handle(stageViewBridgeChannels.retryWindowSave, async () => {
    const before = input.windowState.getDocument();
    await input.windowState.retrySave();
    if (before.stageEnvironment !== input.windowState.getDocument().stageEnvironment) {
      applyCurrentStageWindowEnvironment();
    }
    if (before.stageMotion !== input.windowState.getDocument().stageMotion) {
      input.onStageMotionSettingsChanged?.(input.windowState.getStageMotionSettings());
    }
    if (before.stageView !== input.windowState.getDocument().stageView) {
      sendToWindow(input.windows.stageWindow, stageViewBridgeChannels.applyViewTransformRequested,
        input.windowState.getStageViewTransform());
    }
    return getState();
  });
  handle(stageViewBridgeChannels.getFrame, () => input.getFrame?.() ?? defaultStageFrame);
  handle(stageViewBridgeChannels.getArrangeState, () =>
    getArrangeState()
  );
  handle(stageViewBridgeChannels.getViewTransform, () =>
    input.windowState.getStageViewTransform()
  );
  handle(stageViewBridgeChannels.getRenderMetrics, () =>
    latestRenderMetrics
  );
  handle(stageViewBridgeChannels.reportStatus, (_event, report: unknown) => {
    const status = statusState.setReportedStatus(report);
    sendControlEvent(
      input.windows.controlWindow,
      stageViewBridgeChannels.statusChanged,
      status
    );
    publishState();
    return status;
  });
  handle(
    stageViewBridgeChannels.reportViewTransform,
    (_event, transform: unknown) => {
      if (!input.isThreeD?.()) input.windowState.updateStageViewTransform(transform);
      return getState();
    }
  );
  handle(
    stageViewBridgeChannels.reportRenderMetrics,
    (_event, snapshot: unknown) => {
      latestRenderMetrics =
        readRuntimePlayerStageRenderMetricsSnapshot(snapshot);
      sendControlEvent(
        input.windows.controlWindow,
        stageViewBridgeChannels.renderMetricsChanged,
        latestRenderMetrics
      );
      return latestRenderMetrics;
    }
  );
  const focusStage = async () => {
    const preview = input.focusThreeDPreview?.();
    if (preview) {
      try {
        await preview;
        return createStageViewActionResult({ message: "3D preview shown.", status: getState() });
      } catch {
        return createStageViewActionResult({
          result: "error", message: "3D preview could not be shown.", status: getState()
        });
      }
    }
    return focusStageWindow({
      input,
      mutableCaptureState,
      getState,
      publishCaptureState
    });
  };
  handle(stageViewBridgeChannels.focusStage, () => focusStage());
  handle(stageViewBridgeChannels.setArrangeMode, (_event, enabled) =>
    setArrangeModeEnabled({
      input,
      mutableCaptureState,
      getState,
      publishCaptureState,
      enabled: readIpcBoolean(enabled)
    })
  );
  handle(stageViewBridgeChannels.setClickThrough, (_event, enabled) =>
    setClickThroughEnabled({
      input,
      mutableCaptureState,
      getState,
      publishCaptureState,
      enabled: readIpcBoolean(enabled),
      source: "control"
    })
  );
  handle(stageViewBridgeChannels.setAlwaysOnTop, (_event, enabled) =>
    setAlwaysOnTopEnabled({
      input,
      getState,
      publishState,
      enabled: readIpcBoolean(enabled)
    })
  );
  handle(
    stageViewBridgeChannels.updateStageMotionSettings,
    (_event, update: unknown) =>
      updateStageMotionSettings({
        input,
        getState,
        publishState,
        update
      })
  );
  handle(stageViewBridgeChannels.copyWindowTitle, () =>
    copyStageWindowTitle(input, getState)
  );
  handle(stageViewBridgeChannels.resetView, () => {
    const transform = input.windowState.updateStageViewTransform(
      createResetRuntimePlayerStageViewTransform()
    );
    sendToWindow(
      input.windows.stageWindow,
      stageViewBridgeChannels.applyViewTransformRequested,
      transform
    );

    return createStageViewActionResult({
      message: "Stage view reset.",
      status: getState()
    });
  });
  handle(stageViewBridgeChannels.centerModel, () => {
    const transform = input.windowState.updateStageViewTransform(
      centerRuntimePlayerStageViewTransform(
        input.windowState.getStageViewTransform()
      )
    );
    sendToWindow(
      input.windows.stageWindow,
      stageViewBridgeChannels.applyViewTransformRequested,
      transform
    );

    return createStageViewActionResult({
      message: "Stage model centered.",
      status: getState()
    });
  });

  return {
    statusState,
    getCaptureState: () =>
      createRuntimePlayerStageCaptureState(input, mutableCaptureState),
    focusStage,
    publishFrame: (frame) =>
      sendToWindow(input.windows.stageWindow, stageViewBridgeChannels.frameChanged, frame),
    publishDisplayViewTransform: (transform) => {
      sendToWindow(
        input.windows.stageWindow,
        stageViewBridgeChannels.applyDisplayViewTransformRequested,
        transform
      );
    },
    disableClickThrough: () => {
      if (!mutableCaptureState.clickThroughEnabled) {
        return false;
      }

      setClickThroughEnabled({
        input,
        mutableCaptureState,
        getState,
        publishCaptureState,
        enabled: false,
        source: "recovery"
      });
      return true;
    }
  };
}

function sendToWindow(
  window: BrowserWindow,
  channel: string,
  payload: RuntimePlayerStageViewStatus |
    StageFrame |
    RuntimePlayerStageStateSnapshot |
    RuntimePlayerStageRenderMetricsSnapshot |
    RuntimePlayerStageViewTransform |
    null |
    RuntimePlayerStageArrangeState
): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }

  window.webContents.send(channel, payload);
}

function createStageStateSnapshot(
  input: RegisterStageViewBridgeHandlersInput,
  renderStatus: RuntimePlayerStageViewStatus,
  mutableCaptureState: {
    readonly arrangeModeEnabled: boolean;
    readonly clickThroughEnabled: boolean;
  }
): RuntimePlayerStageStateSnapshot {
  return {
    stageWindow: input.windows.stageWindow.isDestroyed()
      ? {
          windowState: "destroyed",
          bounds: null
        }
      : {
          windowState: "created",
          bounds: input.windows.stageWindow.getBounds()
        },
    stageView: {
      renderStatus,
      transform: normalizeRuntimePlayerStageViewTransform(
        input.windowState.getStageViewTransform()
      )
    },
    stageMotion: {
      settings: input.windowState.getStageMotionSettings()
    },
    persistence: input.windowState.getPersistenceSnapshot(),
    capture: createRuntimePlayerStageCaptureState(input, mutableCaptureState)
  };
}

function createRuntimePlayerStageCaptureState(
  input: RegisterStageViewBridgeHandlersInput,
  mutableCaptureState: {
    readonly arrangeModeEnabled: boolean;
    readonly clickThroughEnabled: boolean;
  }
): RuntimePlayerStageCaptureState {
  return {
    arrangeModeEnabled: mutableCaptureState.arrangeModeEnabled,
    clickThroughEnabled: mutableCaptureState.clickThroughEnabled,
    alwaysOnTopEnabled: input.windowState.getStageAlwaysOnTop(),
    windowTitle: input.windows.stageWindow.isDestroyed() ? runtimePlayerStageWindowTitle :
      input.windows.stageWindow.getTitle?.() ?? runtimePlayerStageWindowTitle,
    background: "transparent",
    stageUi: mutableCaptureState.arrangeModeEnabled
      ? "arrange-overlay-visible"
      : "hidden"
  };
}

function createStageWindowUnavailableStatusReport(): RuntimePlayerStageViewStatusReport {
  return {
    status: "empty",
    statusLabel: "Stage unavailable",
    message: "Stage Window is closed. Use Focus Stage to reopen it.",
    details: []
  };
}

async function focusStageWindow(input: {
  readonly input: RegisterStageViewBridgeHandlersInput;
  readonly mutableCaptureState: {
    arrangeModeEnabled: boolean;
    clickThroughEnabled: boolean;
  };
  readonly getState: () => RuntimePlayerStageStateSnapshot;
  readonly publishCaptureState: () => void;
}): Promise<RuntimePlayerStageViewActionResult> {
  let stageWindow = input.input.windows.stageWindow;

  if (stageWindow.isDestroyed()) {
    const stageWindowLifecycle = getRuntimePlayerStageWindowLifecycle(
      input.input.windows
    );

    if (stageWindowLifecycle === null) {
      return createStageViewActionResult({
        result: "error",
        message: "Stage Window is not available.",
        status: input.getState()
      });
    }

    input.mutableCaptureState.arrangeModeEnabled = false;
    input.mutableCaptureState.clickThroughEnabled = false;

    try {
      stageWindow = await stageWindowLifecycle.reopenStageWindow();
    } catch (error) {
      input.publishCaptureState();
      return createStageViewActionResult({
        result: "error",
        message: `Stage Window could not be reopened: ${toErrorMessage(error)}`,
        status: input.getState()
      });
    }

    applyStageClickThrough(stageWindow, false);
    applyStageAlwaysOnTop(
      stageWindow,
      input.input.windowState.getStageAlwaysOnTop()
    );
    input.publishCaptureState();
    await input.input.onStageWindowReopened?.();
  }

  if (stageWindow.isMinimized()) {
    stageWindow.restore();
  }

  stageWindow.show();
  stageWindow.focus();

  return createStageViewActionResult({
    message: "Stage Window focused.",
    status: input.getState()
  });
}

function setArrangeModeEnabled(input: {
  readonly input: RegisterStageViewBridgeHandlersInput;
  readonly mutableCaptureState: {
    arrangeModeEnabled: boolean;
    clickThroughEnabled: boolean;
  };
  readonly getState: () => RuntimePlayerStageStateSnapshot;
  readonly publishCaptureState: () => void;
  readonly enabled: boolean;
}): RuntimePlayerStageViewActionResult {
  const stageWindow = input.input.windows.stageWindow;

  if (stageWindow.isDestroyed()) {
    return createStageViewActionResult({
      result: "error",
      message: "Stage Window is not available.",
      status: input.getState()
    });
  }

  let message = input.enabled
    ? "Stage arrange mode enabled."
    : "Stage arrange mode disabled.";
  let changed = input.mutableCaptureState.arrangeModeEnabled !== input.enabled;

  if (input.enabled && input.mutableCaptureState.clickThroughEnabled) {
    input.mutableCaptureState.clickThroughEnabled = false;
    applyStageClickThrough(stageWindow, false);
    changed = true;
    message = "Stage arrange mode enabled; click-through disabled.";
  }

  input.mutableCaptureState.arrangeModeEnabled = input.enabled;

  if (changed) {
    input.publishCaptureState();
  }

  return createStageViewActionResult({
    message,
    status: input.getState()
  });
}

function setClickThroughEnabled(input: {
  readonly input: RegisterStageViewBridgeHandlersInput;
  readonly mutableCaptureState: {
    arrangeModeEnabled: boolean;
    clickThroughEnabled: boolean;
  };
  readonly getState: () => RuntimePlayerStageStateSnapshot;
  readonly publishCaptureState: () => void;
  readonly enabled: boolean;
  readonly source: "control" | "recovery";
}): RuntimePlayerStageViewActionResult {
  const stageWindow = input.input.windows.stageWindow;

  if (input.enabled && stageWindow.isDestroyed()) {
    return createStageViewActionResult({
      result: "error",
      message: "Stage Window is not available.",
      status: input.getState()
    });
  }

  let changed = input.mutableCaptureState.clickThroughEnabled !== input.enabled;
  let message = input.enabled
    ? "Stage click-through enabled."
    : "Stage click-through disabled.";

  if (input.enabled && input.mutableCaptureState.arrangeModeEnabled) {
    input.mutableCaptureState.arrangeModeEnabled = false;
    changed = true;
    message = "Stage click-through enabled; arrange mode disabled.";
  }

  input.mutableCaptureState.clickThroughEnabled = input.enabled;

  if (!stageWindow.isDestroyed()) {
    applyStageClickThrough(stageWindow, input.enabled);
  }

  if (changed) {
    input.publishCaptureState();
  }

  return createStageViewActionResult({
    message: input.source === "recovery"
      ? "Stage click-through disabled from recovery menu."
      : message,
    status: input.getState()
  });
}

function setAlwaysOnTopEnabled(input: {
  readonly input: RegisterStageViewBridgeHandlersInput;
  readonly getState: () => RuntimePlayerStageStateSnapshot;
  readonly publishState: () => void;
  readonly enabled: boolean;
}): RuntimePlayerStageViewActionResult {
  const stageWindow = input.input.windows.stageWindow;

  if (stageWindow.isDestroyed()) {
    return createStageViewActionResult({
      result: "error",
      message: "Stage Window is not available.",
      status: input.getState()
    });
  }

  applyStageAlwaysOnTop(stageWindow, input.enabled);
  input.input.windowState.updateStageAlwaysOnTop(input.enabled);
  input.publishState();

  return createStageViewActionResult({
    message: input.enabled
      ? "Stage always-on-top enabled."
      : "Stage always-on-top disabled.",
    status: input.getState()
  });
}

function updateStageMotionSettings(input: {
  readonly input: RegisterStageViewBridgeHandlersInput;
  readonly getState: () => RuntimePlayerStageStateSnapshot;
  readonly publishState: () => void;
  readonly update: unknown;
}): RuntimePlayerStageViewActionResult {
  const settings = input.input.windowState.updateStageMotionSettings(
    input.update
  );
  input.input.onStageMotionSettingsChanged?.(settings);
  input.publishState();

  return createStageViewActionResult({
    message: "Stage Motion settings updated.",
    status: input.getState()
  });
}

function copyStageWindowTitle(
  input: RegisterStageViewBridgeHandlersInput,
  getState: () => RuntimePlayerStageStateSnapshot
): RuntimePlayerStageViewActionResult {
  // Copy the live OS window title so the role- (and model-) suffixed title the
  // Stage window actually carries is what lands on the clipboard, keeping the
  // two instances distinguishable in OBS window pickers.
  const stageWindow = input.windows.stageWindow;
  const windowTitle = stageWindow.isDestroyed()
    ? runtimePlayerStageWindowTitle
    : stageWindow.getTitle();

  clipboard.writeText(windowTitle);

  return createStageViewActionResult({
    message: `Stage window title copied: ${windowTitle}`,
    status: getState()
  });
}

function applyStageClickThrough(
  stageWindow: BrowserWindow,
  enabled: boolean
): void {
  if (stageWindow.isDestroyed()) {
    return;
  }

  stageWindow.setIgnoreMouseEvents(enabled);
}

function applyStageAlwaysOnTop(
  stageWindow: BrowserWindow,
  enabled: boolean
): void {
  if (stageWindow.isDestroyed()) {
    return;
  }

  stageWindow.setAlwaysOnTop(enabled);
}

function readIpcBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("Stage view boolean action payload must be a boolean.");
  }

  return value;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createStageViewActionResult(input: {
  readonly result?: RuntimePlayerStageViewActionResult["result"];
  readonly message: string;
  readonly status: RuntimePlayerStageStateSnapshot;
}): RuntimePlayerStageViewActionResult {
  return {
    result: input.result ?? "ok",
    message: input.message,
    status: input.status,
    atIso: new Date().toISOString()
  };
}
