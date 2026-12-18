import { ipcMain, type BrowserWindow } from "electron";

import { placeholderBridgeChannels } from "../preload/placeholder-bridge-channels";
import { stageViewBridgeChannels } from "../preload/stage-view-bridge-channels";
import type { RuntimePlayerHostRoleIdentity } from "../preload/runtime-player-bridge-contract";
import {
  createPlaceholderResult,
  createStageStatus,
  createStartupStatus,
  isRuntimePlayerPlaceholderAction
} from "./placeholder-action-state";
import type { RuntimePlayerWindowSet } from "./window-management/runtime-player-windows";
import { assertControlSender } from "./window-management/control-ipc";

export interface RegisterPlaceholderBridgeHandlersInput {
  readonly windows: RuntimePlayerWindowSet;
  readonly role?: RuntimePlayerHostRoleIdentity | null;
}

export function registerPlaceholderBridgeHandlers(
  input: RegisterPlaceholderBridgeHandlersInput
): void {
  const role = input.role ?? null;
  const { controlWindow } = input.windows;

  ipcMain.handle(placeholderBridgeChannels.getStartupStatus, event => {
    assertControlSender(event, controlWindow, "both");
    return createStartupStatus(role);
  });

  ipcMain.handle(placeholderBridgeChannels.getStageStatus, event => {
    assertControlSender(event, controlWindow, "both");
    return createStageStatus();
  });

  ipcMain.handle(
    placeholderBridgeChannels.performPlaceholderAction,
    (event, action: unknown) => {
      assertControlSender(event, controlWindow, "control");
      if (!isRuntimePlayerPlaceholderAction(action)) {
        throw new Error("Unsupported Runtime Player placeholder action.");
      }

      return createPlaceholderResult(action);
    }
  );

  ipcMain.handle(placeholderBridgeChannels.focusStage, event => {
    assertControlSender(event, controlWindow, "both");
    return createPlaceholderResult("focus-stage");
  });

  ipcMain.handle(placeholderBridgeChannels.resetStagePosition, event => {
    assertControlSender(event, controlWindow, "settings");
    sendToWindow(
      input.windows.stageWindow,
      stageViewBridgeChannels.resetRequested
    );

    return createPlaceholderResult("reset-stage-position", {
      handled: true,
      message: "Stage view reset was requested."
    });
  });
}

function sendToWindow(
  window: BrowserWindow | undefined,
  channel: string
): void {
  if (
    window === undefined ||
    window.isDestroyed() ||
    window.webContents.isDestroyed()
  ) {
    return;
  }

  window.webContents.send(channel);
}
