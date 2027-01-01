import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerDynamicsTuningBridgeRegistration } from "../dynamics-tuning-bridge-handlers";
import type { RuntimePlayerDynamicsTuningState } from "../dynamics-tuning-profiles/dynamics-tuning-state";
import type { RuntimePlayerPhysiologyBridgeRegistration } from "../physiology-bridge-handlers";
import type { RuntimePlayerInputSubsystem } from "../role-composition/input-subsystem";
import { registerRuntimeExportBridgeHandlers } from "../runtime-export-loader/runtime-export-bridge-handlers";
import type { RuntimePlayerVariantBridgeRegistration } from "../variant-controller/runtime-variant-bridge-handlers";
import { createStageCharacter, type StageCharacterInput } from "./stage-character";
import type { StageOutput } from "./stage-output";
import { createStageThreeD, StageConnectionError, StageRuntimeError, type StageRuntimeInput } from "./three-d/stage-three-d";
import { ThreeDRuntimeError } from "./three-d/three-d-runtime";

export function createStageModel(input: StageCharacterInput & StageRuntimeInput & {
  readonly inputSubsystem: Pick<RuntimePlayerInputSubsystem,
    "flushPendingProfileSave" | "setProfileWritesBlocked" | "clearRuntimeExport" | "setRuntimeExportPayload" |
    "clearLiveParameterFrame" | "publishMappingStatus" | "publishLatestParameterFrame" | "threeDInput"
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
  readonly setChannelModel: (payload: RuntimeExportLoadedPayload | null, reason?: "stop") => void;
  readonly setLoadedModelName: (name: string | null) => void;
}) {
  const {
    inputSubsystem, dynamicsTuningBridge, physiologyBridge, runtimeVariantBridge,
    stageOutput, setChannelModel, setLoadedModelName
  } = input;
  let disposed = false;
  let saving: Promise<void> | null = null;
  const { bind, bindBeforeOutput } = inputSubsystem.threeDInput;
  const threeD = createStageThreeD({
    ...input,
    bindBeforeOutput,
    ...(bind && { bind }),
    onName: setLoadedModelName,
    onInputDelay: delayed => character.setInputDelay(delayed),
    onPreview: visible => character.setPreviewVisible(visible)
  });
  const character = createStageCharacter(input, !!bind, threeD.sendView);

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

  async function prepareRelease() {
    const sources = [inputSubsystem, dynamicsTuningBridge, physiologyBridge];
    const resume = () => sources.forEach(source => source.setProfileWritesBlocked?.(false));
    try {
      sources.forEach(source => source.setProfileWritesBlocked?.(true));
      await flushProfiles();
      return resume;
    } catch (error) {
      resume();
      throw error;
    }
  }

  function resetHistory(): void {
    input.bodyFollowState.reset();
    input.vowelLipsyncState.reset();
  }

  function clearModel(label: string, reason?: "stop"): void {
    character.detach();
    if (!disposed) {
      if (reason) setChannelModel(null, reason);
      else setChannelModel(null);
    }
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
    acquireUse: character.acquireUse,
    prepareRelease,
    canReleaseUse: () => !threeD.isThreeD(),
    async onStop() {
      const resume = await prepareRelease();
      try {
        // Verify the slot without erasing its last successful selection.
        await character.flush(true);
        threeD.interrupt();
        await threeD.release();
        clearModel("No Runtime Export loaded", "stop");
        threeD.restoreTwoDPreview();
      } finally {
        resume();
      }
    },
    manualTarget: character.manualTarget,
    onUseDeclined: character.useDeclined,
    restoreTarget: character.restoreTarget,
    onRequest(target) {
      threeD.interrupt();
      character.begin(target);
    },
    onRestoreDeclined: character.restoreDeclined,
    onFailure(error, isThreeD) {
      if (error instanceof StageRuntimeError || error instanceof ThreeDRuntimeError) {
        return character.fail(error.message);
      }
      return character.fail(isThreeD
        ? "Could not load the 3D model. Check the registered files and retry."
        : "Could not load the Runtime Export. Check the registered files and retry.");
    },
    onThreeDLoaded: threeD.attach,
    async onThreeDReconnect(error, attachment, isCurrent, fail, signal) {
      if (inputSubsystem.threeDInput.source !== "autonomous" || !(error instanceof StageConnectionError)) return false;
      threeD.interrupt();
      await threeD.release();
      if (!isCurrent()) return false;
      character.setPreviewVisible(false);
      character.setInputDelay(false);
      // Keep the original registration and hash. Do not replay a selection
      // commit or overwrite a view edited since the initial attachment.
      const transform = input.windowState.getStageViewTransform();
      signal.addEventListener("abort", threeD.interrupt, { once: true });
      try {
        await threeD.attach({
          manifest: attachment.manifest,
          model: { ...attachment.model, transform },
          applyView() {
            const latest = input.windowState.getStageViewTransform();
            if (latest !== transform) threeD.sendView(latest);
          },
          remember: async () => {}
        }, isCurrent, fail);
        return isCurrent();
      } finally {
        signal.removeEventListener("abort", threeD.interrupt);
      }
    },
    onTwoDPresented: () => input.outputManager?.setRuntime({ kind: "2d" }),
    onRuntimeExportChanging: async () => {
      if (disposed) return;
      clearModel("Runtime Export changing");
      // Failed slot writes leave pending edits keyed by their original ID.
      await Promise.all([character.flush().catch(() => undefined), threeD.release()]);
    },
    onRuntimeExportCleared: async () => {
      clearModel("No Runtime Export loaded");
      await threeD.release().catch(() => {
        // A subsequent request must still finish releasing this owner before attach.
      });
    },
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
      threeD.restoreTwoDPreview();
    }
  });
  character.connect(session);

  let closing: Promise<void> | undefined;
  let finalSave: Promise<void> | undefined;
  async function flushPendingProfileSave() {
    try {
      await flushProfiles();
    } finally {
      await character.flush();
    }
  }
  function flushOnQuit() {
    return finalSave ??= flushPendingProfileSave();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    session.dispose();
    threeD.interrupt();
    character.dispose();
    setChannelModel(null, "stop");
  }

  return {
    getStatus: session.getStatus,
    focusThreeDPreview: threeD.focusThreeDPreview,
    isThreeD: threeD.isThreeD,
    shutdown() {
      dispose();
      return closing ??= Promise.all([
        session.drain().then(threeD.release),
        flushOnQuit().catch(() => undefined)
      ]).then(session.releaseUse);
    },
    flushPendingProfileSave: () => disposed ? flushOnQuit() : flushPendingProfileSave(),
    dispose
  };
}
