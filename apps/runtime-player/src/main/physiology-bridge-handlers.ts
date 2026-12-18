import { assertMotionExport } from "./motion-export-guard";
import { assertControlSender, sendControlEvent } from "./window-management/control-ipc";
import { ipcMain, type BrowserWindow } from "electron";

import { physiologyBridgeChannels } from "../preload/physiology-bridge-channels";
import type {
  PhysiologyActionResult,
  PhysiologyStatus
} from "../preload/physiology-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../preload/runtime-export-bridge-contract";
import {
  readPhysiologySectionResetRequest,
  readPhysiologyStagePresenceEnabledRequest,
  readPhysiologyToneUpdateRequest
} from "./physiology-bridge-request-validation";
import {
  PhysiologyProfileSaveController
} from "./physiology-profiles/physiology-profile-save-controller";
import type {
  PhysiologyProfileStore
} from "./physiology-profiles/physiology-profile-store";
import type {
  RuntimePlayerPhysiologyState
} from "./physiology-profiles/physiology-state";
import type { RuntimePlayerWindowSet } from "./window-management/runtime-player-windows";

export type RegisterPhysiologyBridgeHandlersInput = {
  readonly windows: RuntimePlayerWindowSet;
  readonly physiologyState: RuntimePlayerPhysiologyState;
  readonly profileStore?: PhysiologyProfileStore;
  readonly profileSaveDebounceMs?: number;
};

export type RuntimePlayerPhysiologyBridgeRegistration = {
  readonly publishStatus: () => void;
  readonly prepareRuntimeExportPayload: (
    payload: RuntimeExportLoadedPayload
  ) => Promise<() => PhysiologyStatus>;
  readonly setRuntimeExportPayload: (
    payload: RuntimeExportLoadedPayload
  ) => Promise<PhysiologyStatus>;
  readonly clearRuntimeExport: () => PhysiologyStatus;
  setProfileWritesBlocked?(blocked: boolean): void;
  readonly flushPendingProfileSave: () => Promise<void>;
};

/**
 * Physiology bridge (C3 Domain C). Registered on BOTH roles from main (outside the
 * input subsystem, like Dynamics Tune). The role difference is NOT branched here:
 * `getStatus` reports「生理サブシステムの有無」as DATA (`available`) sourced from the
 * physiology state's injected availability seam — the renderer shows the tracking
 * empty page when `available:false`, with no `if (role === ...)` anywhere. Only
 * quality-word config + status crosses to the renderer (sanitization boundary).
 */
export function registerPhysiologyBridgeHandlers(
  input: RegisterPhysiologyBridgeHandlersInput
): RuntimePlayerPhysiologyBridgeRegistration {
  let writesBlocked = false;
  function assertWrite(expected: unknown) {
    if (writesBlocked) throw new Error("モデル切替中は変更できません。");
    const status = input.physiologyState.getStatus();
    if (!status.available) throw new Error("自律動作を利用できません。");
    assertMotionExport(expected, status.runtimeExport);
    if (status.profileStatus.kind === "load-warning") {
      throw new Error("保存設定を読み込めなかったため変更できません。");
    }
  }

  let profileSaveController: PhysiologyProfileSaveController | null = null;

  const publishStatus = (): void => {
    sendStatusToControlWindow(
      input.windows.controlWindow,
      input.physiologyState.getStatus()
    );
  };

  if (input.profileStore !== undefined) {
    profileSaveController = new PhysiologyProfileSaveController({
      physiologyState: input.physiologyState,
      store: input.profileStore,
      ...(input.profileSaveDebounceMs === undefined
        ? {}
        : { debounceMs: input.profileSaveDebounceMs }),
      onStatusChanged: publishStatus
    });
  }

  async function prepareRuntimeExportPayload(
    payload: RuntimeExportLoadedPayload
  ): Promise<() => PhysiologyStatus> {
    const profile = await input.profileStore?.loadProfile(payload);
    return () => input.physiologyState.setRuntimeExportPayload(payload, profile);
  }

  async function setRuntimeExportPayload(
    payload: RuntimeExportLoadedPayload
  ): Promise<PhysiologyStatus> {
    const apply = await prepareRuntimeExportPayload(payload);
    return apply();
  }

  function clearRuntimeExport(): PhysiologyStatus {
    return input.physiologyState.clearRuntimeExport();
  }

  async function flushPendingProfileSave(): Promise<void> {
    const result = await profileSaveController?.flush();
    if (result?.result === "failed") throw new Error(result.message);
  }

  function publishActionResult(
    result: PhysiologyActionResult["result"],
    message: string
  ): PhysiologyActionResult {
    const status = input.physiologyState.getStatus();
    sendStatusToControlWindow(input.windows.controlWindow, status);

    return { result, message, status };
  }

  ipcMain.handle(physiologyBridgeChannels.getStatus, event => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    return input.physiologyState.getStatus();
  });
  ipcMain.handle(
    physiologyBridgeChannels.updateTone,
    (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readPhysiologyToneUpdateRequest(request);
        input.physiologyState.updateTone(command);
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Physiology updated.");
    }
  );
  ipcMain.handle(
    physiologyBridgeChannels.setStagePresenceEnabled,
    (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readPhysiologyStagePresenceEnabledRequest(request);
        input.physiologyState.setStagePresenceEnabled(command.enabled);
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Stage Presence updated.");
    }
  );
  ipcMain.handle(
    physiologyBridgeChannels.resetSection,
    (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readPhysiologySectionResetRequest(request);
        input.physiologyState.resetSection(command.section);
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Physiology section reset.");
    }
  );
  ipcMain.handle(physiologyBridgeChannels.retryProfileSave, async (event, expected: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    assertWrite(expected);
    const saveOutcome = await profileSaveController?.saveNow();

    if (saveOutcome === undefined || saveOutcome.result === "unavailable") {
      return publishActionResult(
        "unavailable",
        "Open a Runtime Export before saving physiology profile."
      );
    }

    if (saveOutcome.result === "failed") {
      return publishActionResult("save-failed", saveOutcome.message);
    }

    return publishActionResult("ok", saveOutcome.message);
  });

  return {
    publishStatus,
    prepareRuntimeExportPayload,
    setRuntimeExportPayload,
    clearRuntimeExport,
    setProfileWritesBlocked(blocked) { writesBlocked = blocked; },
    flushPendingProfileSave
  };
}

function sendStatusToControlWindow(
  window: BrowserWindow,
  payload: PhysiologyStatus
): void {
  sendControlEvent(window, physiologyBridgeChannels.statusChanged, payload, "settings");
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
