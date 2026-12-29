import { ipcRenderer, type IpcRendererEvent } from "electron";
import { handTrackingBridgeChannels as channels } from "./hand-tracking-bridge-channels";
import type { HandTrackingApi } from "./hand-tracking-bridge-contract";

export function createHandTrackingBridge(): HandTrackingApi {
  function subscribe<T>(channel: string, callback: (value: T) => void) {
    const listener = (_event: IpcRendererEvent, value: T) => callback(value);
    ipcRenderer.on(channel, listener);
    return () => { ipcRenderer.removeListener(channel, listener); };
  }
  return {
    getStatus: () => ipcRenderer.invoke(channels.getStatus),
    update: patch => ipcRenderer.invoke(channels.update, patch),
    listCameras: () => ipcRenderer.invoke(channels.listCameras),
    setPreview: enabled => ipcRenderer.invoke(channels.setPreview, enabled),
    onStatusChanged: callback => subscribe(channels.statusChanged, callback),
    onPreview: callback => subscribe(channels.preview, callback)
  };
}
