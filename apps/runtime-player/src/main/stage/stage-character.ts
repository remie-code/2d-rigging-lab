import type { CharacterSelectionStatus } from "../../preload/character-bridge-contract";
import type { RuntimeExportLoadOperation, RuntimeExportStatus } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerStageViewTransform } from "../../preload/runtime-player-bridge-contract";
import { stageViewBridgeChannels } from "../../preload/stage-view-bridge-channels";
import { RegistryConflict, type CharacterRegistry } from "../characters/character-registry";
import { resolveStage3dModel } from "../models/three-d/stage3d-manifest";
import type { registerRuntimeExportBridgeHandlers } from "../runtime-export-loader/runtime-export-bridge-handlers";
import type { RuntimeExportDirectoryLoadResult } from "../runtime-export-loader/runtime-export-directory-loader";
import type { RuntimeExportAttachment, RuntimeExportTarget } from "../runtime-export-loader/runtime-export-load-workflow";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import type { RuntimePlayerWindowStateController } from "../window-state/window-state-controller";
import { createResetRuntimePlayerStageViewTransform } from "../window-state/window-state-document";
import { registerCharacterBridgeHandlers } from "./selection/character-bridge-handlers";
import { assertStageModelMatches, type ResolvedStageModel, type StageSelection } from "./selection/stage-selection";

export type StageCharacterInput = {
  readonly windows: RuntimePlayerWindowSet;
  readonly registry: Pick<CharacterRegistry, "register" | "read" | "acquireUse" | "edit" | "subscribe">;
  readonly selection: StageSelection;
  readonly windowState: Pick<RuntimePlayerWindowStateController,
    "getStageViewTransform" | "updateStageViewTransform" | "subscribe"
  >;
};

type DisplayedModel = {
  readonly model: ResolvedStageModel;
  provisional: boolean;
  edited: boolean;
};

function sameView(a: RuntimePlayerStageViewTransform, b: RuntimePlayerStageViewTransform): boolean {
  return a.zoomScale === b.zoomScale && a.pan.x === b.pan.x && a.pan.y === b.pan.y;
}

export function createStageCharacter(
  { windows, registry, selection, windowState }: StageCharacterInput,
  supports3d: boolean,
  sendView: (view: RuntimePlayerStageViewTransform) => void
) {
  let disposed = false;
  let lastSave = Promise.resolve();
  let displayed: DisplayedModel | null = null;
  let applyingView = false;
  let retrySequence = 0;
  let requestedModelId: string | null = null;
  // Keep an unregistered picker target private to this Stage. A failed open
  // must never make Retry display the previously saved character instead.
  let manualDirectory: string | null = null;
  let retryUse = false;
  let errorMessage: string | null = null;
  let inputWarning: string | null = null;
  let loading = false;
  let previewVisible = false;
  let unregistered: { loaded: RuntimeExportDirectoryLoadResult; edited: boolean } | null = null;
  let lastView = windowState.getStageViewTransform();
  let publishStatus = () => {};
  let unsubscribeRegistry = () => {};
  let unsubscribeStatus = () => {};

  const unsubscribeView = windowState.subscribe(() => {
    const view = windowState.getStageViewTransform();
    // Bounds and persistence notifications retain the same object. A reset
    // while the saved view is unavailable explicitly chooses the default.
    if (lastView === view) return;
    const changed = !sameView(lastView, view);
    lastView = view;
    if (displayed?.model.kind === "3d" && changed) sendView(view);
    if (applyingView) return;
    if (displayed && (changed || displayed.provisional)) {
      displayed.edited = true;
      selection.updateTransform(displayed.model.modelId, view);
    }
    if (unregistered) unregistered.edited = true;
  });

  function applyView(view: RuntimePlayerStageViewTransform): void {
    applyingView = true;
    try {
      const transform = windowState.updateStageViewTransform(view);
      const stage = windows.stageWindow;
      if (!stage.isDestroyed() && !stage.webContents.isDestroyed()) {
        stage.webContents.send(stageViewBridgeChannels.applyViewTransformRequested, transform);
      }
    } finally {
      applyingView = false;
    }
  }

  function getStatus(): CharacterSelectionStatus {
    const base = unregistered ? {
      selectedModelId: null,
      warningMessage: "This model is displayed but could not be registered. Check the shared list and retry."
    } : selection.getStatus();
    return {
      recent: selection.getRecent(),
      selectedModelId: base.selectedModelId,
      warningMessage: base.warningMessage,
      requestedModelId,
      displayedModelId: displayed?.model.modelId ?? null,
      displayedKind: displayed?.model.kind ?? (unregistered ? "2d" : null),
      savedModelId: selection.getSavedModelId(),
      supports3d, loading, errorMessage, previewVisible,
      ...(displayed?.model.kind === "3d" && { inputWarning })
    };
  }

  function remember(model: ResolvedStageModel, edited = false): Promise<void> {
    loading = false;
    manualDirectory = null;
    requestedModelId = model.modelId;
    displayed = { model, edited, provisional: selection.getStatus().protectLegacyWindowState };
    // The selection owns the warning and keeps edits in memory for retry.
    lastSave = selection.commitSelection(model).catch(() => undefined);
    return lastSave;
  }

  function attachment(model: ResolvedStageModel): RuntimeExportAttachment {
    return {
      applyView: () => applyView(model.transform),
      remember: () => remember(model)
    };
  }

  async function registeredTarget(modelId: string): Promise<RuntimeExportTarget> {
    const expected = await selection.resolve(modelId);
    if (expected.kind === "3d") {
      const { directoryPath } = expected;
      if (!supports3d) return {
        modelId, directoryPath, declined: "3D models require a Stage with tracking input."
      };
      return {
        modelId, directoryPath,
        async prepareThreeD() {
          const manifest = await resolveStage3dModel(expected);
          const latest = await selection.resolve(modelId);
          if (latest.kind !== "3d" || latest.directoryPath !== directoryPath ||
              latest.packageId !== expected.packageId) throw new Error("3D registration changed.");
          return { manifest, model: latest, ...attachment(latest) };
        }
      };
    }
    return {
      modelId,
      directoryPath: expected.directoryPath,
      async prepare(loaded) {
        await assertStageModelMatches(expected, loaded);
        // The old model could still be edited during the initial lookup or
        // profile flush, including on a reload of the same ID.
        const latest = await selection.resolve(modelId);
        await assertStageModelMatches(latest, loaded);
        return attachment(latest);
      }
    };
  }

  async function registerLoaded(
    loaded: RuntimeExportDirectoryLoadResult,
    isCurrent: () => boolean
  ): Promise<ResolvedStageModel | null> {
    const { packageId, modelDisplayName } = loaded.payload.summary;
    try {
      const { modelId } = await registry.register({
        directoryPath: loaded.directoryPath, packageId, modelName: modelDisplayName
      });
      return isCurrent() ? await selection.resolve(modelId) : null;
    } catch {
      return null;
    }
  }

  function manualTarget(directoryPath: string): RuntimeExportTarget {
    return {
      directoryPath,
      async prepare(loaded, isCurrent) {
        const model = await registerLoaded(loaded, isCurrent);
        if (model) {
          await assertStageModelMatches(model, loaded);
          return attachment(model);
        }
        return {
          applyView: () => applyView(createResetRuntimePlayerStageViewTransform()),
          async remember() {
            loading = false;
            unregistered = { loaded, edited: false };
            publishStatus();
          }
        };
      }
    };
  }

  async function retryRegistration(): Promise<void> {
    const pending = unregistered;
    if (!pending) return;
    const model = await registerLoaded(pending.loaded, () => pending === unregistered);
    if (!model) return;
    await assertStageModelMatches(model, pending.loaded);
    if (pending !== unregistered) return;
    unregistered = null;
    if (!pending.edited) applyView(model.transform);
    const committed = remember(pending.edited ? { ...model, transform: lastView } : model, pending.edited);
    if (pending.edited) selection.updateTransform(model.modelId, lastView);
    await committed;
  }

  async function retrySettings(): Promise<void> {
    const request = ++retrySequence;
    const pending = unregistered;
    const current = displayed;
    await selection.retry();
    if (request !== retrySequence || disposed) return;
    if (pending && pending === unregistered) return retryRegistration();
    if (!current) return;

    // An exchange can even select the same ID again. Never apply a delayed
    // lookup to a later attachment or replace a user's more recent edit.
    const { modelId, directoryPath, packageId } = current.model;
    const stillCurrent = () => request === retrySequence && displayed === current &&
      !current.edited && selection.getSelectedModelId() === modelId;
    if (!stillCurrent()) return;
    const recovered = await selection.resolve(modelId);
    if (!stillCurrent() || recovered.kind !== current.model.kind ||
        recovered.modelId !== modelId || recovered.directoryPath !== directoryPath ||
        recovered.packageId !== packageId) return;
    current.provisional = selection.getStatus().protectLegacyWindowState;
    if (!sameView(lastView, recovered.transform)) applyView(recovered.transform);
  }

  async function restoreTarget(
    operation: RuntimeExportLoadOperation,
    getSessionStatus: () => RuntimeExportStatus
  ): Promise<RuntimeExportTarget | null> {
    if (operation === "retry-restore") await retrySettings();
    if (disposed) return null;
    const { status } = getSessionStatus();
    if (loading || status === "loading") return null;
    if ((displayed || status === "loaded") && !(retryUse && operation === "retry-restore")) return null;
    if (manualDirectory !== null) return manualTarget(manualDirectory);
    const id = requestedModelId ?? selection.getSelectedModelId();
    const { warningMessage, pendingDirectoryPath } = selection.getStatus();
    if (!id) {
      return warningMessage
        ? { directoryPath: pendingDirectoryPath ?? "", error: new Error(warningMessage) }
        : null;
    }
    try {
      return await registeredTarget(id);
    } catch (error) {
      return { modelId: id, directoryPath: "", error };
    }
  }

  function connect(session: ReturnType<typeof registerRuntimeExportBridgeHandlers>): void {
    const bridge = registerCharacterBridgeHandlers({
      controlWindow: windows.controlWindow,
      registry: {
        read: registry.read,
        register: async (request) => {
          // A picker opened by the Control window may outlive this Stage.
          if (disposed) throw new Error("Stage closed.");
          return registry.register(request);
        }
      },
      getStatus,
      async edit(request, stopModelId) {
        if (disposed) throw new Error("Stage closed.");
        const current = displayed;
        const use = session.getUse();
        const removal = request.action === "removeModel" || request.action === "removeCharacter";
        const stopping = removal && current && use && current.model.modelId === stopModelId
          ? {
            use, modelId: current.model.modelId,
            async stop() {
              if (loading || current !== displayed || disposed) throw new RegistryConflict("表示中のモデルが変わりました。");
              await session.stop(use);
              retryUse = false;
              requestedModelId = null;
              errorMessage = null;
              publishStatus();
            }
          } : undefined;
        const id = await registry.edit(request, stopping);
        if (removal) {
          const { retired = [], models } = await registry.read();
          const removed = new Set(retired.map(r => r.modelId).filter(id => !models.some(m => m.modelId === id)));
          if (requestedModelId && removed.has(requestedModelId)) {
            requestedModelId = null;
            errorMessage = null;
          }
          if (removed.has(selection.getSelectedModelId() ?? "") ||
              selection.getRecent().some(m => removed.has(m.modelId))) await selection.forget(removed);
          publishStatus();
        }
        return id;
      },
      async retry() {
        await session.restore("retry-restore");
        return getStatus();
      },
      selectModel: (id) => session.select(() => registeredTarget(id), "manual-open")
    });
    publishStatus = bridge.publishStatus;
    unsubscribeRegistry = registry.subscribe(bridge.publishList);
    unsubscribeStatus = selection.subscribe(publishStatus);
  }

  function detach(): void {
    displayed = null;
    unregistered = null;
    previewVisible = false;
    inputWarning = null;
    publishStatus();
  }

  return {
    manualTarget, restoreTarget, connect, detach,
    async acquireUse(target: RuntimeExportTarget) {
      const kind = "prepareThreeD" in target ? "3d" : "2d";
      const use = await registry.acquireUse(kind, target.directoryPath);
      try {
        if (target.modelId) {
          const current = await selection.resolve(target.modelId);
          if (current.kind !== kind || current.directoryPath !== target.directoryPath) {
            throw new Error("Registration changed.");
          }
        }
        return use;
      } catch (error) {
        use.release();
        throw error;
      }
    },
    begin(target: RuntimeExportTarget) {
      retryUse = false;
      ++retrySequence;
      requestedModelId = target.modelId ?? null;
      manualDirectory = !target.modelId && "prepare" in target ? target.directoryPath : null;
      loading = true;
      errorMessage = null;
      publishStatus();
    },
    useDeclined(target: RuntimeExportTarget, message: string) {
      retryUse = true;
      requestedModelId = target.modelId ?? null;
      manualDirectory = target.modelId ? null : target.directoryPath;
      errorMessage = message;
      publishStatus();
    },
    restoreDeclined(modelId: string, message: string) {
      requestedModelId = modelId;
      errorMessage = message;
      publishStatus();
    },
    fail(message: string) {
      loading = false;
      errorMessage = message;
      publishStatus();
      return message;
    },
    setPreviewVisible(visible: boolean) {
      previewVisible = visible;
      publishStatus();
    },
    setInputDelay(delayed: boolean) {
      inputWarning = delayed
        ? "3D tracking input is delayed. If it does not resume, select this model again."
        : null;
      publishStatus();
    },
    async flush(checkpoint = false) {
      await lastSave;
      await selection.flush(checkpoint);
    },
    dispose() {
      disposed = true;
      unsubscribeView();
      unsubscribeStatus();
      unsubscribeRegistry();
      publishStatus = () => {};
      detach();
    }
  };
}
