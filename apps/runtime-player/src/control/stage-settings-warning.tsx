import { useEffect, useState } from "react";
import { Settings } from "lucide-react";

import type { CharacterApi } from "../preload/character-bridge-contract";
import { FeedbackNotice, IconTextButton } from "./control-window-components";

// Outside Overview the selection panel is unmounted. Framing changes can
// still fail to save while the user is arranging the Stage.
export function subscribeStageSettingsWarning(
  api: Pick<CharacterApi, "read" | "onStatusChanged">,
  onWarning: (message: string | null) => void
): () => void {
  let active = true;
  let notified = false;
  const unsubscribe = api.onStatusChanged(({ warningMessage }) => {
    notified = true;
    if (active) onWarning(warningMessage);
  });
  void api.read().then(
    ({ status }) => {
      if (active && !notified) onWarning(status.warningMessage);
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

export function StageSettingsWarning({ api, onOpenOverview }: {
  readonly api: CharacterApi;
  readonly onOpenOverview: () => void;
}) {
  const [warning, setWarning] = useState<string | null>(null);
  useEffect(() => subscribeStageSettingsWarning(api, setWarning), [api]);
  if (!warning) return null;
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <FeedbackNotice message={warning} tone="error" />
      <IconTextButton icon={Settings} label="Open Overview" variant="secondary" onClick={onOpenOverview} />
    </div>
  );
}
