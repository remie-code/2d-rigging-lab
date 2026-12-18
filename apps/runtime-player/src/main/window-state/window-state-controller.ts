import type {
  RuntimePlayerStageMotionSettings,
  RuntimePlayerStageMotionSettingsUpdate,
  RuntimePlayerStageStateSnapshot,
  RuntimePlayerStageViewTransform,
  RuntimePlayerWindowBounds
} from "../../preload/runtime-player-bridge-contract";
import { applyRuntimePlayerStageMotionSettingsUpdate, collectStageMotionEdits } from "./window-state-stage-motion-settings";
import {
  normalizeRuntimePlayerStageAlwaysOnTop,
  normalizeRuntimePlayerStageViewTransform,
  normalizeWindowBounds,
  type RuntimePlayerWindowKey,
  type RuntimePlayerWindowStateDocument
} from "./window-state-document";
import {
  RuntimePlayerWindowStateStore,
  type RuntimePlayerWindowStateStoreSnapshot
} from "./window-state-store";

export type RuntimePlayerWindowStateControllerOptions = {
  readonly store: RuntimePlayerWindowStateStore;
  readonly snapshot: RuntimePlayerWindowStateStoreSnapshot;
  readonly protectLegacyWindowState?: () => boolean;
  readonly debounceMs?: number;
  readonly nowIso?: () => string;
};

export type RuntimePlayerWindowStateControllerListener = () => void;

export class RuntimePlayerWindowStateController {
  private document: RuntimePlayerWindowStateDocument;
  private saveStatus: RuntimePlayerStageStateSnapshot["persistence"]["status"] =
    "saved";
  private warningMessages: readonly string[];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private writes = Promise.resolve();
  private finished = false;
  private readonly movedWindows = new Set<RuntimePlayerWindowKey>();
  private adjustedView = false;
  private adjustedAlwaysOnTop = false;
  private motionEdits: RuntimePlayerStageMotionSettingsUpdate = {};
  private readonly listeners =
    new Set<RuntimePlayerWindowStateControllerListener>();
  private readonly debounceMs: number;
  private readonly nowIso: () => string;

  constructor(
    private readonly options: RuntimePlayerWindowStateControllerOptions
  ) {
    this.document = options.snapshot.document;
    this.warningMessages = options.snapshot.warningMessages;
    this.debounceMs = options.debounceMs ?? 500;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
  }

  getDocument(): RuntimePlayerWindowStateDocument {
    return this.document;
  }

  getStageViewTransform(): RuntimePlayerStageViewTransform {
    return this.document.stageView.transform;
  }

  getStageAlwaysOnTop(): boolean {
    return this.document.stageEnvironment.alwaysOnTop;
  }

  getStageMotionSettings(): RuntimePlayerStageMotionSettings {
    return this.document.stageMotion.settings;
  }

  getPersistenceSnapshot(): RuntimePlayerStageStateSnapshot["persistence"] {
    return {
      status: this.saveStatus,
      statusLabel: getPersistenceStatusLabel(this.saveStatus),
      storageLabel: "window-state/runtime-player.json",
      updatedAtIso: this.document.updatedAtIso,
      warningMessages: this.warningMessages
    };
  }

  subscribe(
    listener: RuntimePlayerWindowStateControllerListener
  ): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  updateWindowBounds(
    windowKey: RuntimePlayerWindowKey,
    bounds: RuntimePlayerWindowBounds,
    source: "initial" | "changed" = "changed"
  ): void {
    const normalizedBounds = normalizeWindowBounds(bounds);
    if (source === "changed") this.movedWindows.add(windowKey);

    this.document = {
      ...this.document,
      updatedAtIso: this.nowIso(),
      windows: {
        ...this.document.windows,
        [windowKey]: {
          bounds: normalizedBounds
        }
      }
    };

    this.scheduleSave();
  }

  updateStageViewTransform(transform: unknown): RuntimePlayerStageViewTransform {
    this.adjustedView = true;
    const normalizedTransform =
      normalizeRuntimePlayerStageViewTransform(transform);

    this.document = {
      ...this.document,
      updatedAtIso: this.nowIso(),
      stageView: {
        transform: normalizedTransform
      }
    };

    this.scheduleSave();
    return normalizedTransform;
  }

  updateStageAlwaysOnTop(value: unknown): boolean {
    this.adjustedAlwaysOnTop = true;
    const alwaysOnTop = normalizeRuntimePlayerStageAlwaysOnTop(value);

    this.document = {
      ...this.document,
      updatedAtIso: this.nowIso(),
      stageEnvironment: {
        alwaysOnTop
      }
    };

    this.scheduleSave();
    return alwaysOnTop;
  }

  updateStageMotionSettings(
    update: unknown
  ): RuntimePlayerStageMotionSettings {
    const settings = applyRuntimePlayerStageMotionSettingsUpdate(
      this.document.stageMotion.settings,
      update
    );
    if (this.options.protectLegacyWindowState?.()) {
      this.motionEdits = collectStageMotionEdits(this.motionEdits, update, settings);
    }

    this.document = {
      ...this.document,
      updatedAtIso: this.nowIso(),
      stageMotion: {
        settings
      }
    };

    this.scheduleSave();
    return settings;
  }

  // The first snapshot can be a fallback for a damaged file. Use the same
  // validated pair as selection migration, preserving intervening edits.
  recoverLegacyWindowState(snapshot: RuntimePlayerWindowStateStoreSnapshot): void {
    if (this.finished || snapshot.state !== "loaded") return;
    const recovered = snapshot.document;
    const current = this.document;
    const windows = { ...recovered.windows };
    for (const key of this.movedWindows) {
      const moved = current.windows[key];
      if (moved) windows[key] = moved;
    }
    this.document = {
      ...recovered,
      windows,
      stageView: this.adjustedView ? current.stageView : recovered.stageView,
      stageEnvironment: this.adjustedAlwaysOnTop ? current.stageEnvironment : recovered.stageEnvironment,
      stageMotion: {
        settings: applyRuntimePlayerStageMotionSettingsUpdate(recovered.stageMotion.settings, this.motionEdits)
      },
      updatedAtIso: this.nowIso()
    };
    this.warningMessages = snapshot.warningMessages;
    this.scheduleSave();
  }

  flush(): Promise<void> {
    if (this.finished) return this.writes;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    const snapshot = this.document;
    const protectedAtRequest = this.options.protectLegacyWindowState?.() ?? false;
    this.writes = this.writes.then(() => this.writeDocument(snapshot, protectedAtRequest));
    return this.writes;
  }

  // Electron closes the remaining windows after the final quit. Those close
  // events must not start another write while the slot is being released.
  finish(): Promise<void> {
    const pending = this.flush();
    this.finished = true;
    return pending;
  }

  private scheduleSave(): void {
    if (this.finished) return;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
    }

    this.setSaveStatus("saving");

    if (this.debounceMs <= 0) {
      void this.flush();
      return;
    }

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, this.debounceMs);
  }

  private async writeDocument(snapshot: RuntimePlayerWindowStateDocument, protectedAtRequest: boolean): Promise<void> {
    if (protectedAtRequest || this.options.protectLegacyWindowState?.()) {
      this.warningMessages = [
        ...this.options.snapshot.warningMessages,
        "Window settings were not saved. Retry the Stage settings import to protect the previous framing."
      ];
      this.setSaveStatus("save-failed");
      return;
    }
    this.setSaveStatus("saving");

    try {
      await this.options.store.saveDocument(snapshot);
      this.warningMessages = [];
      this.setSaveStatus("saved");
    } catch (error) {
      this.warningMessages = [
        `Window state file could not be saved: ${toErrorMessage(error)}`
      ];
      this.setSaveStatus("save-failed");
    }
  }

  private setSaveStatus(
    status: RuntimePlayerStageStateSnapshot["persistence"]["status"]
  ): void {
    this.saveStatus = status;
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

function getPersistenceStatusLabel(
  status: RuntimePlayerStageStateSnapshot["persistence"]["status"]
): string {
  if (status === "saving") {
    return "Saving";
  }

  if (status === "save-failed") {
    return "Save failed";
  }

  return "Saved";
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
