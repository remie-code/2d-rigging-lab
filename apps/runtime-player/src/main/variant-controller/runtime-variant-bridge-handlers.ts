import { ipcMain, type BrowserWindow } from "electron";

import { runtimeVariantBridgeChannels } from "../../preload/runtime-variant-bridge-channels";
import type {
  RuntimePlayerVariantActionResult,
  RuntimePlayerVariantControllerStatus,
  RuntimePlayerVariantMultiToggleRequest,
  RuntimePlayerVariantSingleSelectRequest
} from "../../preload/runtime-variant-bridge-contract";
import { assertControlSender, isWindowSender, sendControlEvent } from "../window-management/control-ipc";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { RuntimePlayerVariantSessionState } from "./runtime-variant-session-state";

export type RuntimeVariantStatusListener = (
  status: RuntimePlayerVariantControllerStatus
) => void;

export interface RuntimePlayerVariantBridgeRegistration {
  readonly session: RuntimePlayerVariantSessionState;
  readonly getStatus: () => RuntimePlayerVariantControllerStatus;
  readonly setRuntimeExportPayload: (
    payload: Parameters<RuntimePlayerVariantSessionState["setRuntimeExportPayload"]>[0]
  ) => RuntimePlayerVariantControllerStatus;
  readonly clearRuntimeExport: () => RuntimePlayerVariantControllerStatus;
  readonly publishStatus: (
    status?: RuntimePlayerVariantControllerStatus
  ) => RuntimePlayerVariantControllerStatus;
  readonly onStatusChanged: (
    listener: RuntimeVariantStatusListener
  ) => () => void;
}

export function registerRuntimeVariantBridgeHandlers(input: {
  readonly windows: RuntimePlayerWindowSet;
  readonly session?: RuntimePlayerVariantSessionState;
}): RuntimePlayerVariantBridgeRegistration {
  const session = input.session ?? new RuntimePlayerVariantSessionState();
  let generation = 0;
  const getStatus = () => ({ ...session.getStatus(), generation });
  const listeners = new Set<RuntimeVariantStatusListener>();

  const publishStatus = (
    status = session.getStatus()
  ): RuntimePlayerVariantControllerStatus => {
    status = { ...status, generation };
    sendControlEvent(
      input.windows.controlWindow,
      runtimeVariantBridgeChannels.statusChanged,
      status, "settings"
    );
    sendToWindow(
      input.windows.stageWindow,
      runtimeVariantBridgeChannels.statusChanged,
      status
    );
    for (const listener of listeners) {
      listener(status);
    }
    return status;
  };

  ipcMain.handle(runtimeVariantBridgeChannels.getStatus, event => {
    if (!isWindowSender(event, input.windows.stageWindow)) assertControlSender(event, input.windows.controlWindow, "settings");
    return getStatus();
  });

  function mutation<T>(channel: string, apply: (request: T) => RuntimePlayerVariantControllerStatus) {
    ipcMain.handle(channel, (event, request: T & { generation: number }): RuntimePlayerVariantActionResult => {
      assertControlSender(event, input.windows.controlWindow, "settings");
      const atIso = new Date().toISOString();
      if (!request || request.generation !== generation) {
        return { result: "error", message: "モデルが切り替わりました。", status: getStatus(), atIso };
      }
      try {
        return { result: "ok", message: "差分を変更しました。", status: publishStatus(apply(request)), atIso };
      } catch {
        return { result: "error", message: "差分を変更できません。", status: getStatus(), atIso };
      }
    });
  }
  mutation<RuntimePlayerVariantSingleSelectRequest>(runtimeVariantBridgeChannels.selectSingle, request => session.selectSingle(request));
  mutation<RuntimePlayerVariantMultiToggleRequest>(runtimeVariantBridgeChannels.toggleMulti, request => session.toggleMulti(request));
  mutation(runtimeVariantBridgeChannels.resetToDefault, () => session.resetToDefault());

  return {
    session, getStatus,
    setRuntimeExportPayload(payload) {
      generation++;
      return publishStatus(session.setRuntimeExportPayload(payload));
    },
    clearRuntimeExport() {
      generation++;
      return publishStatus(session.clearRuntimeExport());
    },
    publishStatus,
    onStatusChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

function sendToWindow(
  window: BrowserWindow,
  channel: string,
  payload: RuntimePlayerVariantControllerStatus
): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }

  window.webContents.send(channel, payload);
}
