import { useEffect, useMemo, type ReactElement } from "react";
import { FolderPlus, MonitorPlay, RefreshCcw } from "lucide-react";
import { useStore } from "zustand";

import type { CharacterApi } from "../../preload/character-bridge-contract";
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
  const { selected, owner, characterId, models, modelId } = selectionChoices(state);
  const busy = loading || state.refreshing || pending !== null;
  const characters = list?.characters ?? [];
  const warning = status?.warningMessage || (feedback?.action === "retry" ? feedback.message : null);
  const current = list && selected && owner
    ? `${labelFor(characters, owner)} / ${labelFor(list.models.filter(m => m.characterId === owner.characterId), selected)}`
    : !status ? "Checking" : status.selectedModelId ? "Model unavailable" : "None";

  return (
    <Panel title="Character &amp; Model">
      <StatusRow label="Stage selection" value={current} />
      {warning ? (
        <div className="grid justify-items-start gap-2">
          <FeedbackNotice tone="error" message={warning} />
          <IconTextButton icon={RefreshCcw} label="Retry Stage Settings" variant="secondary"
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
              2D model
              <select className={fieldClass} value={modelId}
                onChange={event => store.setState({ characterId, modelId: event.target.value, feedback: null })}>
                {models.map(model => (
                  <option key={model.modelId} value={model.modelId}>{labelFor(models, model)}</option>
                ))}
                <option value="">+ Add a 2D model</option>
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
            <label className={labelClass}>
              2D model name
              <input className={fieldClass} value={state.modelName}
                onChange={event => store.setState({ modelName: event.target.value })} />
            </label>
          ) : null}
        </fieldset>
      ) : null}
      {feedback && feedback.action !== "retry" ? (
        <FeedbackNotice tone={feedback.error ? "error" : "success"} message={feedback.message} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {list && (modelId ? (
          <IconTextButton icon={MonitorPlay} variant="primary"
            label={pending === "select" ? "Loading Model" : feedback?.action === "select" ? "Retry Selection" : "Show on Stage"}
            disabled={busy || state.readFailed} onClick={() => void run("select")} />
        ) : (
          <IconTextButton icon={FolderPlus} variant="primary"
            label={pending === "register" ? "Registering" : feedback?.error && feedback.action === "register" ? "Retry Registration" : "Choose Export & Register"}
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

function labelFor<T extends { name: string }>(items: readonly T[], item: T) {
  const matches = items.filter(other => other.name === item.name);
  return matches.length > 1 ? `${item.name} (${matches.indexOf(item) + 1})` : item.name;
}
