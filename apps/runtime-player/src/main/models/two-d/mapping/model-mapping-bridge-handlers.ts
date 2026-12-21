import { assertMotionExport } from "../../../motion-export-guard";
import { assertControlSender, sendControlEvent } from "../../../window-management/control-ipc";
import { ipcMain } from "electron";

import { modelMappingBridgeChannels } from "../../../../preload/model-mapping-bridge-channels";
import type {
  RuntimePlayerMappingActionResult,
  RuntimePlayerMappingStatus
} from "../../../../preload/model-mapping-bridge-contract";
import type { InputProfile } from "../../../controllers/tracking/input-profiles/input-profile-document";
import type { RuntimePlayerLiveParameterBridgeRegistration } from "../../../live-parameter-bridge-handlers";
import type { RuntimePlayerBodyFollowState } from "./body-follow-state";
import { RuntimePlayerVowelLipsyncState } from "../../../controllers/tracking/vowel-lipsync-estimator";
import { RuntimePlayerLiveMappingState } from "./live-mapping-state";
import { createRuntimeParameterFrame } from "./runtime-parameter-frame";
import { createAutoMappingSlots } from "./runtime-export-auto-mapping";
import {
  readMappingSlotUpdateRequest,
  readMappingVowelLipsyncUpdateRequest
} from "./model-mapping-bridge-request-validation";
import { ModelMappingProfileSaveController } from "./profiles/model-mapping-profile-save-controller";
import type { ModelMappingProfileStore } from "./profiles/model-mapping-profile-store";
import {
  captureTrackingObservation,
  type TrackingObservationSource
} from "../../../controllers/tracking/tracking-drive";
import type { RuntimePlayerWindowSet } from "../../../window-management/runtime-player-windows";
import type { RuntimeExportLoadedPayload } from "../../../../preload/runtime-export-bridge-contract";

export type RegisterModelMappingBridgeHandlersInput = {
  readonly windows: RuntimePlayerWindowSet;
  readonly inputState: TrackingObservationSource;
  readonly mappingState: RuntimePlayerLiveMappingState;
  readonly bodyFollowState?: RuntimePlayerBodyFollowState;
  readonly vowelLipsyncState?: RuntimePlayerVowelLipsyncState;
  readonly profileStore?: ModelMappingProfileStore;
  readonly profileSaveDebounceMs?: number;
  readonly liveParameters: RuntimePlayerLiveParameterBridgeRegistration;
  readonly getActiveInputProfile: () => Promise<InputProfile | null>;
  readonly getMotionMirror?: () => boolean;
  readonly nowMs?: () => number;
};

export type RuntimePlayerModelMappingBridgeRegistration = {
  readonly publishStatus: () => void;
  readonly setRuntimeExportPayload: (
    payload: RuntimeExportLoadedPayload
  ) => Promise<RuntimePlayerMappingStatus>;
  readonly clearRuntimeExport: () => RuntimePlayerMappingStatus;
  setProfileWritesBlocked?(blocked: boolean): void;
  readonly flushPendingProfileSave: () => Promise<void>;
  readonly publishLatestParameterFrame: (mirrorChange?: boolean) => Promise<void>;
  readonly clearLiveParameterFrame: () => void;
};

export function registerModelMappingBridgeHandlers(
  input: RegisterModelMappingBridgeHandlersInput
): RuntimePlayerModelMappingBridgeRegistration {
  const nowMs = input.nowMs ?? Date.now;
  const vowelLipsyncState = input.vowelLipsyncState ?? new RuntimePlayerVowelLipsyncState();
  let liveFrameSequence = 0;
  let frameRequest = 0;
  let modelRequest = 0;
  let automaticallyCleared = false;
  let previous: { isCurrent: () => boolean; values: ReturnType<typeof createRuntimeParameterFrame>["parameterValues"] } | undefined;
  let writesBlocked = false;
  function assertWrite(expected: unknown) {
    if (writesBlocked) throw new Error("モデル切替中は変更できません。");
    const status = input.mappingState.getStatus();
    assertMotionExport(expected, status.runtimeExport);
    if (status.profileStatus.kind === "load-warning") {
      throw new Error("保存設定を読み込めなかったため変更できません。");
    }
  }

  let profileSaveController: ModelMappingProfileSaveController | null = null;

  const publishStatus = (): void => {
    sendControlEvent(
      input.windows.controlWindow,
      modelMappingBridgeChannels.statusChanged,
      input.mappingState.getStatus(), "settings"
    );
  };
  if (input.profileStore !== undefined) {
    profileSaveController = new ModelMappingProfileSaveController({
      mappingState: input.mappingState,
      store: input.profileStore,
      ...(input.profileSaveDebounceMs === undefined
        ? {}
        : { debounceMs: input.profileSaveDebounceMs }),
      onStatusChanged: publishStatus
    });
  }

  async function setRuntimeExportPayload(
    payload: RuntimeExportLoadedPayload
  ): Promise<RuntimePlayerMappingStatus> {
    const request = ++modelRequest;
    ++frameRequest;
    const profileLoadResult = input.profileStore === undefined
      ? undefined
      : await input.profileStore.loadProfile(payload);

    if (request !== modelRequest) return input.mappingState.getStatus();
    previous = undefined;
    vowelLipsyncState.reset();
    ++frameRequest;
    automaticallyCleared = false;
    return input.mappingState.setRuntimeExportPayload(
      payload,
      profileLoadResult
    );
  }

  function clearRuntimeExport(): RuntimePlayerMappingStatus {
    previous = undefined;
    vowelLipsyncState.reset();
    ++modelRequest;
    ++frameRequest;
    automaticallyCleared = false;
    return input.mappingState.clearRuntimeExport();
  }

  async function flushPendingProfileSave(): Promise<void> {
    const result = await profileSaveController?.flush();
    if (result?.result === "failed") throw new Error(result.message);
  }

  // Clearing redraws the Stage synchronously. While input is unavailable,
  // send that transition once but keep checking every new observation.
  function clearMissingFrame(): void {
    previous = undefined;
    if (automaticallyCleared) return;
    vowelLipsyncState.reset();
    input.liveParameters.clear();
    automaticallyCleared = true;
  }

  async function publishLatestParameterFrame(mirrorChange = false): Promise<void> {
    const request = ++frameRequest;
    const runtimeExportPayload = input.mappingState.getRuntimeExportPayload();
    const observation = captureTrackingObservation(input.inputState);

    if (runtimeExportPayload === null || observation === null) {
      clearMissingFrame();
      return;
    }

    const inputProfile = await input.getActiveInputProfile();
    // A later request may finish first, even for the very same frame and model.
    // Discard before clearing the output or advancing either smoothing history.
    if (
      request !== frameRequest ||
      !observation.isCurrent() ||
      input.mappingState.getRuntimeExportPayload() !== runtimeExportPayload
    ) {
      return;
    }
    if (inputProfile === null) {
      clearMissingFrame();
      return;
    }

    const frame = createRuntimeParameterFrame({
      runtimeExportPayload,
      ...observation.withProfile(inputProfile),
      motionMirror: input.getMotionMirror?.() ?? true,
      ...(mirrorChange && previous?.isCurrent() ? { reuseUnchangedValues: previous.values } : {}),
      slots: input.mappingState.getSlots(),
      sequence: ++liveFrameSequence,
      producedAtMs: nowMs(),
      vowelLipsyncEnabled: input.mappingState.isVowelLipsyncEnabled(),
      ...(input.bodyFollowState === undefined
        ? {}
        : { bodyFollowState: input.bodyFollowState }),
      vowelLipsyncState
    });

    automaticallyCleared = false;
    input.liveParameters.publishFrame(frame);
    previous = { isCurrent: observation.isCurrent, values: frame.parameterValues };
  }

  function clearLiveParameterFrame(): void {
    previous = undefined;
    vowelLipsyncState.reset();
    ++frameRequest;
    automaticallyCleared = false;
    input.liveParameters.clear();
  }

  async function publishActionResult(
    result: RuntimePlayerMappingActionResult["result"],
    message: string
  ): Promise<RuntimePlayerMappingActionResult> {
    const status = input.mappingState.getStatus();
    sendControlEvent(
      input.windows.controlWindow,
      modelMappingBridgeChannels.statusChanged,
      status, "settings"
    );
    await publishLatestParameterFrame();

    return {
      result,
      message,
      status
    };
  }

  ipcMain.handle(modelMappingBridgeChannels.getStatus, event => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    return input.mappingState.getStatus();
  });
  ipcMain.handle(modelMappingBridgeChannels.regenerateAutoMapping, async (event, expected: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    assertWrite(expected);
    const status = input.mappingState.regenerateAutoMapping();

    if (status === null) {
      return publishActionResult(
        "unavailable",
        "Open a Runtime Export before auto mapping."
      );
    }

    input.bodyFollowState?.reset();
    profileSaveController?.scheduleSave();

    return publishActionResult("ok", "Auto Mapping regenerated.");
  });
  ipcMain.handle(modelMappingBridgeChannels.resetToAutoMap, async (event, expected: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    assertWrite(expected);
    const status = input.mappingState.regenerateAutoMapping();

    if (status === null) {
      return publishActionResult(
        "unavailable",
        "Open a Runtime Export before resetting mapping."
      );
    }

    input.bodyFollowState?.reset();
    input.mappingState.markMappingProfileUnsaved();
    const saveOutcome = await profileSaveController?.saveNow();

    if (saveOutcome?.result === "failed") {
      return publishActionResult(
        "save-failed",
        "Auto Map restored, but profile save failed."
      );
    }

    return publishActionResult("ok", "Reset to Auto Map saved.");
  });
  ipcMain.handle(modelMappingBridgeChannels.retryProfileSave, async (event, expected: unknown) => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    assertWrite(expected);
    const saveOutcome = await profileSaveController?.saveNow();

    if (saveOutcome === undefined || saveOutcome.result === "unavailable") {
      return publishActionResult(
        "unavailable",
        "Open a Runtime Export before saving mapping profile."
      );
    }

    if (saveOutcome.result === "failed") {
      return publishActionResult("save-failed", saveOutcome.message);
    }

    return publishActionResult("ok", saveOutcome.message);
  });
  ipcMain.handle(
    modelMappingBridgeChannels.updateSlot,
    async (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readMappingSlotUpdateRequest(request);
        if (request && typeof request === "object" && "reset" in request && request.reset === true) {
          const payload = input.mappingState.getRuntimeExportPayload();
          const initial = payload && createAutoMappingSlots(payload).find(slot => slot.slotId === command.slotId);
          if (!initial) return publishActionResult("unavailable", "割り当てが見つかりません。");
          input.mappingState.updateSlot(initial);
        } else {
          input.mappingState.updateSlot(command);
        }
        input.bodyFollowState?.reset();
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Mapping slot updated.");
    }
  );
  ipcMain.handle(
    modelMappingBridgeChannels.setVowelLipsyncEnabled,
    async (event, request: unknown, expected: unknown) => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      assertWrite(expected);
      try {
        const command = readMappingVowelLipsyncUpdateRequest(request);

        if (!input.mappingState.isVowelLipsyncSupported()) {
          return publishActionResult(
            "unavailable",
            "This model has no vowel lipsync targets."
          );
        }

        input.mappingState.setVowelLipsyncEnabled(command.enabled);
        vowelLipsyncState.reset();
        profileSaveController?.scheduleSave();
      } catch (error) {
        return publishActionResult("validation-error", toErrorMessage(error));
      }

      return publishActionResult("ok", "Vowel lipsync updated.");
    }
  );

  return {
    publishStatus,
    setRuntimeExportPayload,
    clearRuntimeExport,
    setProfileWritesBlocked(blocked) { writesBlocked = blocked; },
    flushPendingProfileSave,
    publishLatestParameterFrame,
    clearLiveParameterFrame
  };
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
