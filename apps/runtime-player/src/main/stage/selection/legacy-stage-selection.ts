import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { runtimePlayerLegacyAdoptionSlotName } from "../../profile-slots/host-role";
import { adoptRuntimePlayerLegacyDefaults } from "../../profile-slots/legacy-adoption";
import { RuntimePlayerStartupStateStore } from "../../startup-state/runtime-player-startup-state-store";
import {
  RuntimePlayerWindowStateStore, type RuntimePlayerWindowStateStoreSnapshot
} from "../../window-state/window-state-store";
import type { LegacyMigration } from "../framing/stage-framing-store";

export type LegacySlot = {
  readonly defaultUserDataPath: string;
  readonly slotUserDataPath: string;
  readonly slotName: string;
  readonly legacyAdoptionFailed?: boolean;
  readonly onReadLegacyWindowState?: (snapshot: RuntimePlayerWindowStateStoreSnapshot) => void;
};

// The old stores cache read failures. Recreate them on each retry, before
// allowing the window controller to write any bounds or view changes.
async function readPair(userDataPath: string) {
  const [startup, windowState] = await Promise.all([
    new RuntimePlayerStartupStateStore({ userDataPath }).getSnapshot(),
    new RuntimePlayerWindowStateStore({ userDataPath }).getSnapshot()
  ]);
  if (startup.state === "read-failed" || startup.warningMessages.length > 0) {
    throw new Error(startup.warningMessages.join(" "));
  }
  if (windowState.state === "read-failed" ||
      windowState.warningMessages.some(message => message.startsWith("Stage view transform"))) {
    throw new Error(windowState.warningMessages.join(" "));
  }
  return { startup, windowState };
}

export async function readLegacyStageSelection(
  slot: LegacySlot,
  retryAdoption: boolean
): Promise<LegacyMigration> {
  const adopts = slot.slotName === runtimePlayerLegacyAdoptionSlotName;
  if (slot.legacyAdoptionFailed) {
    if (!adopts || !retryAdoption) throw new Error("Legacy profile copy failed. Retry the import.");
    await adoptRuntimePlayerLegacyDefaults(slot);
  }
  let { startup, windowState } = await readPair(slot.slotUserDataPath);

  // The original copy skips existing directories, even empty ones left by
  // an interrupted copy. A marker alone does not establish "no history".
  if (adopts && (startup.state === "missing" || windowState.state === "missing")) {
    const root = await readPair(slot.defaultUserDataPath);
    if ((startup.state === "missing" && root.startup.state === "loaded") ||
        (windowState.state === "missing" && root.windowState.state === "loaded")) {
      // On explicit retry use the validated original pair only if every
      // surviving slot file still agrees with it. Never mix two histories.
      if (!retryAdoption ||
          (startup.state === "loaded" && !isDeepStrictEqual(startup.document, root.startup.document)) ||
          (windowState.state === "loaded" && !isDeepStrictEqual(windowState.document, root.windowState.document))) {
        throw new Error("Incomplete legacy profile copy.");
      }
      ({ startup, windowState } = root);
    }
  }

  const directoryPath = startup.document.lastRuntimeExportDirectory;
  if (directoryPath !== null && !path.isAbsolute(directoryPath)) {
    throw new Error("Invalid legacy Runtime Export path.");
  }
  // A retry can repair the window document even when there is no export history.
  // Hand off only the window state belonging to the validated pair.
  slot.onReadLegacyWindowState?.(windowState);
  if (directoryPath === null) return { state: "complete" };
  return {
    state: "pending",
    directoryPath,
    transform: windowState.document.stageView.transform,
    packageId: null
  };
}
