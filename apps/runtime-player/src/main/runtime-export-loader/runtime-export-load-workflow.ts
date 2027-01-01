import { sendControlEvent } from "../window-management/control-ipc";
import { profileSaveDeclined } from "../../preload/character-bridge-contract";
import type { ModelUse } from "../characters/character-registry";
import type { BrowserWindow } from "electron";

import { runtimeExportBridgeChannels } from "../../preload/runtime-export-bridge-channels";
import type {
  RuntimeExportLoadedPayload,
  RuntimeExportLoadOperation,
  RuntimeExportLoadResult,
  RuntimeExportStatus
} from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import type { Stage3dManifest } from "../models/three-d/stage3d-manifest";
import type { ResolvedStageModel } from "../stage/selection/stage-selection";
import type { RuntimeExportDirectoryLoadResult } from "./runtime-export-directory-loader";
import { toRuntimeExportLoadError } from "./runtime-export-errors";
import type { RuntimeExportSessionState } from "./runtime-export-session-state";

type MaybePromise<T> = T | Promise<T>;

export type RuntimeExportDirectoryLoader = (
  directoryPath: string
) => Promise<RuntimeExportDirectoryLoadResult>;

export type RuntimeExportAttachment = {
  readonly applyView: () => void;
  readonly remember: () => Promise<void>;
};

export type ThreeDAttachment = RuntimeExportAttachment & {
  readonly model: ResolvedStageModel;
  readonly manifest: Stage3dManifest;
};

type StageLoadResult = RuntimeExportLoadResult | { result: "loaded" } | { result: "error"; message: string };

// A request owns the registration it resolved, even while other directories
// are being loaded. Prepare verifies the actual export before any attachment.
export type RuntimeExportTarget = {
  readonly directoryPath: string;
  readonly modelId?: string;
} & ({
  readonly prepare: (
    loaded: RuntimeExportDirectoryLoadResult,
    isCurrent: () => boolean
  ) => Promise<RuntimeExportAttachment>;
} | { readonly error: unknown } | { readonly declined: string }
  | { readonly prepareThreeD: () => Promise<ThreeDAttachment> });

export type RuntimeExportLifecycleCallbacks = {
  readonly acquireUse?: (target: RuntimeExportTarget) => Promise<ModelUse>;
  readonly onStop?: () => Promise<void>;
  readonly prepareRelease?: () => Promise<() => void>;
  readonly canReleaseUse?: () => boolean;
  readonly onRequest?: (target: RuntimeExportTarget) => void;
  readonly onUseDeclined?: (target: RuntimeExportTarget, message: string) => void;
  readonly onRestoreDeclined?: (modelId: string, message: string) => void;
  readonly onTwoDPresented?: () => MaybePromise<void>;
  readonly onFailure?: (error: unknown, threeD: boolean) => string;
  readonly onThreeDLoaded?: (
    attachment: ThreeDAttachment, isCurrent: () => boolean, fail: (error: Error) => void
  ) => Promise<void>;
  /** One chance to restore an already presented child under the same usage lock. */
  readonly onThreeDReconnect?: (
    error: Error, attachment: ThreeDAttachment, isCurrent: () => boolean,
    fail: (error: Error) => void, signal: AbortSignal
  ) => Promise<boolean>;
  readonly onRuntimeExportChanging?: () => MaybePromise<void>;
  readonly onRuntimeExportLoaded?: (
    payload: RuntimeExportLoadedPayload,
    isCurrent: () => boolean,
    applyView: () => void
  ) => MaybePromise<void>;
  readonly onRuntimeExportCleared?: () => MaybePromise<void>;
};

const superseded = { result: "superseded" } as const;

export function createRuntimeExportLoadWorkflow(input: RuntimeExportLifecycleCallbacks & {
  readonly windows: RuntimePlayerWindowSet;
  readonly session: RuntimeExportSessionState;
  readonly loadDirectory: RuntimeExportDirectoryLoader;
}) {
  let disposed = false;
  let issued = 0;
  let current = 0;
  // A newer accepted request invalidates unfinished loads synchronously. A
  // presented runtime stays live until its replacement owns a read lock.
  let presented: number | undefined;
  let pending = Promise.resolve();
  let active: ModelUse | undefined;
  let stopping = false;
  let reconnecting: {
    controller: AbortController;
    onStopFailure: () => Promise<StageLoadResult>;
  } | undefined;

  function releaseUse() {
    presented = undefined;
    active?.release();
    active = undefined;
  }

  // Directory reads may overlap. Only one request at a time can change the
  // attached model, its profiles or the saved selection.
  function exclusive<T>(action: () => Promise<T>): Promise<T> {
    const result = pending.then(action);
    pending = result.then(() => undefined, () => undefined);
    return result;
  }

  async function select(
    resolveDirectory: () => MaybePromise<RuntimeExportTarget | null>,
    operation: RuntimeExportLoadOperation
  ): Promise<StageLoadResult | null> {
    if (disposed || stopping) return superseded;

    // Preserve invocation order even when a dialog or registry read is
    // slow. Canceling a dialog does not invalidate an in-flight load.
    const request = ++issued;
    let target: RuntimeExportTarget | null;
    try {
      target = await resolveDirectory();
    } catch (error) {
      if (disposed || stopping || request < current) return superseded;
      throw error;
    }
    if (disposed || stopping || request < current) return superseded;
    if (target === null) return null;
    if ("declined" in target) {
      if (operation !== "manual-open" && target.modelId) {
        input.onRestoreDeclined?.(target.modelId, target.declined);
      }
      return { result: "error", message: target.declined };
    }
    const { directoryPath } = target;

    let loadingUse: ModelUse | undefined;
    current = request;
    const isCurrent = () => !disposed && (current === request || presented === request);
    const { windows, session } = input;
    const threeD = "prepareThreeD" in target;
    const fail = async (error: unknown): Promise<StageLoadResult> => {
      if (!isCurrent()) return superseded;
      await input.onRuntimeExportCleared?.();
      if (input.canReleaseUse?.() !== false) releaseUse();
      if (!isCurrent()) return superseded;
      const message = input.onFailure?.(error, threeD) ?? "Could not load the model.";
      if (threeD) {
        broadcastStatus(windows, session.clear());
        return { result: "error", message };
      }
      const status = session.setError({
        directoryPath,
        error: toRuntimeExportLoadError(error),
        failedAtIso: new Date().toISOString(),
        operation
      });
      broadcastStatus(windows, status);
      return { result: "error", runtimeExport: status };
    };
    try {
      let useFailed = false;
      if (!("error" in target) && input.acquireUse) {
        try {
          loadingUse = await input.acquireUse(target);
        } catch {
          useFailed = true;
        }
        if (!isCurrent() || stopping) return superseded;
      }
      if (presented !== undefined && (useFailed || "error" in target)) {
        const message = "モデルの使用を開始できませんでした。登録内容を確認して再試行してください。";
        input.onUseDeclined?.(target, message);
        return { result: "error", message };
      }
      // Cancel an unfinished 3D start immediately, even if it owns the queue.
      // A presented model, however, must remain live until its writes succeed.
      const replacing = presented !== undefined;
      reconnecting?.controller.abort();
      if (!replacing) input.onRequest?.(target);
      const declined = await exclusive(async () => {
        if (!isCurrent()) return;
        let resume: (() => void) | undefined;
        try {
          resume = await input.prepareRelease?.();
        } catch (error) {
          if (!isCurrent()) return;
          if (!replacing) throw error;
          const message = profileSaveDeclined;
          input.onUseDeclined?.(target, message);
          return { result: "error", message } as const;
        }
        try {
          if (!isCurrent()) return;
          presented = undefined;
          if (replacing) input.onRequest?.(target);
          await input.onRuntimeExportChanging?.();
          if (!disposed) releaseUse();
          if (isCurrent()) {
            broadcastStatus(windows, threeD ? session.clear() : session.setLoading(directoryPath, operation));
          }
        } finally {
          resume?.();
        }
      });
      if (!isCurrent()) return superseded;
      if (declined) return declined;
      if (useFailed) throw new Error("Could not lock the model.");
      if ("error" in target) throw target.error;
      if ("prepareThreeD" in target) {
        const attachment = await target.prepareThreeD();
        return await exclusive(async (): Promise<StageLoadResult> => {
          if (!isCurrent()) return superseded;
          if (!input.onThreeDLoaded) throw new Error("3D is unavailable.");
          active = loadingUse;
          loadingUse = undefined;
          const terminal = (error: Error) => { void exclusive(() => fail(error)); };
          await input.onThreeDLoaded(attachment, isCurrent, error => {
            if (!isCurrent() || !input.onThreeDReconnect) return terminal(error);
            const attempt = { controller: new AbortController(), onStopFailure: () => fail(error) };
            const { signal } = attempt.controller;
            reconnecting = attempt;
            void exclusive(async () => {
              try {
                if (!isCurrent() || presented !== request || stopping) return;
                const live = () => !signal.aborted && isCurrent();
                // The restarted child gets only the terminal handler. Its failure
                // cannot start another retry until the user makes a new selection.
                if (live() && await input.onThreeDReconnect!(error, attachment, live, terminal, signal)) return;
              } catch (cause) {
                if (!stopping) await fail(cause);
                return;
              } finally {
                if (reconnecting === attempt) reconnecting = undefined;
              }
              if (!stopping) await fail(error);
            });
          });
          if (isCurrent()) presented = request;
          return isCurrent() ? { result: "loaded" } : superseded;
        });
      }
      const loaded = await input.loadDirectory(directoryPath);
      if (!isCurrent()) return superseded;
      const attachment = await target.prepare(loaded, isCurrent);

      return await exclusive(async (): Promise<RuntimeExportLoadResult> => {
        if (!isCurrent()) return superseded;
        await input.onRuntimeExportLoaded?.(loaded.payload, isCurrent, attachment.applyView);
        if (!isCurrent()) return superseded;

        active = loadingUse;
        loadingUse = undefined;
        presented = request;
        const status = session.setLoaded({ ...loaded, operation });
        broadcastStatus(windows, status);
        sendToWindow(windows.stageWindow, runtimeExportBridgeChannels.loadedPayload, loaded.payload);
        await attachment.remember();
        if (isCurrent()) await input.onTwoDPresented?.();
        return isCurrent() ? { result: "loaded", runtimeExport: status } : superseded;
      });
    } catch (error) {
      return await exclusive(() => fail(error));
    } finally {
      loadingUse?.release();
    }
  }

  return {
    select, releaseUse, getUse: () => active,
    async stop(use: ModelUse) {
      if (disposed || stopping || active !== use || !input.onStop) throw new Error("Model changed.");
      stopping = true;
      const interrupted = reconnecting;
      interrupted?.controller.abort();
      try {
        await exclusive(async () => {
          if (disposed || active !== use) throw new Error("Model changed.");
          try {
            await input.onStop!();
          } catch (error) {
            // A refused save normally leaves the current body untouched. If stop
            // cancelled a reconnect, there is no live body to keep. Complete
            // its deferred failure here, still under the same exclusive lock.
            await interrupted?.onStopFailure();
            throw error;
          }
          current = ++issued;
          releaseUse();
          broadcastStatus(input.windows, input.session.clear());
        });
      } finally {
        stopping = false;
      }
    },
    drain: () => pending,
    dispose: () => {
      disposed = true;
      reconnecting?.controller.abort();
    }
  };
}

function broadcastStatus(
  windows: RuntimePlayerWindowSet,
  status: RuntimeExportStatus
): void {
  sendControlEvent(
    windows.controlWindow,
    runtimeExportBridgeChannels.statusChanged,
    status, "settings"
  );
  sendToWindow(
    windows.stageWindow,
    runtimeExportBridgeChannels.statusChanged,
    status
  );
}

function sendToWindow(
  window: BrowserWindow,
  channel: string,
  payload: RuntimeExportStatus | RuntimeExportLoadedPayload
): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }

  window.webContents.send(channel, payload);
}
