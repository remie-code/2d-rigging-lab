import { describe, expect, it, vi } from "vitest";

import { createCharacterBridge } from "./character-bridge";
import { characterBridgeChannels as channels } from "./character-bridge-channels";
import type { CharacterSelectionStatus, RegisterCharacterRequest } from "./character-bridge-contract";

const ipcRenderer = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }));
vi.mock("electron", () => ({ ipcRenderer }));

describe("Control character bridge", () => {
  it("binds only dedicated channels and strips the event from notifications", async () => {
    const api = createCharacterBridge();
    const request = { characterId: "c", modelName: "Day" };
    const manifest: RegisterCharacterRequest = { ...request, kind: "3d" };
    await api.read();
    await api.register(request);
    await api.register(manifest);
    await api.select("m");
    await api.retry();
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [channels.read], [channels.register, request], [channels.register, manifest],
      [channels.select, "m"], [channels.retry]
    ]);
    const callback = vi.fn();
    const unsubscribe = api.onStatusChanged(callback);
    const listener = ipcRenderer.on.mock.calls[0]![1];
    expect(ipcRenderer.on).toHaveBeenCalledWith(channels.statusChanged, listener);
    const status: CharacterSelectionStatus = {
      selectedModelId: "m", requestedModelId: "m", displayedModelId: "m", displayedKind: "3d",
      savedModelId: "previous", warningMessage: "Save failed", previewVisible: false
    };
    listener({ sender: "private" }, status);
    expect(callback.mock.calls).toEqual([[status]]);
    unsubscribe();
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(channels.statusChanged, listener);
  });
});
