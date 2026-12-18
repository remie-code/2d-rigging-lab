import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { characterBridgeChannels as channels } from "../../../preload/character-bridge-channels";
import type { RuntimeExportLoadResult } from "../../../preload/runtime-export-bridge-contract";
import { registerCharacterBridgeHandlers } from "./character-bridge-handlers";

type Handler = (event: unknown, request?: unknown) => Promise<unknown>;
const { handlers, showOpenDialog, load } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(), showOpenDialog: vi.fn(), load: vi.fn()
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  dialog: { showOpenDialog }
}));
vi.mock("../../runtime-export-loader/runtime-export-directory-loader", () => ({
  loadRuntimeExportDirectory: load
}));

const character = { characterId: "c", name: "Sol" };
const model = { characterId: "c", name: "Sunrise", modelId: "m" };
const registered = { ...model, directoryPath: "/private/export", packageId: "verified" };
const status = { selectedModelId: "m", warningMessage: "Retry save" };
const mainFrame = {};
const sender = { isDestroyed: () => false, mainFrame, send: vi.fn() };
const event = { sender, senderFrame: mainFrame };

function setup() {
  const registry = {
    read: vi.fn().mockResolvedValue({ characters: [character], models: [registered] }),
    register: vi.fn().mockResolvedValue(registered)
  };
  const retry = vi.fn().mockResolvedValue(status);
  const selectModel = vi.fn<(id: string) => Promise<RuntimeExportLoadResult | null>>();
  const controlWindow = { webContents: sender, isDestroyed: () => false } as unknown as BrowserWindow;
  const bridge = registerCharacterBridgeHandlers({
    registry, controlWindow, selectModel, retry,
    getStatus: () => ({ ...status, pendingDirectoryPath: "/private", protectLegacyWindowState: true })
  });
  return { registry, selectModel, retry, controlWindow, ...bridge };
}

function invoke(name: string, request?: unknown) {
  return handlers.get(name)!(event, request);
}

beforeEach(() => {
  vi.resetAllMocks();
  handlers.clear();
  showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ["/picked"] });
  load.mockResolvedValue({ directoryPath: "/validated", payload: { summary: { packageId: "verified" } } });
});

describe("Control character IPC", () => {
  it("rejects other windows and subframes before any operations", async () => {
    const { registry, retry, selectModel } = setup();
    expect(handlers.size).toBe(4);
    for (const handler of handlers.values()) {
      await expect(handler({ sender: {}, senderFrame: mainFrame })).rejects.toThrow("Control");
      await expect(handler({ sender, senderFrame: {} })).rejects.toThrow("Control");
    }
    for (const call of [registry.read, showOpenDialog, retry, selectModel]) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("rejects arbitrary paths and ambiguous or blank fields", async () => {
    const { selectModel } = setup();
    const good = { characterId: "c", modelName: "Sky" };
    for (const request of [
      null, {}, { ...good, directoryPath: "/wrong" }, { ...good, characterName: "Sol" },
      { ...good, characterId: "../x" }, { ...good, modelName: " " }
    ]) {
      await expect(invoke(channels.register, request)).rejects.toThrow("Invalid");
    }
    await expect(invoke(channels.select, "../x")).rejects.toThrow("Invalid");
    expect(showOpenDialog).not.toHaveBeenCalled();
    expect(selectModel).not.toHaveBeenCalled();
  });

  it("sends only labels, IDs and Stage warnings, even when the registry cannot be read", async () => {
    const { registry, retry, publishStatus } = setup();
    await expect(invoke(channels.read)).resolves.toEqual({ list: { characters: [character], models: [model] }, status });
    registry.read.mockRejectedValueOnce(new Error("/private"));
    await expect(invoke(channels.read)).resolves.toEqual({ list: null, status });
    await expect(invoke(channels.retry)).resolves.toEqual(status);
    expect(retry).toHaveBeenCalledOnce();
    publishStatus();
    expect(sender.send).toHaveBeenCalledWith(channels.statusChanged, status);
  });

  it.each([{ characterId: "c" }, { characterName: "Sol" }])("registers a verified 2D export for %o", async owner => {
    const { registry, controlWindow, selectModel } = setup();
    await expect(invoke(channels.register, { ...owner, modelName: " Sky " })).resolves.toEqual({
      result: "registered", modelId: "m"
    });
    expect(showOpenDialog).toHaveBeenCalledWith(controlWindow, expect.objectContaining({ properties: ["openDirectory"] }));
    expect(load).toHaveBeenCalledWith("/picked");
    expect(registry.register).toHaveBeenCalledWith({
      ...owner, modelName: "Sky", directoryPath: "/validated", packageId: "verified"
    });
    expect(selectModel).not.toHaveBeenCalled();
  });

  it("leaves registration untouched on cancel and validation failure, then permits retry after a write failure", async () => {
    const { registry } = setup();
    const request = { characterName: "Sol", modelName: "Sky" };
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(invoke(channels.register, request)).resolves.toEqual({ result: "canceled" });
    expect(load).not.toHaveBeenCalled();
    load.mockRejectedValueOnce(new Error("/private"));
    await expect(invoke(channels.register, request)).resolves.toMatchObject({ result: "error" });
    expect(registry.register).not.toHaveBeenCalled();
    registry.register.mockRejectedValueOnce(new Error("/private"));
    await expect(invoke(channels.register, request)).resolves.toMatchObject({ result: "error" });
    await expect(invoke(channels.register, request)).resolves.toMatchObject({ result: "registered" });
  });

  it("delegates the ID in request order and preserves supersession without returning paths", async () => {
    const { selectModel } = setup();
    selectModel.mockResolvedValueOnce({ result: "superseded" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ result: "error", runtimeExport: { error: { code: "runtimeExport.invalidModel" } } } as RuntimeExportLoadResult)
      .mockResolvedValueOnce({ result: "loaded", runtimeExport: { directoryPath: "/private" } } as RuntimeExportLoadResult);
    const results = await Promise.all(["m", "x", "bad", "m"].map(id => invoke(channels.select, id)));
    expect(selectModel.mock.calls).toEqual([["m"], ["x"], ["bad"], ["m"]]);
    expect(results).toEqual([
      { result: "superseded" }, expect.objectContaining({ result: "error" }),
      expect.objectContaining({ result: "error" }), { result: "loaded" }
    ]);
  });
});
