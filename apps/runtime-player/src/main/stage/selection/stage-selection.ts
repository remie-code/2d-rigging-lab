import { realpath } from "node:fs/promises";

import type { RuntimePlayerStageViewTransform } from "../../../preload/runtime-player-bridge-contract";
import type { CharacterRegistry, RegisteredModel } from "../../characters/character-registry";
import {
  loadRuntimeExportDirectory,
  type RuntimeExportDirectoryLoadResult
} from "../../runtime-export-loader/runtime-export-directory-loader";
import {
  createResetRuntimePlayerStageViewTransform,
  parseRuntimePlayerStageViewTransform
} from "../../window-state/window-state-document";
import {
  createStageFramingStore,
  type LegacyMigration, type RecentModel,
  type StageFramingDocument
} from "../framing/stage-framing-store";
import { readLegacyStageSelection, type LegacySlot } from "./legacy-stage-selection";

export type ResolvedStageModel = Pick<RegisteredModel, "kind" | "modelId" | "directoryPath" | "packageId"> & {
  readonly transform: RuntimePlayerStageViewTransform;
  readonly characterId?: string;
};

export type StageSelectionStatus = {
  readonly selectedModelId: string | null;
  readonly warningMessage: string | null;
  readonly pendingDirectoryPath: string | null;
  readonly protectLegacyWindowState: boolean;
};

// Called by Stage after loading and before attaching the payload. An export
// revision may change without changing either part of its registration key.
export async function assertStageModelMatches(
  expected: ResolvedStageModel,
  loaded: RuntimeExportDirectoryLoadResult
): Promise<void> {
  if (expected.kind === "3d" || loaded.payload.summary.packageId !== expected.packageId ||
      await realpath(loaded.directoryPath) !== expected.directoryPath) {
    throw new Error("The Runtime Export no longer matches the registered model.");
  }
}

export type StageSelection = ReturnType<typeof createStageSelection>;

type PendingMigration = Extract<LegacyMigration, { state: "pending" }>;

async function matchesPending(
  pending: PendingMigration,
  model: Pick<RegisteredModel, "kind" | "directoryPath" | "packageId">
): Promise<boolean> {
  // A 3D export can share both the directory and the package ID with a legacy 2D export.
  if (model.kind === "3d") return false;
  if (pending.packageId !== null) {
    return pending.packageId === model.packageId && pending.directoryPath === model.directoryPath;
  }
  // A missing legacy export has only a path. Resolve it again now that the
  // directory may have returned. Stage verifies the package before attach.
  return await realpath(pending.directoryPath).catch(() => null) === model.directoryPath;
}

export function createStageSelection(input: LegacySlot & {
  readonly registry: Pick<CharacterRegistry, "read" | "registerLegacy">;
  readonly debounceMs?: number;
}) {
  const store = createStageFramingStore(input.slotUserDataPath);
  const listeners = new Set<() => void>();
  let saved: StageFramingDocument | null = null;
  let migrationWarning: string | null = null;
  let saveWarning: string | null = null;
  let queue = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Live edits survive a failed write or a retry of an unreadable file.
  // Keep them keyed by the model that owned the view at edit time.
  const edits = new Map<string, RuntimePlayerStageViewTransform>();
  const pendingRecent = new Map<string, RecentModel>();
  function recent(base = saved) {
    const models = new Map(base?.recent?.map(entry => [JSON.stringify([entry.characterId, entry.kind]), entry]));
    for (const [key, entry] of pendingRecent) models.set(key, entry);
    return [...models.values()];
  }
  function track({ characterId, modelId, kind }: ResolvedStageModel | RegisteredModel) {
    if (characterId) pendingRecent.set(JSON.stringify([characterId, kind]), { characterId, modelId, kind });
  }
  let selected: ResolvedStageModel | null = null;
  // A validated package must never revert to a path-only match on I/O
  // failure. Keep its checkpoint until a slot write actually succeeds.
  let verifiedPending: PendingMigration | null = null;

  function getSelectedModelId(): string | null {
    return selected?.modelId ?? saved?.selectedModelId ?? null;
  }

  function getStatus(): StageSelectionStatus {
    const migration = verifiedPending ?? saved?.migration;
    return {
      selectedModelId: getSelectedModelId(),
      warningMessage: saveWarning ?? migrationWarning,
      pendingDirectoryPath: migration?.state === "pending" ? migration.directoryPath : null,
      protectLegacyWindowState: !saved || saved.migration.state === "unread"
    };
  }

  function publish(): void {
    for (const listener of listeners) listener();
  }

  function enqueue<T>(action: () => Promise<T>): Promise<T> {
    const result = queue.then(action);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async function save(base: StageFramingDocument): Promise<void> {
    const committed = selected;
    const snapshot = {
      ...base,
      recent: recent(base),
      migration: verifiedPending ?? base.migration,
      selectedModelId: committed?.modelId ?? base.selectedModelId,
      framing: new Map([...base.framing, ...edits])
    };
    // A successful manual attach can establish the identity before retry.
    // Persist it with the view so a later replacement cannot inherit it.
    const pending = snapshot.migration;
    if (committed && pending.state === "pending" && pending.packageId === null &&
        await matchesPending(pending, committed)) {
      const retired = (await input.registry.read()).retired?.some(r => r.kind === "2d" &&
        (r.directoryPath === pending.directoryPath || r.directoryPath === committed.directoryPath));
      snapshot.migration = retired ? { state: "complete" } :
        { ...pending, directoryPath: committed.directoryPath, packageId: committed.packageId };
    }
    if (snapshot.migration.state === "pending" && snapshot.migration.packageId !== null) {
      verifiedPending = snapshot.migration;
    }
    // Only materialize the first default once all previous views are known.
    // A user edit (including an explicit reset) is already in the map.
    if (snapshot.migration.state === "complete" && snapshot.selectedModelId !== null &&
        !snapshot.framing.has(snapshot.selectedModelId)) {
      snapshot.framing.set(snapshot.selectedModelId, committed?.transform ?? createResetRuntimePlayerStageViewTransform());
    }
    await store.save(snapshot);
    verifiedPending = null;
    saved = snapshot;
    // A new edit may have arrived while the old snapshot was being written.
    for (const [id, view] of edits) {
      if (snapshot.framing.get(id) === view) edits.delete(id);
    }
    for (const [key, entry] of pendingRecent) {
      if (snapshot.recent.includes(entry)) pendingRecent.delete(key);
    }
    if (selected === committed) selected = null;
    saveWarning = null;
  }

  async function saveEdits(checkpoint = false): Promise<void> {
    if (!checkpoint && !saveWarning && selected === null && edits.size === 0 && !pendingRecent.size && !verifiedPending) return;
    try {
      if (!saved) throw new Error("Stage selection could not be read.");
      await save(saved);
    } catch (error) {
      saveWarning = "Could not save the model selection or framing. Check the slot and retry.";
      throw error;
    } finally {
      publish();
    }
  }

  function flush(checkpoint = false): Promise<void> {
    clearTimeout(timer);
    return enqueue(() => saveEdits(checkpoint));
  }

  async function migrate(retry: boolean): Promise<void> {
    saved ??= await store.read();
    if (saved.selectedModelId || saved.recent?.length) {
      const registry = await input.registry.read();
      const selectedModel = registry.models.find(m => m.modelId === saved!.selectedModelId);
      const retired = new Set(registry.retired?.map(m => m.modelId));
      if (!selectedModel && saved.selectedModelId && !retired.has(saved.selectedModelId)) {
        throw new Error("Saved model unavailable.");
      }
      const valid = saved.recent?.filter(entry => {
        const found = registry.models.find(m => m.modelId === entry.modelId);
        if (!found && retired.has(entry.modelId)) return false;
        if (!found || found.characterId !== entry.characterId || found.kind !== entry.kind) {
          throw new Error("Saved character or kind changed.");
        }
        return true;
      });
      if (selectedModel && !saved.recent && !pendingRecent.has(JSON.stringify([selectedModel.characterId, selectedModel.kind]))) {
        track(selectedModel);
      }
      if ((!selectedModel && saved.selectedModelId && registry.retired?.some(r => r.modelId === saved!.selectedModelId))
          || valid?.length !== saved.recent?.length) {
        await save({ ...saved, selectedModelId: selectedModel?.modelId ?? null, recent: valid ?? [] });
      }
    }
    // Retry a failed checkpoint before looking at the directory again.
    if (verifiedPending) await save(saved);
    if (saved.migration.state === "unread") {
      const migration = await readLegacyStageSelection(input, retry);
      // Checkpoint the pair before the window controller can save a different
      // view. A missing export can then be retried even after a restart.
      await save({ ...saved, migration });
    }
    const pending = saved.migration;
    if (pending.state !== "pending") return;

    const canonical = await realpath(pending.directoryPath).catch(() => pending.directoryPath);
    const isRetired = (await input.registry.read()).retired?.some(r => r.kind === "2d" &&
      (r.directoryPath === canonical || r.directoryPath === pending.directoryPath) &&
      (pending.packageId === null || pending.packageId === r.packageId));
    if (isRetired) {
      await save({ ...saved, migration: { state: "complete" } });
      return;
    }
    const loaded = await loadRuntimeExportDirectory(pending.directoryPath);
    const { packageId, modelDisplayName } = loaded.payload.summary;
    const directoryPath = await realpath(loaded.directoryPath);
    if (pending.packageId === null) {
      // If registration succeeds but the slot commit fails, retry only the
      // same export, never whatever later occupies its directory.
      await save({ ...saved, migration: { ...pending, directoryPath, packageId } });
    } else if (pending.packageId !== packageId || pending.directoryPath !== directoryPath) {
      throw new Error("The pending Runtime Export has been replaced.");
    }
    const model = await input.registry.registerLegacy({
      kind: "2d", directoryPath, packageId, modelName: modelDisplayName
    }, pending.packageId);
    if (!model) {
      await save({ ...saved, migration: { state: "complete" } });
      return;
    }
    if (model.kind === "3d") throw new Error("Expected a registered 2D Runtime Export.");
    const framing = new Map(saved.framing);
    if (!framing.has(model.modelId)) framing.set(model.modelId, pending.transform);
    if (!saved.selectedModelId && !selected && !pendingRecent.has(JSON.stringify([model.characterId, model.kind]))) track(model);
    await save({
      ...saved,
      selectedModelId: saved.selectedModelId ?? model.modelId,
      framing,
      migration: { state: "complete" }
    });
  }

  function initialize(retry: boolean): Promise<StageSelectionStatus> {
    return enqueue(async () => {
      try {
        await migrate(retry);
        migrationWarning = null;
      } catch {
        migrationWarning = saved?.migration.state === "pending"
          ? "Could not import the previous Runtime Export. Check the folder and retry."
          : "Could not read or migrate the Stage settings. Check the slot and retry.";
      }
      await saveEdits().catch(() => undefined);
      publish();
      return getStatus();
    });
  }

  return {
    initialize: () => initialize(false),
    retry: () => initialize(true),
    getSelectedModelId,
    getRecent: () => recent(),
    forget(ids: ReadonlySet<string>) {
      return enqueue(async () => {
        if (!saved) throw new Error("Stage selection unavailable.");
        if (selected && ids.has(selected.modelId)) selected = null;
        for (const [key, entry] of pendingRecent) if (ids.has(entry.modelId)) pendingRecent.delete(key);
        const selectedModelId = saved.selectedModelId && ids.has(saved.selectedModelId) ? null : saved.selectedModelId;
        try {
          await save({ ...saved, selectedModelId, recent: recent().filter(entry => !ids.has(entry.modelId)) });
        } catch {
          // The shared registry already committed. Retry will reconcile the
          // old on-disk ID with its retirement record, even after a restart.
          migrationWarning = "登録は解除されましたが、ステージの選択は未保存です。保存先を確認して再試行してください。";
        } finally {
          publish();
        }
      });
    },
    getSavedModelId: () => saved?.selectedModelId ?? null,
    getStatus,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async resolve(modelId: string): Promise<ResolvedStageModel> {
      const registry = await input.registry.read();
      const model = registry.models.find(entry => entry.modelId === modelId);
      if (!model) throw new Error("The selected model is no longer registered.");
      const pending = verifiedPending ?? saved?.migration;
      const inherited = pending?.state === "pending" &&
        !registry.retired?.some(r => r.kind === "2d" && r.directoryPath === model.directoryPath &&
          (pending.packageId === null || pending.packageId === r.packageId)) && await matchesPending(pending, model)
        ? pending.transform : null;
      return {
        modelId, characterId: model.characterId,
        kind: model.kind ?? "2d",
        directoryPath: model.directoryPath,
        packageId: model.packageId,
        transform: edits.get(modelId) ?? saved?.framing.get(modelId) ??
          inherited ?? createResetRuntimePlayerStageViewTransform()
      };
    },
    // Invoke only for a successfully attached model. A save failure leaves
    // the live selection intact and visible for the next retry.
    commitSelection(model: ResolvedStageModel): Promise<void> {
      selected = model;
      track(model);
      publish();
      return flush();
    },
    updateTransform(modelId: string, transform: RuntimePlayerStageViewTransform): void {
      if (getSelectedModelId() !== modelId) return;
      const view = parseRuntimePlayerStageViewTransform(transform);
      if (!view) throw new Error("Invalid Stage view transform.");
      edits.set(modelId, view);
      clearTimeout(timer);
      timer = setTimeout(() => { void flush().catch(() => undefined); }, input.debounceMs ?? 500);
    },
    flush
  };
}
