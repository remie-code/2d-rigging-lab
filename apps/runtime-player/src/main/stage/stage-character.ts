import type { CharacterSelectionStatus } from "../../preload/character-bridge-contract";
import type { RuntimeExportLoadOperation, RuntimeExportStatus } from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerStageViewTransform } from "../../preload/runtime-player-bridge-contract";
import { stageViewBridgeChannels } from "../../preload/stage-view-bridge-channels";
import type { CharacterRegistry } from "../characters/character-registry";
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
  readonly registry: Pick<CharacterRegistry, "register" | "read">;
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

export function createStageCharacter({ windows, registry, selection, windowState }: StageCharacterInput) {
  let disposed = false;
  let lastSave = Promise.resolve();
  let displayed: DisplayedModel | null = null;
  let applyingView = false;
  let retrySequence = 0;
  let unregistered: { loaded: RuntimeExportDirectoryLoadResult; edited: boolean } | null = null;
  let lastView = windowState.getStageViewTransform();
  let publishStatus = () => {};
  let unsubscribeStatus = () => {};

  const unsubscribeView = windowState.subscribe(() => {
    const view = windowState.getStageViewTransform();
    // Bounds and persistence notifications retain the same object. A reset
    // while the saved view is unavailable explicitly chooses the default.
    if (lastView === view) return;
    const changed = !sameView(lastView, view);
    lastView = view;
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
    if (unregistered) return {
      selectedModelId: null,
      warningMessage: "This model is displayed but could not be registered. Check the shared list and retry."
    };
    return selection.getStatus();
  }

  function remember(model: ResolvedStageModel, edited = false): Promise<void> {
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
    return {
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
    if (!stillCurrent() || recovered.modelId !== modelId || recovered.directoryPath !== directoryPath ||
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
    if (status === "loaded" || status === "loading") return null;
    const id = selection.getSelectedModelId();
    const { warningMessage, pendingDirectoryPath } = selection.getStatus();
    if (!id) {
      return warningMessage
        ? { directoryPath: pendingDirectoryPath ?? "", error: new Error(warningMessage) }
        : null;
    }
    try {
      return await registeredTarget(id);
    } catch (error) {
      return { directoryPath: "", error };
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
      async retry() {
        await session.restore("retry-restore");
        return getStatus();
      },
      selectModel: (id) => session.select(() => registeredTarget(id), "manual-open")
    });
    publishStatus = bridge.publishStatus;
    unsubscribeStatus = selection.subscribe(publishStatus);
  }

  function detach(): void {
    displayed = null;
    if (unregistered) {
      unregistered = null;
      publishStatus();
    }
  }

  return {
    manualTarget, restoreTarget, connect, detach,
    async flush() {
      await lastSave;
      await selection.flush();
    },
    dispose() {
      disposed = true;
      unsubscribeView();
      unsubscribeStatus();
      publishStatus = () => {};
      detach();
    }
  };
}
