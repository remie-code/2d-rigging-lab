import { ipcRenderer, type IpcRendererEvent } from "electron";
import { outputBridgeChannels as channels } from "./output-bridge-channels";
import type { RuntimePlayerOutputApi, RuntimePlayerOutputStatus } from "./output-bridge-contract";

export function createOutputBridge(): RuntimePlayerOutputApi {
  return {
    getStatus: () => ipcRenderer.invoke(channels.getStatus),
    setFrame: (frame) => ipcRenderer.invoke(channels.setFrame, frame),
    retryFrame: () => ipcRenderer.invoke(channels.retryFrame),
    setEnabled: (kind, enabled) => ipcRenderer.invoke(channels.setEnabled, kind, enabled),
    retry: (kind) => ipcRenderer.invoke(channels.retry, kind),
    onStatusChanged(listener) {
      const receive = (_event: IpcRendererEvent, status: RuntimePlayerOutputStatus) => listener(status);
      ipcRenderer.on(channels.statusChanged, receive);
      return () => { ipcRenderer.removeListener(channels.statusChanged, receive); };
    }
  };
}
