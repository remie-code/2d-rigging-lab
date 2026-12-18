import { ipcRenderer, type IpcRendererEvent } from "electron";

import { characterBridgeChannels as channels } from "./character-bridge-channels";
import type { CharacterApi, CharacterSelectionStatus } from "./character-bridge-contract";

export function createCharacterBridge(): CharacterApi {
  return {
    read: () => ipcRenderer.invoke(channels.read),
    register: (request) => ipcRenderer.invoke(channels.register, request),
    select: (modelId) => ipcRenderer.invoke(channels.select, modelId),
    retry: () => ipcRenderer.invoke(channels.retry),
    onStatusChanged(callback) {
      const listener = (_event: IpcRendererEvent, status: CharacterSelectionStatus) => callback(status);
      ipcRenderer.on(channels.statusChanged, listener);
      return () => { ipcRenderer.removeListener(channels.statusChanged, listener); };
    }
  };
}
