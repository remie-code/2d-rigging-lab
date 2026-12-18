import { useEffect, useMemo, type ReactElement } from "react";
import { FolderPlus, MonitorPlay, RefreshCcw } from "lucide-react";
import { useStore } from "zustand";

import type { CharacterApi, CharacterList } from "../../preload/character-bridge-contract";
import type { RuntimeExportStatus } from "../../preload/runtime-export-bridge-contract";
import { FeedbackNotice, IconTextButton, Panel, StatusRow } from "../control-window-components";
import { createCharacterSelectionStore, selectionChoices, type SelectionState } from "./character-selection-store";

const fieldClass = "min-h-10 min-w-0 rounded-md border border-neutral-700 bg-neutral-950 px-3 text-sm text-neutral-100 outline-none focus:border-teal-500";
const labelClass = "grid min-w-0 gap-1 text-xs font-semibold text-neutral-400";

export function CharacterSelectionPanel({
  api, runtimeExportStatus
}: {
  readonly api: CharacterApi;
  readonly runtimeExportStatus: RuntimeExportStatus | null;
}): ReactElement {
  const controller = useMemo(() => createCharacterSelectionStore(api), [api]);
  useEffect(() => controller.subscribeStatus(), [controller]);
  // Open and startup restore can register a model outside this panel.
  useEffect(() => {
    if (runtimeExportStatus?.status !== "loading") void controller.refresh();
  }, [controller, runtimeExportStatus]);

  const state = useStore(controller.store);
  return <SelectionControls controller={controller} state={state} loading={runtimeExportStatus?.status === "loading"} />;
}

export function SelectionControls({ controller, state, loading }: {
  readonly controller: ReturnType<typeof createCharacterSelectionStore>;
  readonly state: SelectionState;
  readonly loading: boolean;
}): ReactElement {
  const { store, refresh, run } = controller;
  const { list, status, pending, feedback } = state;
  const { characterId, models, modelId, unsupported } = selectionChoices(state);
  const busy = loading || status?.loading || state.refreshing || pending !== null;
  const characters = list?.characters ?? [];
  const warning = status?.warningMessage || (feedback?.action === "retry" ? feedback.message : null);
  const error = status?.errorMessage;
  const registering3d = state.kind === "3d";

  return (
    <Panel title="Character &amp; Model">
      {status?.displayedModelId === undefined ? (
        <StatusRow label="Stage selection" value={status ? modelLabel(list, status.selectedModelId) : "Checking"} />
      ) : (
        <dl className="grid gap-2" aria-live="polite">
          <StatusRow label={status.loading ? "Loading" : "Requested"} value={modelLabel(list, status.requestedModelId)} />
          <StatusRow label="On Stage" value={status.displayedKind === "2d" && status.displayedModelId === null
            ? "Unregistered 2D export" : modelLabel(list, status.displayedModelId)} />
          <StatusRow label="Last saved" value={modelLabel(list, status.savedModelId)} />
        </dl>
      )}
      {error || warning ? (
        <div className="grid justify-items-start gap-2">
          {error && <FeedbackNotice tone="error" message={error} />}
          {warning && <FeedbackNotice tone="error" message={warning} />}
          <IconTextButton icon={RefreshCcw} label={error ? "Retry Selection" : "Retry Stage Settings"} variant="secondary"
            disabled={busy} onClick={() => void run("retry")} />
        </div>
      ) : null}
      {state.readFailed ? (
        <FeedbackNotice tone="error" message="Could not read the shared character list. Retry to load the latest registrations." />
      ) : null}
      {list ? (
        <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={busy || state.readFailed}>
          <label className={labelClass}>
            Character
            <select className={fieldClass} value={characterId}
              onChange={event => store.setState({ characterId: event.target.value, modelId: null, feedback: null })}>
              {characters.map(character => (
                <option key={character.characterId} value={character.characterId}>{labelFor(characters, character)}</option>
              ))}
              <option value="">+ New character</option>
            </select>
          </label>
          {characterId ? (
            <label className={labelClass}>
              Model
              <select className={fieldClass} value={modelId}
                onChange={event => store.setState({ characterId, modelId: event.target.value, feedback: null })}>
                {models.map(model => (
                  <option key={model.modelId} value={model.modelId}>{modelOption(models, model)}</option>
                ))}
                <option value="">+ Add a model</option>
              </select>
            </label>
          ) : (
            <label className={labelClass}>
              Character name
              <input className={fieldClass} value={state.characterName}
                onChange={event => store.setState({ characterName: event.target.value })} />
            </label>
          )}
          {!modelId ? (
            <>
              <label className={labelClass}>
                Model type
                <select className={fieldClass} value={state.kind}
                  onChange={event => store.setState({ kind: event.target.value === "3d" ? "3d" : "2d", feedback: null })}>
                  <option value="2d">2D</option>
                  <option value="3d">3D</option>
                </select>
              </label>
              <label className={labelClass}>
                {registering3d ? "3D model name" : "2D model name"}
                <input className={fieldClass} value={state.modelName}
                  onChange={event => store.setState({ modelName: event.target.value })} />
              </label>
              {registering3d && <p className="text-xs text-neutral-300 sm:col-span-2">
                Choose model.stage3d.json from the exported model folder.
              </p>}
            </>
          ) : null}
        </fieldset>
      ) : null}
      {status?.supports3d === false && (
        <p className="text-sm text-amber-200">
          This Stage plays 2D models only. You can register 3D models here and show them on the Tracking Host.
        </p>
      )}
      {feedback && feedback.action !== "retry" && !(feedback.action === "select" && error) ? (
        <FeedbackNotice tone={feedback.error ? "error" : "success"} message={feedback.message} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {list && (modelId ? (
          <IconTextButton icon={MonitorPlay} variant="primary"
            label={pending === "select" ? "Loading Model" : !error && feedback?.action === "select" ? "Retry Selection" : "Show on Stage"}
            disabled={busy || state.readFailed || unsupported} onClick={() => void run("select")} />
        ) : (
          <IconTextButton icon={FolderPlus} variant="primary"
            label={pending === "register" ? "Registering" : feedback?.error && feedback.action === "register" ? "Retry Registration"
              : registering3d ? "Choose Manifest & Register" : "Choose Export & Register"}
            disabled={busy || state.readFailed || !state.modelName.trim() || (!characterId && !state.characterName.trim())}
            onClick={() => void run("register")} />
        ))}
        <IconTextButton icon={RefreshCcw} variant="secondary"
          label={state.readFailed ? "Retry Shared List" : "Refresh Shared List"}
          disabled={busy} onClick={() => void refresh()} />
      </div>
    </Panel>
  );
}

function modelLabel(list: CharacterList | null, id?: string | null) {
  if (!id) return "None";
  const model = list?.models.find(item => item.modelId === id);
  const owner = list?.characters.find(item => item.characterId === model?.characterId);
  if (!list || !model || !owner) return "Model unavailable";
  const models = list.models.filter(item => item.characterId === owner.characterId);
  return `${labelFor(list.characters, owner)} / ${modelOption(models, model)}`;
}

function modelOption(models: CharacterList["models"], model: CharacterList["models"][number]) {
  return `${labelFor(models, model)} · ${model.kind === "3d" ? "3D" : "2D"}`;
}

function labelFor<T extends { name: string }>(items: readonly T[], item: T) {
  const matches = items.filter(other => other.name === item.name);
  return matches.length > 1 ? `${item.name} (${matches.indexOf(item) + 1})` : item.name;
}
