import type { BrowserWindow, IpcMainInvokeEvent } from "electron";

export type ControlScope = "control" | "settings" | "both";
type Sender = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;
const settingsByControl = new WeakMap<BrowserWindow, BrowserWindow>();

export function bindSettingsWindow(controlWindow: BrowserWindow, settingsWindow: BrowserWindow) {
  settingsByControl.set(controlWindow, settingsWindow);
  return () => {
    if (settingsByControl.get(controlWindow) === settingsWindow) {
      settingsByControl.delete(controlWindow);
    }
  };
}

function alive(window: BrowserWindow | undefined): window is BrowserWindow {
  return !!window && !window.isDestroyed() && !window.webContents.isDestroyed();
}

export function isWindowSender(event: Sender, window: BrowserWindow | undefined): boolean {
  return alive(window) && event?.sender === window.webContents &&
    !!event.senderFrame && event.senderFrame === window.webContents.mainFrame;
}

export function assertControlSender(
  event: Sender, controlWindow: BrowserWindow, scope: ControlScope
): BrowserWindow {
  if (alive(controlWindow)) {
    if ((scope === "control" || scope === "both") && isWindowSender(event, controlWindow)) {
      return controlWindow;
    }
    const settings = settingsByControl.get(controlWindow);
    if ((scope === "settings" || scope === "both") && settings && isWindowSender(event, settings)) {
      return settings;
    }
  }
  throw new Error("このウィンドウでは操作できません。");
}

export function sendControlEvent(
  controlWindow: BrowserWindow, channel: string, payload: unknown, scope: ControlScope = "both"
): void {
  if (!alive(controlWindow)) return;
  if (scope === "both" || scope === "control") controlWindow.webContents.send(channel, payload);
  const settings = settingsByControl.get(controlWindow);
  if ((scope === "both" || scope === "settings") && alive(settings)) {
    settings.webContents.send(channel, payload);
  }
}
