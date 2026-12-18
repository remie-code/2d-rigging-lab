import { ipcRenderer, type IpcRendererEvent } from "electron";

import { inputPreferencesBridgeChannels as channels } from "./input-preferences-bridge-channels";
import type { InputPreferencesApi, InputPreferencesStatus } from "./input-preferences-bridge-contract";

export function createInputPreferencesBridge(): InputPreferencesApi {
  return {
    getStatus: () => ipcRenderer.invoke(channels.getStatus),
    update: patch => ipcRenderer.invoke(channels.update, patch),
    retrySave: () => ipcRenderer.invoke(channels.retrySave),
    reload: () => ipcRenderer.invoke(channels.reload),
    onStatusChanged(callback) {
      const listener = (_event: IpcRendererEvent, status: InputPreferencesStatus) => callback(status);
      ipcRenderer.on(channels.statusChanged, listener);
      return () => { ipcRenderer.removeListener(channels.statusChanged, listener); };
    }
  };
}
