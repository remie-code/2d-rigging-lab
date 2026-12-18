import { Settings } from "lucide-react";

import type { CharacterApi, CharacterSelectionStatus } from "../preload/character-bridge-contract";
import { FeedbackNotice, IconTextButton } from "./control-window-components";

// Outside Overview the selection panel is unmounted. Framing changes can
// still fail to save while the user is arranging the Stage.
export function subscribeStageSettingsWarning(
  api: Pick<CharacterApi, "read" | "onStatusChanged">,
  onWarning: (message: string | null) => void,
  onStatus?: (status: CharacterSelectionStatus) => void
): () => void {
  let active = true;
  let notified = false;
  function receive(status: CharacterSelectionStatus) {
    onStatus?.(status);
    onWarning(status.errorMessage ?? status.warningMessage);
  }
  const unsubscribe = api.onStatusChanged(status => {
    notified = true;
    if (active) receive(status);
  });
  void api.read().then(
    ({ status }) => {
      if (active && !notified) receive(status);
    },
    () => {
      if (active && !notified) onWarning("Could not check the Stage settings.");
    }
  );
  return () => {
    active = false;
    unsubscribe();
  };
}

export function StageSettingsWarning({ warning, onOpenOverview }: {
  readonly warning: string | null;
  readonly onOpenOverview: () => void;
}) {
  if (!warning) return null;
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <FeedbackNotice message={warning} tone="error" />
      <IconTextButton icon={Settings} label="Open Overview" variant="secondary" onClick={onOpenOverview} />
    </div>
  );
}
