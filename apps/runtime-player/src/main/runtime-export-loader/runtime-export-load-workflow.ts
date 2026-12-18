import type { BrowserWindow } from "electron";

import { runtimeExportBridgeChannels } from "../../preload/runtime-export-bridge-channels";
import type {
  RuntimeExportLoadedPayload,
  RuntimeExportLoadOperation,
  RuntimeExportLoadResult,
  RuntimeExportStatus
} from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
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

// A request owns the registration it resolved, even while other directories
// are being loaded. Prepare verifies the actual export before any attachment.
export type RuntimeExportTarget = {
  readonly directoryPath: string;
  readonly prepare: (
    loaded: RuntimeExportDirectoryLoadResult,
    isCurrent: () => boolean
  ) => Promise<RuntimeExportAttachment>;
} | { readonly directoryPath: string; readonly error: unknown };

export type RuntimeExportLifecycleCallbacks = {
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
  ): Promise<RuntimeExportLoadResult | null> {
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
    const { directoryPath } = target;

    current = request;
    const isCurrent = () => !disposed && current === request;
    const { windows, session } = input;
    try {
      await exclusive(async () => {
        if (!isCurrent()) return;
        await input.onRuntimeExportChanging?.();
        if (isCurrent()) {
          broadcastStatus(windows, session.setLoading(directoryPath, operation));
        }
      });
      if (!isCurrent()) return superseded;
      if ("error" in target) throw target.error;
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
        return isCurrent() ? { result: "loaded", runtimeExport: status } : superseded;
      });
    } catch (error) {
      return exclusive(async (): Promise<RuntimeExportLoadResult> => {
        if (!isCurrent()) return superseded;
        const status = session.setError({
          directoryPath,
          error: toRuntimeExportLoadError(error),
          failedAtIso: new Date().toISOString(),
          operation
        });
        await input.onRuntimeExportCleared?.();
        if (!isCurrent()) return superseded;
        broadcastStatus(windows, status);
        return { result: "error", runtimeExport: status };
      });
    }
  }

  return {
    select,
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
