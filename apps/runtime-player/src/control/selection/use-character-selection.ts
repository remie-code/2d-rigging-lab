import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { CharacterApi, CharacterList, CharacterSelectionStatus } from "../../preload/character-bridge-contract";

export type CharacterSelection = {
  readonly list: CharacterList | null;
  readonly status: CharacterSelectionStatus;
  readonly pending?: boolean;
  readonly failedSelection?: string;
  readonly removedSelection?: boolean;
  readonly retryFailed?: boolean;
  readonly select: (modelId: string) => Promise<void>;
  readonly retry: () => Promise<void>;
  readonly refresh: () => Promise<void>;
};

// One subscription per window. The registry has its own revision, while
// selection notifications belong only to this Stage and have no revision.
export function createCharacterSession(api: CharacterApi) {
  const store = createStore<CharacterSelection | null>(() => null);
  let lifetime = 0;
  let sequence = 0;
  let statusVersion = 0;
  let choiceVersion = 0;
  let live = false;
  let lastRevision = -1;

  function update(fields: Partial<CharacterSelection>) {
    store.setState({
      list: null, status: { selectedModelId: null, warningMessage: null },
      select, retry, refresh, ...store.getState(), ...fields
    }, true);
  }

  async function refresh() {
    if (!live) return;
    const request = ++sequence;
    const version = statusVersion;
    try {
      const { list, status } = await api.read();
      if (!live || request !== sequence) return;
      const stale = list !== null && (list.revision ?? 0) < lastRevision;
      if (list && !stale) lastRevision = list.revision ?? 0;
      const failed = store.getState()?.failedSelection;
      const removed = failed && list && !stale && !list.models.some(m => m.modelId === failed);
      update({
        ...(stale ? {} : { list }), ...(version === statusVersion ? { status } : {}),
        ...(removed && { failedSelection: "", removedSelection: true })
      });
    } catch {
      if (live && sequence === request) update({ list: null });
    }
  }

  async function perform(id?: string) {
    const current = store.getState();
    if (!live || !current || current.pending || current.status.loading) return;
    if (id) {
      const model = current.list?.models.find(m => m.modelId === id);
      if (!model || (model.kind === "3d" && current.status.supports3d === false)) return;
    }
    const start = lifetime;
    const version = statusVersion;
    const choice = choiceVersion;
    update({ pending: true, failedSelection: "", retryFailed: false, removedSelection: false });
    try {
      if (id) {
        const result = await api.select(id);
        if (lifetime !== start) return;
        if (result.result === "error" && choice === choiceVersion) update({ failedSelection: id });
      } else {
        const status = await api.retry();
        if (lifetime !== start) return;
        if (version === statusVersion) update({ status });
      }
    } catch {
      if (lifetime === start && choiceVersion === choice) {
        update(id ? { failedSelection: id } : { retryFailed: true });
      }
    } finally {
      if (lifetime === start) {
        update({ pending: false });
        if (choiceVersion === choice) await refresh();
      }
    }
  }
  const select = (id: string) => perform(id);
  const retry = () => perform();

  function subscribe() {
    live = true;
    const start = ++lifetime;
    const offStatus = api.onStatusChanged(status => {
      if (lifetime !== start) return;
      statusVersion++;
      const previous = store.getState()?.status;
      // Preview and input-delay messages must not clear a failed selection.
      const changed = !previous || previous.displayedModelId !== status.displayedModelId ||
        previous.requestedModelId !== status.requestedModelId || previous.loading !== status.loading ||
        previous.displayedKind !== status.displayedKind || previous.selectedModelId !== status.selectedModelId;
      if (changed) choiceVersion++;
      update({ status, ...(changed && { failedSelection: "", retryFailed: false, removedSelection: false }) });
      const id = status.displayedModelId;
      if (id && !store.getState()?.list?.models.some(m => m.modelId === id)) void refresh();
    });
    const offList = api.onListChanged?.(() => { if (lifetime === start) void refresh(); });
    void refresh();
    return () => {
      live = false;
      lifetime++;
      sequence++;
      offStatus();
      offList?.();
    };
  }
  return { store, subscribe };
}

export function useCharacterSelection(): CharacterSelection | null {
  const session = useMemo(() => createCharacterSession(window.runtimePlayer.characters), []);
  useEffect(() => session.subscribe(), [session]);
  return useStore(session.store);
}
