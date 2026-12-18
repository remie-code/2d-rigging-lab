import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerDynamicsTuningBridgeRegistration } from "../dynamics-tuning-bridge-handlers";
import type { RuntimePlayerDynamicsTuningState } from "../dynamics-tuning-profiles/dynamics-tuning-state";
import type { RuntimePlayerPhysiologyBridgeRegistration } from "../physiology-bridge-handlers";
import type { RuntimePlayerInputSubsystem } from "../role-composition/input-subsystem";
import { registerRuntimeExportBridgeHandlers } from "../runtime-export-loader/runtime-export-bridge-handlers";
import type { RuntimePlayerVariantBridgeRegistration } from "../variant-controller/runtime-variant-bridge-handlers";
import { createStageCharacter, type StageCharacterInput } from "./stage-character";
import type { StageOutput } from "./stage-output";

export function createStageModel(input: StageCharacterInput & {
  readonly inputSubsystem: Pick<RuntimePlayerInputSubsystem,
    "flushPendingProfileSave" | "clearRuntimeExport" | "setRuntimeExportPayload" |
    "clearLiveParameterFrame" | "publishMappingStatus" | "publishLatestParameterFrame"
  >;
  readonly bodyFollowState: { reset(): void };
  readonly vowelLipsyncState: { reset(): void };
  readonly dynamicsTuningBridge: RuntimePlayerDynamicsTuningBridgeRegistration;
  readonly dynamicsTuningState: Pick<RuntimePlayerDynamicsTuningState, "getEffectiveProfile">;
  readonly physiologyBridge: RuntimePlayerPhysiologyBridgeRegistration;
  readonly runtimeVariantBridge: Pick<RuntimePlayerVariantBridgeRegistration,
    "setRuntimeExportPayload" | "clearRuntimeExport"
  >;
  readonly stageOutput: Pick<StageOutput, "publishRuntimeExportLoaded" | "clearRuntimeExport">;
  readonly setChannelModel: (payload: RuntimeExportLoadedPayload | null) => void;
  readonly setLoadedModelName: (name: string | null) => void;
}) {
  const {
    inputSubsystem, dynamicsTuningBridge, physiologyBridge, runtimeVariantBridge,
    stageOutput, setChannelModel, setLoadedModelName
  } = input;
  let disposed = false;
  let saving: Promise<void> | null = null;
  const character = createStageCharacter(input);

  // A quit during an exchange must await the same saves before releasing the slot.
  function flushProfiles(): Promise<void> {
    saving ??= saveProfiles().finally(() => { saving = null; });
    return saving;
  }

  async function saveProfiles(): Promise<void> {
    const errors: unknown[] = [];
    for (const source of [inputSubsystem, dynamicsTuningBridge, physiologyBridge]) {
      try {
        await source.flushPendingProfileSave();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw errors[0];
  }

  function resetHistory(): void {
    input.bodyFollowState.reset();
    input.vowelLipsyncState.reset();
  }

  function clearModel(label: string): void {
    character.detach();
    if (!disposed) setChannelModel(null);
    resetHistory();
    inputSubsystem.clearRuntimeExport();
    dynamicsTuningBridge.clearRuntimeExport();
    physiologyBridge.clearRuntimeExport();
    runtimeVariantBridge.clearRuntimeExport();
    inputSubsystem.clearLiveParameterFrame();
    stageOutput.clearRuntimeExport(label);
    inputSubsystem.publishMappingStatus();
    dynamicsTuningBridge.publishStatus();
    physiologyBridge.publishStatus();
    setLoadedModelName(null);
  }

  const session = registerRuntimeExportBridgeHandlers({
    windows: input.windows,
    manualTarget: character.manualTarget,
    restoreTarget: character.restoreTarget,
    onRuntimeExportChanging: async () => {
      await flushProfiles();
      if (disposed) return;
      clearModel("Runtime Export changing");
      // Failed slot writes leave pending edits keyed by their original ID.
      await character.flush().catch(() => undefined);
    },
    onRuntimeExportCleared: () => clearModel("No Runtime Export loaded"),
    onRuntimeExportLoaded: async (payload, isCurrent, applyView) => {
      // Read profiles without mutating IPC-visible state or starting the
      // autonomous timer. Superseded reads have nothing to roll back.
      const [applyDynamics, applyPhysiology] = await Promise.all([
        dynamicsTuningBridge.prepareRuntimeExportPayload(payload),
        physiologyBridge.prepareRuntimeExportPayload(payload)
      ]);
      if (!isCurrent()) return;

      resetHistory();
      try {
        await inputSubsystem.setRuntimeExportPayload(payload);
      } finally {
        // A delayed mapping load can still mutate the input subsystem.
        if (!isCurrent()) inputSubsystem.clearRuntimeExport();
      }
      if (!isCurrent()) return;

      // No further awaits between the last ownership check and publication.
      applyDynamics();
      applyPhysiology();
      const variants = runtimeVariantBridge.setRuntimeExportPayload(payload);
      setChannelModel(payload);
      applyView();
      inputSubsystem.clearLiveParameterFrame();
      stageOutput.publishRuntimeExportLoaded(
        payload,
        variants.activeVariantSelection,
        input.dynamicsTuningState.getEffectiveProfile()
      );
      dynamicsTuningBridge.publishEffectiveProfile();
      inputSubsystem.publishMappingStatus();
      dynamicsTuningBridge.publishStatus();
      physiologyBridge.publishStatus();
      void inputSubsystem.publishLatestParameterFrame();
      setLoadedModelName(payload.summary.modelDisplayName);
    }
  });
  character.connect(session);

  return {
    getStatus: session.getStatus,
    async flushPendingProfileSave() {
      try {
        await flushProfiles();
      } finally {
        await character.flush();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      session.dispose();
      character.dispose();
      setChannelModel(null);
    }
  };
}
