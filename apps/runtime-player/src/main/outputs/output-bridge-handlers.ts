import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { outputBridgeChannels as channels } from "../../preload/output-bridge-channels";
import type { OutputKind } from "../../preload/output-bridge-contract";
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
  function requireControl(event: IpcMainInvokeEvent) {
    if (controlWindow.isDestroyed() || controlWindow.webContents.isDestroyed() ||
        event.sender !== controlWindow.webContents || !event.senderFrame ||
        event.senderFrame !== controlWindow.webContents.mainFrame) {
      throw new Error("出力操作は Control 画面でのみ使用できます。");
    }
  }

  ipcMain.handle(channels.getStatus, (event) => {
    requireControl(event);
    return manager.getStatus();
  });
  ipcMain.handle(channels.setFrame, (event, frame: unknown) => {
    requireControl(event);
    return manager.setFrame(frame);
  });
  ipcMain.handle(channels.retryFrame, (event) => {
    requireControl(event);
    return manager.retryFrame();
  });
  ipcMain.handle(channels.setEnabled, (event, kind: unknown, enabled: unknown) => {
    requireControl(event);
    if (typeof enabled !== "boolean") throw new Error("出力設定が正しくありません。");
    return manager.setEnabled(outputKind(kind), enabled);
  });
  ipcMain.handle(channels.retry, (event, kind: unknown) => {
    requireControl(event);
    return manager.retry(outputKind(kind));
  });

  const unsubscribe = manager.onStatusChanged((status) => {
    if (controlWindow.isDestroyed() || controlWindow.webContents.isDestroyed()) return;
    controlWindow.webContents.send(channels.statusChanged, status);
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
