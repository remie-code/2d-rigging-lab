import { ipcMain, type BrowserWindow } from "electron";
import { assertControlSender, sendControlEvent } from "../window-management/control-ipc";
import { outputBridgeChannels as channels } from "../../preload/output-bridge-channels";
import type { OutputKind, RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import type { OutputManager } from "./output-manager";

function outputKind(value: unknown): OutputKind {
  if (value !== "browser" && value !== "spout2") throw new Error("出力先が正しくありません。");
  return value;
}

export function registerOutputBridgeHandlers(input: {
  readonly controlWindow: BrowserWindow;
  readonly manager: OutputManager;
}) {
  const { controlWindow, manager } = input;
  function safe(status: RuntimePlayerOutputStatus) {
    const clean = (message: string | null) => message && /(?:https?|wss?):\/\/|token=/i.test(message)
      ? "出力に失敗しました。接続設定を確認してください。" : message;
    const route = (item: RuntimePlayerOutputStatus["browser"]) => ({
      ...item, error: clean(item.error), settingsError: clean(item.settingsError)
    });
    return { ...status, browser: route(status.browser), spout2: route(status.spout2), frameError: clean(status.frameError) };
  }
  async function command(action: () => Promise<RuntimePlayerOutputStatus>) {
    try {
      return safe(await action());
    } catch {
      throw new Error("出力の操作に失敗しました。状態を再取得してください。");
    }
  }

  ipcMain.handle(channels.getStatus, (event) => {
    assertControlSender(event, controlWindow, "both");
    return safe(manager.getStatus());
  });
  ipcMain.handle(channels.setFrame, (event, frame: unknown) => {
    assertControlSender(event, controlWindow, "settings");
    return command(() => manager.setFrame(frame));
  });
  ipcMain.handle(channels.retryFrame, (event) => {
    assertControlSender(event, controlWindow, "settings");
    return command(() => manager.retryFrame());
  });
  ipcMain.handle(channels.setEnabled, (event, kind: unknown, enabled: unknown) => {
    assertControlSender(event, controlWindow, "settings");
    if (typeof enabled !== "boolean") throw new Error("出力設定が正しくありません。");
    const target = outputKind(kind);
    return command(() => manager.setEnabled(target, enabled));
  });
  ipcMain.handle(channels.retry, (event, kind: unknown) => {
    assertControlSender(event, controlWindow, "both");
    const target = outputKind(kind);
    return command(() => manager.retry(target));
  });

  const unsubscribe = manager.onStatusChanged((status) => {
    sendControlEvent(controlWindow, channels.statusChanged, safe(status));
  });
  return {
    dispose() {
      unsubscribe();
      ipcMain.removeHandler(channels.getStatus);
      ipcMain.removeHandler(channels.setFrame);
      ipcMain.removeHandler(channels.retryFrame);
      ipcMain.removeHandler(channels.setEnabled);
      ipcMain.removeHandler(channels.retry);
    }
  };
}
