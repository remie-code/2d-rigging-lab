import { assertControlSender, isWindowSender } from "../window-management/control-ipc";
import { dialog, ipcMain } from "electron";

import { runtimeExportBridgeChannels } from "../../preload/runtime-export-bridge-channels";
import type {
  RuntimeExportLoadOperation,
  RuntimeExportOpenDirectoryResult,
  RuntimeExportRestoreLastDirectoryResult,
  RuntimeExportStatus
} from "../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { loadRuntimeExportDirectory } from "./runtime-export-directory-loader";
import {
  createRuntimeExportLoadWorkflow,
  type RuntimeExportDirectoryLoader,
  type RuntimeExportLifecycleCallbacks,
  type RuntimeExportTarget
} from "./runtime-export-load-workflow";
import { RuntimeExportSessionState } from "./runtime-export-session-state";

export interface RegisterRuntimeExportBridgeHandlersInput extends RuntimeExportLifecycleCallbacks {
  readonly windows: RuntimePlayerWindowSet;
  readonly session?: RuntimeExportSessionState;
  readonly loadDirectory?: RuntimeExportDirectoryLoader;
  readonly manualTarget: (directoryPath: string) => RuntimeExportTarget;
  readonly restoreTarget: (
    operation: RuntimeExportLoadOperation,
    getStatus: () => RuntimeExportStatus
  ) => Promise<RuntimeExportTarget | null>;
}

export function registerRuntimeExportBridgeHandlers(
  input: RegisterRuntimeExportBridgeHandlersInput
) {
  const session = input.session ?? new RuntimeExportSessionState();
  const workflow = createRuntimeExportLoadWorkflow({
    ...input,
    session,
    loadDirectory: input.loadDirectory ?? loadRuntimeExportDirectory
  });
  const getStatus = () => session.getStatus();
  const getLoadedPayload = () => session.getLoadedPayload();
  const restore = (operation: RuntimeExportLoadOperation) =>
    workflow.select(() => input.restoreTarget(operation, getStatus), operation);

  const { controlWindow } = input.windows;
  ipcMain.handle(runtimeExportBridgeChannels.getStatus, event => {
    if (!isWindowSender(event, input.windows.stageWindow)) assertControlSender(event, controlWindow, "settings");
    return getStatus();
  });
  ipcMain.handle(runtimeExportBridgeChannels.getLoadedPayload, event => {
    if (!isWindowSender(event, input.windows.stageWindow)) throw new Error("このウィンドウでは操作できません。");
    return getLoadedPayload();
  });
  ipcMain.handle(runtimeExportBridgeChannels.openDirectory, async (event): Promise<RuntimeExportOpenDirectoryResult> => {
    const result = await workflow.select(async () => {
      const selection = await dialog.showOpenDialog(assertControlSender(event, controlWindow, "settings"), {
        title: "2D書き出しフォルダーを選択",
        buttonLabel: "2Dを開く",
        properties: ["openDirectory"]
      });
      assertControlSender(event, controlWindow, "settings");
      const directory = selection.filePaths[0];
      return selection.canceled || !directory ? null : input.manualTarget(directory);
    }, "manual-open");

    return result && (result.result === "superseded" || "runtimeExport" in result)
      ? result : { result: "canceled", runtimeExport: getStatus() };
  });
  ipcMain.handle(runtimeExportBridgeChannels.restoreLastDirectory, async (
    event, request
  ): Promise<RuntimeExportRestoreLastDirectoryResult> => {
    const operation = readRestoreOperation(request);
    assertControlSender(event, controlWindow, operation === "startup-restore" ? "control" : "both");
    const result = await restore(operation);

    // 3D has its own status on the character bridge and no 2D payload.
    return result && (result.result === "superseded" || "runtimeExport" in result)
      ? result : { result: "not-configured", runtimeExport: getStatus() };
  });

  return { getStatus, getLoadedPayload, restore, ...workflow };
}

function readRestoreOperation(request: unknown): RuntimeExportLoadOperation {
  if (request === undefined) {
    return "startup-restore";
  }

  if (!isRecord(request)) {
    throw new Error("Runtime Export restore request must be an object.");
  }

  if (request.reason === undefined || request.reason === "startup") {
    return "startup-restore";
  }

  if (request.reason === "retry") {
    return "retry-restore";
  }

  throw new Error("Unsupported Runtime Export restore reason.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
