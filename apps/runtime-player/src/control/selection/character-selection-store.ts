import { createStore } from "zustand/vanilla";

import type {
  CharacterApi, CharacterList, CharacterSelectionStatus, ModelKind
} from "../../preload/character-bridge-contract";

type Action = "register" | "select" | "retry";
type Feedback = { action: Action; message: string; error: boolean };

export type SelectionState = {
  list: CharacterList | null;
  status: CharacterSelectionStatus | null;
  // null follows the Stage. An empty ID opens the corresponding registration field.
  characterId: string | null;
  modelId: string | null;
  characterName: string;
  modelName: string;
  kind: ModelKind;
  refreshing: boolean;
  readFailed: boolean;
  pending: Action | null;
  feedback: Feedback | null;
};

export function selectionChoices(state: SelectionState) {
  const { list, status } = state;
  const selectedId = status?.displayedModelId ?? status?.requestedModelId ?? status?.selectedModelId;
  const selected = list?.models.find(model => model.modelId === selectedId);
  const owner = list?.characters.find(character => character.characterId === selected?.characterId);
  const characterId = state.characterId ?? selected?.characterId ?? list?.characters[0]?.characterId ?? "";
  const models = list?.models.filter(model => model.characterId === characterId) ?? [];
  const modelId = state.modelId ?? (characterId === selected?.characterId ? selected.modelId : models[0]?.modelId ?? "");
  const registration = {
    ...(characterId ? { characterId } : { characterName: state.characterName.trim() }),
    modelName: state.modelName.trim(),
    ...(state.kind === "3d" ? { kind: state.kind } : {})
  };
  const unsupported = status?.supports3d === false &&
    models.some(model => model.modelId === modelId && model.kind === "3d");
  return { selected, owner, characterId, models, modelId, registration, unsupported };
}

export function createCharacterSelectionStore(api: CharacterApi) {
  const store = createStore<SelectionState>(() => ({
    list: null, status: null, characterId: null, modelId: null,
    characterName: "", modelName: "", kind: "2d", refreshing: false, readFailed: false,
    pending: null, feedback: null
  }));
  const { getState, setState } = store;
  let readVersion = 0;
  let statusVersion = 0;

  async function refresh() {
    const version = ++readVersion;
    const statusAtStart = statusVersion;
    setState({ refreshing: true });
    try {
      const { list, status } = await api.read();
      if (version !== readVersion) return;
      setState({
        ...(statusAtStart === statusVersion ? { status } : {}),
        ...(list ? { list } : {}),
        refreshing: false, readFailed: !list
      });
    } catch {
      if (version === readVersion) setState({ refreshing: false, readFailed: true });
    }
  }

  function subscribeStatus() {
    return api.onStatusChanged(status => {
      const previous = getState();
      statusVersion++;
      setState({ status });
      // Open can finish registering an export after its load status was broadcast.
      if (previous.status?.selectedModelId !== status.selectedModelId && status.selectedModelId &&
          !previous.list?.models.some(model => model.modelId === status.selectedModelId)) {
        void refresh();
      }
    });
  }

  async function run(action: Action) {
    const state = getState();
    if (state.pending || state.refreshing || state.status?.loading) return;
    const { modelId, registration, unsupported } = selectionChoices(state);
    if (action === "select" && unsupported) return;
    setState({ pending: action, feedback: null });
    function report(message: string, error = true) {
      setState({ feedback: { action, message, error } });
    }
    try {
      if (action === "register") {
        const response = await api.register(registration);
        if (response.result === "error") report(response.message);
        if (response.result !== "registered") return;
        await refresh();
        const model = getState().list?.models.find(item => item.modelId === response.modelId);
        if (!model) return;
        setState({ characterId: model.characterId, modelId: model.modelId, characterName: "", modelName: "" });
        report(model.kind === "3d" && getState().status?.supports3d === false
          ? "Registered. Show this model on the Tracking Host."
          : "This export is in the shared list. Choose Show on Stage to use it here.", false);
      } else if (action === "select") {
        const response = await api.select(modelId);
        if (response.result === "error") report(response.message);
        if (response.result === "loaded") setState({ characterId: null, modelId: null });
        await refresh();
      } else {
        const statusAtStart = statusVersion;
        const status = await api.retry();
        if (statusAtStart === statusVersion) setState({ status });
        await refresh();
      }
    } catch {
      report(action === "register" ? "Could not register this model. Try choosing the export again."
        : action === "select" ? "Could not show this model. Check its export and retry."
        : "Could not restore the Stage selection. Please retry.");
      await refresh();
    } finally {
      setState({ pending: null });
    }
  }

  return { store, subscribeStatus, refresh, run };
}
