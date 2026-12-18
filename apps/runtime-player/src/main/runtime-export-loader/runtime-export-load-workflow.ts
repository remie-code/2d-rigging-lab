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
  readonly onRequest?: (target: RuntimeExportTarget) => void;
  readonly onRestoreDeclined?: (modelId: string, message: string) => void;
  readonly onTwoDPresented?: () => MaybePromise<void>;
  readonly onFailure?: (error: unknown, threeD: boolean) => string;
  readonly onThreeDLoaded?: (
    attachment: ThreeDAttachment, isCurrent: () => boolean, fail: (error: Error) => void
  ) => Promise<void>;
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
  let pending = Promise.resolve();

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
    if (disposed) return superseded;

    // Preserve invocation order even when a dialog or registry read is
    // slow. Canceling a dialog does not invalidate an in-flight load.
    const request = ++issued;
    let target: RuntimeExportTarget | null;
    try {
      target = await resolveDirectory();
    } catch (error) {
      if (disposed || request < current) return superseded;
      throw error;
    }
    if (disposed || request < current) return superseded;
    if (target === null) return null;
    if ("declined" in target) {
      if (operation !== "manual-open" && target.modelId) {
        input.onRestoreDeclined?.(target.modelId, target.declined);
      }
      return { result: "error", message: target.declined };
    }
    const { directoryPath } = target;

    current = request;
    const isCurrent = () => !disposed && current === request;
    const { windows, session } = input;
    input.onRequest?.(target);
    const threeD = "prepareThreeD" in target;
    const fail = async (error: unknown): Promise<StageLoadResult> => {
      if (!isCurrent()) return superseded;
      await input.onRuntimeExportCleared?.();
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
      await exclusive(async () => {
        if (!isCurrent()) return;
        await input.onRuntimeExportChanging?.();
        if (isCurrent()) {
          broadcastStatus(windows, threeD ? session.clear() : session.setLoading(directoryPath, operation));
        }
      });
      if (!isCurrent()) return superseded;
      if ("error" in target) throw target.error;
      if ("prepareThreeD" in target) {
        const attachment = await target.prepareThreeD();
        return await exclusive(async (): Promise<StageLoadResult> => {
          if (!isCurrent()) return superseded;
          if (!input.onThreeDLoaded) throw new Error("3D is unavailable.");
          await input.onThreeDLoaded(attachment, isCurrent, error => {
            void exclusive(() => fail(error));
          });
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

        const status = session.setLoaded({ ...loaded, operation });
        broadcastStatus(windows, status);
        sendToWindow(windows.stageWindow, runtimeExportBridgeChannels.loadedPayload, loaded.payload);
        await attachment.remember();
        if (isCurrent()) await input.onTwoDPresented?.();
        return isCurrent() ? { result: "loaded", runtimeExport: status } : superseded;
      });
    } catch (error) {
      return exclusive(() => fail(error));
    }
  }

  return {
    select,
    drain: () => pending,
    dispose: () => { disposed = true; }
  };
}

function broadcastStatus(
  windows: RuntimePlayerWindowSet,
  status: RuntimeExportStatus
): void {
  sendToWindow(
    windows.controlWindow,
    runtimeExportBridgeChannels.statusChanged,
    status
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
