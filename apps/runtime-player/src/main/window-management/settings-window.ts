import { BrowserWindow, ipcMain, screen } from "electron";

import type { RuntimePlayerWindowContext } from "../../preload/runtime-player-bridge-contract";
import { windowBridgeChannels as channels } from "../../preload/window-bridge-channels";
import { assertControlSender, bindSettingsWindow } from "./control-ipc";
import { getControlPreloadFilePath } from "./renderer-entry-url";
import { loadRendererEntry } from "./runtime-player-windows";

export function registerControlWindows(
  control: BrowserWindow,
  getCapabilities: () => RuntimePlayerWindowContext["capabilities"]
) {
  let current: { window: BrowserWindow; loaded: Promise<void>; unbind: () => void } | undefined;
  let disposed = false;

  function createSettings() {
    const { workArea } = screen.getDisplayMatching(control.getBounds());
    const width = Math.min(1000, workArea.width);
    const height = Math.min(656, workArea.height);
    const window = new BrowserWindow({
      title: "Runtime Player 設定",
      frame: false,
      fullscreenable: false,
      show: false,
      backgroundColor: "#14161b",
      x: workArea.x + Math.floor((workArea.width - width) / 2),
      y: workArea.y + Math.floor((workArea.height - height) / 2),
      width, height,
      minWidth: Math.min(820, width),
      minHeight: Math.min(560, height),
      webPreferences: {
        preload: getControlPreloadFilePath(),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: false
      }
    });
    const unbind = bindSettingsWindow(control, window);
    window.once("closed", () => {
      unbind();
      if (current?.window === window) current = undefined;
    });
    const loaded = loadRendererEntry(window, "settings").catch(error => {
      unbind();
      if (current?.window === window) current = undefined;
      if (!window.isDestroyed()) window.close();
      throw error;
    });
    return { window, loaded, unbind };
  }

  ipcMain.handle(channels.getContext, (event): RuntimePlayerWindowContext => ({
    surface: assertControlSender(event, control, "both") === control ? "control" : "settings",
    capabilities: getCapabilities()
  }));
  ipcMain.handle(channels.openSettings, async event => {
    assertControlSender(event, control, "control");
    if (disposed) return;
    if (!current || current.window.isDestroyed()) current = createSettings();
    const entry = current;
    await entry.loaded;
    if (disposed || current !== entry || entry.window.isDestroyed() || control.isDestroyed()) return;
    if (entry.window.isMinimized()) entry.window.restore();
    entry.window.show();
    entry.window.focus();
  });
  ipcMain.handle(channels.minimize, event => assertControlSender(event, control, "both").minimize());
  ipcMain.handle(channels.close, event => assertControlSender(event, control, "both").close());

  function dispose() {
    if (disposed) return;
    disposed = true;
    control.removeListener("closed", dispose);
    for (const channel of Object.values(channels)) ipcMain.removeHandler(channel);
    const entry = current;
    current = undefined;
    entry?.unbind();
    if (entry && !entry.window.isDestroyed()) entry.window.close();
  }
  control.once("closed", dispose);
  return { dispose };
}
