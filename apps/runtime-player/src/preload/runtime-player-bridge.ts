import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import {
  type RuntimePlayerApi,
  type RuntimePlayerStageViewStatus,
  type RuntimePlayerStageStateSnapshot,
  type RuntimePlayerStageViewTransform,
  type RuntimePlayerPlaceholderAction,
  runtimePlayerPlaceholderActions
} from "./runtime-player-bridge-contract";
import { browserSourceBridgeChannels } from "./browser-source-bridge-channels";
import { createCharacterBridge } from "./character-bridge";
import { createOutputBridge } from "./output-bridge";
import { dynamicsTuningBridgeChannels } from "./dynamics-tuning-bridge-channels";
import { physiologyBridgeChannels } from "./physiology-bridge-channels";
import { channelBridgeChannels } from "./channel-bridge-channels";
import { inputBridgeChannels } from "./input-bridge-channels";
import { createInputPreferencesBridge } from "./input-preferences-bridge";
import { createHandTrackingBridge } from "./hand-tracking-bridge";
import { windowBridgeChannels } from "./window-bridge-channels";
import { inputProfileBridgeChannels } from "./input-profile-bridge-channels";
import { liveParameterBridgeChannels } from "./live-parameter-bridge-channels";
import { modelMappingBridgeChannels } from "./model-mapping-bridge-channels";
import { placeholderBridgeChannels } from "./placeholder-bridge-channels";
import { runtimeExportBridgeChannels } from "./runtime-export-bridge-channels";
import { runtimeVariantBridgeChannels } from "./runtime-variant-bridge-channels";
import { stagePngCaptureBridgeChannels } from "./stage-png-capture-bridge-channels";
import { stageViewBridgeChannels } from "./stage-view-bridge-channels";
import type {
  RuntimePlayerInputDiagnosticsSnapshot,
  RuntimePlayerInputStatus
} from "./input-bridge-contract";
import type {
  RuntimePlayerStageRenderMetricsSnapshot
} from "./performance-diagnostics-contract";
import type {
  RuntimePlayerInputProfileActionResult,
  RuntimePlayerInputProfileStatus
} from "./input-profile-bridge-contract";
import type { RuntimePlayerLiveParameterFrame } from "./live-parameter-bridge-contract";
import type {
  RuntimePlayerMappingActionResult,
  RuntimePlayerMappingStatus
} from "./model-mapping-bridge-contract";
import type {
  RuntimeExportLoadedPayload,
  RuntimeExportRestoreLastDirectoryRequest,
  RuntimeExportStatus
} from "./runtime-export-bridge-contract";
import type {
  RuntimePlayerVariantControllerStatus
} from "./runtime-variant-bridge-contract";
import type {
  RuntimePlayerBrowserSourceStatus
} from "./browser-source-status-contract";
import type {
  RuntimePlayerDynamicsTuningActionResult,
  RuntimePlayerDynamicsTuningStatus
} from "./dynamics-tuning-bridge-contract";
import type {
  PhysiologyActionResult,
  PhysiologyStatus
} from "./physiology-bridge-contract";
import type {
  RuntimePlayerControlChannelActionResult,
  RuntimePlayerControlChannelStatus
} from "./channel-bridge-contract";

const placeholderActionSet = new Set<string>(runtimePlayerPlaceholderActions);

function assertPlaceholderAction(
  action: RuntimePlayerPlaceholderAction
): RuntimePlayerPlaceholderAction {
  if (!placeholderActionSet.has(action)) {
    throw new Error(`Unsupported Runtime Player placeholder action: ${action}`);
  }

  return action;
}

export function installRuntimePlayerBridge(): void {
  const runtimePlayerApi: RuntimePlayerApi = {
    windows: {
      getContext: () => ipcRenderer.invoke(windowBridgeChannels.getContext),
      openSettings: () => ipcRenderer.invoke(windowBridgeChannels.openSettings),
      minimize: () => ipcRenderer.invoke(windowBridgeChannels.minimize),
      close: () => ipcRenderer.invoke(windowBridgeChannels.close)
    },
    inputPreferences: createInputPreferencesBridge(),
    handTracking: createHandTrackingBridge(),
    characters: createCharacterBridge(),
    outputs: createOutputBridge(),
    runtimeExport: {
      getStatus: () =>
        ipcRenderer.invoke(runtimeExportBridgeChannels.getStatus),
      openDirectory: () =>
        ipcRenderer.invoke(runtimeExportBridgeChannels.openDirectory),
      restoreLastDirectory: (
        request?: RuntimeExportRestoreLastDirectoryRequest
      ) =>
        ipcRenderer.invoke(
          runtimeExportBridgeChannels.restoreLastDirectory,
          request
        ),
      getLoadedPayload: () =>
        ipcRenderer.invoke(runtimeExportBridgeChannels.getLoadedPayload),
      onStatusChanged: (callback) =>
        subscribeToRuntimeExportEvent(
          runtimeExportBridgeChannels.statusChanged,
          callback
        ),
      onLoadedPayload: (callback) =>
        subscribeToRuntimeExportEvent(
          runtimeExportBridgeChannels.loadedPayload,
          callback
        )
    },
    input: {
      getStatus: () => ipcRenderer.invoke(inputBridgeChannels.getStatus),
      connect: (request) => request === undefined
        ? ipcRenderer.invoke(inputBridgeChannels.connect)
        : ipcRenderer.invoke(inputBridgeChannels.connect, request),
      disconnect: () => ipcRenderer.invoke(inputBridgeChannels.disconnect),
      getDiagnostics: () =>
        ipcRenderer.invoke(inputBridgeChannels.getDiagnostics),
      copyDiagnostics: () =>
        ipcRenderer.invoke(inputBridgeChannels.copyDiagnostics),
      onStatusChanged: (callback) =>
        subscribeToInputEvent(inputBridgeChannels.statusChanged, callback),
      onDiagnosticsChanged: (callback) =>
        subscribeToInputEvent(inputBridgeChannels.diagnosticsChanged, callback)
    },
    inputProfile: {
      getStatus: () =>
        ipcRenderer.invoke(inputProfileBridgeChannels.getStatus),
      setActiveProfile: (request) =>
        ipcRenderer.invoke(inputProfileBridgeChannels.setActiveProfile, request),
      useTemporaryDefaults: () =>
        ipcRenderer.invoke(inputProfileBridgeChannels.useTemporaryDefaults),
      lookForward: (request) => request === undefined
        ? ipcRenderer.invoke(inputProfileBridgeChannels.lookForward)
        : ipcRenderer.invoke(inputProfileBridgeChannels.lookForward, request),
      startCalibration: (request = {}) =>
        ipcRenderer.invoke(
          inputProfileBridgeChannels.startCalibration,
          request
        ),
      cancelCalibration: request => request === undefined
        ? ipcRenderer.invoke(inputProfileBridgeChannels.cancelCalibration)
        : ipcRenderer.invoke(inputProfileBridgeChannels.cancelCalibration, request),
      recordCalibrationSample: request => request === undefined
        ? ipcRenderer.invoke(inputProfileBridgeChannels.recordCalibrationSample)
        : ipcRenderer.invoke(inputProfileBridgeChannels.recordCalibrationSample, request),
      advanceCalibrationPrompt: request => request === undefined
        ? ipcRenderer.invoke(inputProfileBridgeChannels.advanceCalibrationPrompt)
        : ipcRenderer.invoke(inputProfileBridgeChannels.advanceCalibrationPrompt, request),
      finishCalibration: (request = {}) =>
        ipcRenderer.invoke(
          inputProfileBridgeChannels.finishCalibration,
          request
        ),
      onStatusChanged: (callback) =>
        subscribeToInputProfileEvent(
          inputProfileBridgeChannels.statusChanged,
          callback
        )
    },
    modelMapping: {
      getStatus: () =>
        ipcRenderer.invoke(modelMappingBridgeChannels.getStatus),
      regenerateAutoMapping: (expected) =>
        ipcRenderer.invoke(modelMappingBridgeChannels.regenerateAutoMapping, expected),
      resetToAutoMap: (expected) =>
        ipcRenderer.invoke(modelMappingBridgeChannels.resetToAutoMap, expected),
      retryProfileSave: (expected) =>
        ipcRenderer.invoke(modelMappingBridgeChannels.retryProfileSave, expected),
      updateSlot: (request, expected) =>
        ipcRenderer.invoke(modelMappingBridgeChannels.updateSlot, request, expected),
      setVowelLipsyncEnabled: (request, expected) =>
        ipcRenderer.invoke(modelMappingBridgeChannels.setVowelLipsyncEnabled, request, expected),
      onStatusChanged: (callback) =>
        subscribeToModelMappingEvent(
          modelMappingBridgeChannels.statusChanged,
          callback
        )
    },
    dynamicsTuning: {
      getStatus: () =>
        ipcRenderer.invoke(dynamicsTuningBridgeChannels.getStatus),
      updateGroup: (request, expected) =>
        ipcRenderer.invoke(dynamicsTuningBridgeChannels.updateGroup, request, expected),
      resetGroup: (request, expected) =>
        ipcRenderer.invoke(dynamicsTuningBridgeChannels.resetGroup, request, expected),
      retryProfileSave: (expected) =>
        ipcRenderer.invoke(dynamicsTuningBridgeChannels.retryProfileSave, expected),
      onStatusChanged: (callback) =>
        subscribeToDynamicsTuningEvent(
          dynamicsTuningBridgeChannels.statusChanged,
          callback
        )
    },
    physiology: {
      getStatus: () =>
        ipcRenderer.invoke(physiologyBridgeChannels.getStatus),
      updateTone: (request, expected) =>
        ipcRenderer.invoke(physiologyBridgeChannels.updateTone, request, expected),
      setStagePresenceEnabled: (request, expected) =>
        ipcRenderer.invoke(physiologyBridgeChannels.setStagePresenceEnabled, request, expected),
      resetSection: (request, expected) =>
        ipcRenderer.invoke(physiologyBridgeChannels.resetSection, request, expected),
      retryProfileSave: (expected) =>
        ipcRenderer.invoke(physiologyBridgeChannels.retryProfileSave, expected),
      onStatusChanged: (callback) =>
        subscribeToPhysiologyEvent(
          physiologyBridgeChannels.statusChanged,
          callback
        )
    },
    channel: {
      setAutoOpen: (enabled) => ipcRenderer.invoke(channelBridgeChannels.setAutoOpen, enabled),
      getStatus: () =>
        ipcRenderer.invoke(channelBridgeChannels.getStatus),
      openChannel: () =>
        ipcRenderer.invoke(channelBridgeChannels.openChannel),
      closeChannel: () =>
        ipcRenderer.invoke(channelBridgeChannels.closeChannel),
      onStatusChanged: (callback) =>
        subscribeToChannelEvent(
          channelBridgeChannels.statusChanged,
          callback
        )
    },
    variants: {
      getStatus: () =>
        ipcRenderer.invoke(runtimeVariantBridgeChannels.getStatus),
      selectSingle: (request) =>
        ipcRenderer.invoke(runtimeVariantBridgeChannels.selectSingle, request),
      toggleMulti: (request) =>
        ipcRenderer.invoke(runtimeVariantBridgeChannels.toggleMulti, request),
      resetToDefault: (request) =>
        ipcRenderer.invoke(runtimeVariantBridgeChannels.resetToDefault, request),
      onStatusChanged: (callback) =>
        subscribeToRuntimeVariantEvent(
          runtimeVariantBridgeChannels.statusChanged,
          callback
        )
    },
    liveParameters: {
      getLatestFrame: () =>
        ipcRenderer.invoke(liveParameterBridgeChannels.getLatestFrame),
      onFrame: (callback) =>
        subscribeToLiveParameterFrameEvent(
          liveParameterBridgeChannels.frame,
          callback
        ),
      onCleared: (callback) =>
        subscribeToVoidEvent(liveParameterBridgeChannels.cleared, callback)
    },
    stageView: {
      getStatus: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.getStatus),
      getState: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.getState),
      reportStatus: (status) =>
        ipcRenderer.invoke(stageViewBridgeChannels.reportStatus, status),
      reportViewTransform: (transform) =>
        ipcRenderer.invoke(
          stageViewBridgeChannels.reportViewTransform,
          transform
        ),
      focusStage: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.focusStage),
      resetView: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.resetView),
      retryWindowSave: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.retryWindowSave),
      centerModel: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.centerModel),
      setArrangeMode: (enabled) =>
        ipcRenderer.invoke(stageViewBridgeChannels.setArrangeMode, enabled),
      setClickThrough: (enabled) =>
        ipcRenderer.invoke(stageViewBridgeChannels.setClickThrough, enabled),
      setAlwaysOnTop: (enabled) =>
        ipcRenderer.invoke(stageViewBridgeChannels.setAlwaysOnTop, enabled),
      updateStageMotionSettings: (update) =>
        ipcRenderer.invoke(
          stageViewBridgeChannels.updateStageMotionSettings,
          update
        ),
      copyWindowTitle: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.copyWindowTitle),
      getViewTransform: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.getViewTransform),
      getRenderMetrics: () =>
        ipcRenderer.invoke(stageViewBridgeChannels.getRenderMetrics),
      onStatusChanged: (callback) =>
        subscribeToStageViewStatusEvent(
          stageViewBridgeChannels.statusChanged,
          callback
        ),
      onStateChanged: (callback) =>
        subscribeToStageViewStateEvent(
          stageViewBridgeChannels.stateChanged,
          callback
        ),
      onRenderMetricsChanged: (callback) =>
        subscribeToStageRenderMetricsEvent(
          stageViewBridgeChannels.renderMetricsChanged,
          callback
        ),
      onApplyViewTransformRequested: (callback) =>
        subscribeToStageViewTransformEvent(
          stageViewBridgeChannels.applyViewTransformRequested,
          callback
        ),
      onResetViewRequested: (callback) =>
        subscribeToVoidEvent(stageViewBridgeChannels.resetRequested, callback)
    },
    stagePngCapture: {
      capturePng: () =>
        ipcRenderer.invoke(stagePngCaptureBridgeChannels.capturePng),
      openFolder: () =>
        ipcRenderer.invoke(stagePngCaptureBridgeChannels.openFolder)
    },
    browserSource: {
      getStatus: () =>
        ipcRenderer.invoke(browserSourceBridgeChannels.getStatus),
      onStatusChanged: (callback) =>
        subscribeToBrowserSourceStatusEvent(
          browserSourceBridgeChannels.statusChanged,
          callback
        )
    },
    getStartupStatus: () =>
      ipcRenderer.invoke(placeholderBridgeChannels.getStartupStatus),
    getStageStatus: () =>
      ipcRenderer.invoke(placeholderBridgeChannels.getStageStatus),
    performPlaceholderAction: (action) =>
      ipcRenderer.invoke(
        placeholderBridgeChannels.performPlaceholderAction,
        assertPlaceholderAction(action)
      ),
    focusStage: () => ipcRenderer.invoke(stageViewBridgeChannels.focusStage),
    resetStagePosition: () =>
      ipcRenderer.invoke(stageViewBridgeChannels.resetView)
  };

  contextBridge.exposeInMainWorld("runtimePlayer", runtimePlayerApi);
}

function subscribeToVoidEvent(
  channel: string,
  callback: () => void
): () => void {
  const listener = () => {
    callback();
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToStageViewStatusEvent(
  channel: string,
  callback: (payload: RuntimePlayerStageViewStatus) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerStageViewStatus
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToStageViewStateEvent(
  channel: string,
  callback: (payload: RuntimePlayerStageStateSnapshot) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerStageStateSnapshot
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToStageRenderMetricsEvent(
  channel: string,
  callback: (payload: RuntimePlayerStageRenderMetricsSnapshot | null) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerStageRenderMetricsSnapshot | null
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToStageViewTransformEvent(
  channel: string,
  callback: (payload: RuntimePlayerStageViewTransform) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerStageViewTransform
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToRuntimeExportEvent<TPayload extends
  RuntimeExportLoadedPayload | RuntimeExportStatus>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToBrowserSourceStatusEvent(
  channel: string,
  callback: (payload: RuntimePlayerBrowserSourceStatus) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerBrowserSourceStatus
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToRuntimeVariantEvent(
  channel: string,
  callback: (payload: RuntimePlayerVariantControllerStatus) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerVariantControllerStatus
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToInputEvent<TPayload extends
  RuntimePlayerInputStatus | RuntimePlayerInputDiagnosticsSnapshot>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToInputProfileEvent<TPayload extends
  RuntimePlayerInputProfileStatus | RuntimePlayerInputProfileActionResult>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToModelMappingEvent<TPayload extends
  RuntimePlayerMappingStatus | RuntimePlayerMappingActionResult>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToDynamicsTuningEvent<TPayload extends
  RuntimePlayerDynamicsTuningStatus | RuntimePlayerDynamicsTuningActionResult>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToPhysiologyEvent<TPayload extends
  PhysiologyStatus | PhysiologyActionResult>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToChannelEvent<TPayload extends
  RuntimePlayerControlChannelStatus | RuntimePlayerControlChannelActionResult>(
  channel: string,
  callback: (payload: TPayload) => void
): () => void {
  const listener = (_event: IpcRendererEvent, payload: TPayload) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeToLiveParameterFrameEvent(
  channel: string,
  callback: (payload: RuntimePlayerLiveParameterFrame) => void
): () => void {
  const listener = (
    _event: IpcRendererEvent,
    payload: RuntimePlayerLiveParameterFrame
  ) => {
    callback(payload);
  };

  ipcRenderer.on(channel, listener);

  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}
