import type { ReactElement } from "react";
import { Monitor, SlidersHorizontal } from "lucide-react";
import type { CharacterSelectionStatus } from "../preload/character-bridge-contract";
import { IconTextButton, Panel, StatusRow } from "./control-window-components";

export function threeDPreviewAction(status: CharacterSelectionStatus) {
  return {
    label: status.previewVisible ? "3D Preview Visible" : "Show 3D Preview",
    disabled: status.previewVisible === true || status.loading === true
  };
}

export function ThreeDPreviewPanel({ selectionStatus, onFocusStage, onOpenStage }: {
  readonly selectionStatus: CharacterSelectionStatus;
  readonly onFocusStage?: () => void;
  readonly onOpenStage?: () => void;
}): ReactElement {
  return (
    <Panel title="3D Preview">
      <StatusRow label="Preview" value={selectionStatus.previewVisible ? "Visible" : "Hidden"} />
      <p className="text-sm text-neutral-300">
        Drag to move the model. Use the wheel to zoom. This Stage saves the view for each model.
        Close the preview with × to hide it without changing Spout2 output.
      </p>
      <p className="text-sm text-neutral-300">
        Use Spout2 for 3D. Browser Source stays transparent until you switch back to 2D.
      </p>
      <div className="mt-2">
        {onOpenStage && <IconTextButton icon={SlidersHorizontal} label="Open Stage" onClick={onOpenStage} variant="secondary" />}
        {onFocusStage && (
          <IconTextButton icon={Monitor} variant="secondary" onClick={onFocusStage}
            {...threeDPreviewAction(selectionStatus)} />
        )}
      </div>
    </Panel>
  );
}
