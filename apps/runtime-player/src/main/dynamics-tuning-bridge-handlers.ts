import { assertMotionExport } from "./motion-export-guard";
import { assertControlSender, sendControlEvent, isWindowSender } from "./window-management/control-ipc";
import { ipcMain, type BrowserWindow } from "electron";

import { dynamicsTuningBridgeChannels } from "../preload/dynamics-tuning-bridge-channels";
import type {
  RuntimePlayerDynamicsTuningActionResult,
  RuntimePlayerDynamicsTuningStatus,
  RuntimePlayerEffectiveDynamicsTuningProfile
} from "../preload/dynamics-tuning-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../preload/runtime-export-bridge-contract";
import {
  readDynamicsTuningGroupResetRequest,
  readDynamicsTuningGroupUpdateRequest
} from "./dynamics-tuning-bridge-request-validation";
import {
  DynamicsTuningProfileSaveController
} from "./dynamics-tuning-profiles/dynamics-tuning-profile-save-controller";
import type {
  DynamicsTuningProfileStore
} from "./dynamics-tuning-profiles/dynamics-tuning-profile-store";
import {
  RuntimePlayerDynamicsTuningState
} from "./dynamics-tuning-profiles/dynamics-tuning-state";
import type { RuntimePlayerWindowSet } from "./window-management/runtime-player-windows";

export type RegisterDynamicsTuningBridgeHandlersInput = {
  readonly windows: RuntimePlayerWindowSet;
  readonly tuningState: RuntimePlayerDynamicsTuningState;
  readonly profileStore?: DynamicsTuningProfileStore;
  readonly profileSaveDebounceMs?: number;
  readonly nowMs?: () => number;
  readonly publishEffectiveProfile?: (
    profile: RuntimePlayerEffectiveDynamicsTuningProfile | null
  ) => void;
};

export type RuntimePlayerDynamicsTuningBridgeRegistration = {
  readonly publishStatus: () => void;
  readonly publishEffectiveProfile: () => void;
  readonly prepareRuntimeExportPayload: (
    payload: RuntimeExportLoadedPayload
  ) => Promise<() => RuntimePlayerDynamicsTuningStatus>;
  readonly setRuntimeExportPayload: (
    payload: RuntimeExportLoadedPayload
  ) => Promise<RuntimePlayerDynamicsTuningStatus>;
  readonly clearRuntimeExport: () => RuntimePlayerDynamicsTuningStatus;
  setProfileWritesBlocked?(blocked: boolean): void;
  readonly flushPendingProfileSave: () => Promise<void>;
};

export function registerDynamicsTuningBridgeHandlers(
  input: RegisterDynamicsTuningBridgeHandlersInput
): RuntimePlayerDynamicsTuningBridgeRegistration {
  let writesBlocked = false;
  function assertWrite(expected: unknown) {
    if (writesBlocked) throw new Error("モデル切替中は変更できません。");
    const status = input.tuningState.getStatus();
    assertMotionExport(expected, status.runtimeExport);
    if (status.profileStatus.kind === "load-warning") {
      throw new Error("保存設定を読み込めなかったため変更できません。");
    }
  }

  let profileSaveController: DynamicsTuningProfileSaveController | null = null;

  const publishStatus = (): void => {
    sendStatusToControlWindow(
      input.windows.controlWindow,
      input.tuningState.getStatus()
    );
  };
  const publishEffectiveProfile = (): void => {
    const effectiveProfile = input.tuningState.getEffectiveProfile();
    sendEffectiveProfileToStageWindow(
      input.windows.stageWindow,
      effectiveProfile
    );
    input.publishEffectiveProfile?.(effectiveProfile);
  };

  if (input.profileStore !== undefined) {
    profileSaveController = new DynamicsTuningProfileSaveController({
      tuningState: input.tuningState,
      store: input.profileStore,
      ...(input.profileSaveDebounceMs === undefined
        ? {}
        : { debounceMs: input.profileSaveDebounceMs }),
      onStatusChanged: publishStatus
    });
  }

  async function prepareRuntimeExportPayload(
    payload: RuntimeExportLoadedPayload
  ): Promise<() => RuntimePlayerDynamicsTuningStatus> {
    const profile = await input.profileStore?.loadProfile(payload);
    return () => input.tuningState.setRuntimeExportPayload(payload, profile);
  }

  async function setRuntimeExportPayload(
    payload: RuntimeExportLoadedPayload
  ): Promise<RuntimePlayerDynamicsTuningStatus> {
    const apply = await prepareRuntimeExportPayload(payload);
    const status = apply();
    publishEffectiveProfile();

    return status;
  }

  function clearRuntimeExport(): RuntimePlayerDynamicsTuningStatus {
    const status = input.tuningState.clearRuntimeExport();
    publishEffectiveProfile();

    return status;
  }

  async function flushPendingProfileSave(): Promise<void> {
    const result = await profileSaveController?.flush();
    if (result?.result === "failed") throw new Error(result.message);
  }

  async function publishActionResult(
    result: RuntimePlayerDynamicsTuningActionResult["result"],
    message: string
  ): Promise<RuntimePlayerDynamicsTuningActionResult> {
    const status = input.tuningState.getStatus();
    sendStatusToControlWindow(input.windows.controlWindow, status);
    publishEffectiveProfile();

    return {
      result,
      message,
      status
    };
  }

  ipcMain.handle(dynamicsTuningBridgeChannels.getStatus, event => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    return input.tuningState.getStatus();
  });
  ipcMain.handle(dynamicsTuningBridgeChannels.getEffectiveProfile, event => {
    if (!isWindowSender(event, input.windows.stageWindow)) throw new Error("Stage window required.");
    return input.tuningState.getEffectiveProfile();
  });
  ipcMain.handle(
    dynamicsTuningBridgeChannels.updateGroup,
    async (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readDynamicsTuningGroupUpdateRequest(request);
        input.tuningState.updateGroup(command);
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Dynamics tuning updated.");
    }
  );
  ipcMain.handle(
    dynamicsTuningBridgeChannels.resetGroup,
    async (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readDynamicsTuningGroupResetRequest(request);
        input.tuningState.resetGroup(command);
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Dynamics tuning reset.");
    }
  );
  ipcMain.handle(dynamicsTuningBridgeChannels.retryProfileSave, async (event, expected: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    assertWrite(expected);
    const saveOutcome = await profileSaveController?.saveNow();

    if (saveOutcome === undefined || saveOutcome.result === "unavailable") {
      return publishActionResult(
        "unavailable",
        "Open a Runtime Export before saving dynamics tuning profile."
      );
    }

    if (saveOutcome.result === "failed") {
      return publishActionResult("save-failed", saveOutcome.message);
    }

    return publishActionResult("ok", saveOutcome.message);
  });

  return {
    publishStatus,
    publishEffectiveProfile,
    prepareRuntimeExportPayload,
    setRuntimeExportPayload,
    clearRuntimeExport,
    setProfileWritesBlocked(blocked) { writesBlocked = blocked; },
    flushPendingProfileSave
  };
}

function sendStatusToControlWindow(
  window: BrowserWindow,
  payload: RuntimePlayerDynamicsTuningStatus
): void {
  sendControlEvent(window, dynamicsTuningBridgeChannels.statusChanged, payload, "settings");
}

function sendEffectiveProfileToStageWindow(
  window: BrowserWindow,
  payload: RuntimePlayerEffectiveDynamicsTuningProfile | null
): void {
  sendToWindow(
    window,
    dynamicsTuningBridgeChannels.effectiveProfileChanged,
    payload
  );
}

function sendToWindow(
  window: BrowserWindow,
  channel: string,
  payload:
    | RuntimePlayerDynamicsTuningStatus
    | RuntimePlayerEffectiveDynamicsTuningProfile
    | null
): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }

  window.webContents.send(channel, payload);
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
