import { EventEmitter } from "node:events";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createCharacterSession } from "../../../control/selection/use-character-selection";
import { createCharacterBridge } from "../../../preload/character-bridge";
import { characterBridgeChannels as channels } from "../../../preload/character-bridge-channels";
import type { CharacterSelectionStatus } from "../../../preload/character-bridge-contract";
import type { RuntimeExportLoadResult } from "../../../preload/runtime-export-bridge-contract";
import { registerCharacterBridgeHandlers } from "./character-bridge-handlers";
import { bindSettingsWindow } from "../../window-management/control-ipc";
import { RegistryConflict } from "../../characters/character-registry";

type Handler = (event: unknown, request?: unknown) => Promise<unknown>;
const { handlers, showOpenDialog, load, decode } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(), showOpenDialog: vi.fn(), load: vi.fn(), decode: vi.fn()
}));
vi.mock("electron", () => ({
  nativeImage: { createFromBuffer: decode },
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  get ipcRenderer() { return renderer; },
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
const renderer = Object.assign(new EventEmitter(), { invoke });

function setup(selection: CharacterSelectionStatus = status) {
  const registry = {
    read: vi.fn().mockResolvedValue({ characters: [character], models: [registered] }),
    register: vi.fn().mockResolvedValue({ ...registered, name: "Sky" })
  };
  const retry = vi.fn().mockResolvedValue(status);
  const edit = vi.fn().mockResolvedValue("c");
  const selectModel = vi.fn<Parameters<typeof registerCharacterBridgeHandlers>[0]["selectModel"]>();
  const controlWindow = { webContents: sender, isDestroyed: () => false } as unknown as BrowserWindow;
  const bridge = registerCharacterBridgeHandlers({
    registry, controlWindow, selectModel, retry, edit,
    getStatus: () => ({ ...selection, pendingDirectoryPath: "/private", protectLegacyWindowState: true })
  });
  return { registry, selectModel, retry, controlWindow, edit, ...bridge };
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
  it("distinguishes stale edits from retryable errors and reports an existing registration by name", async () => {
    const { controlWindow, edit, registry } = setup();
    const settings = bindSettings(controlWindow);
    edit.mockRejectedValueOnce(new RegistryConflict("Reload.", true))
      .mockRejectedValueOnce(new RegistryConflict("使用中"));
    const request = { action: "renameCharacter", characterId: "c", name: "Moon", expectedRevision: 1 };
    expect(await settings.invoke(channels.edit, request)).toMatchObject({ result: "error", reload: true });
    expect(await settings.invoke(channels.edit, request)).toEqual({ result: "error", message: "使用中" });
    registry.register.mockResolvedValueOnce(registered);
    expect(await settings.invoke(channels.register, { characterId: "c", modelName: "New" }))
      .toEqual({ result: "registered", existingName: "Sunrise", modelId: "m" });
  });

  it("restricts edits to the current settings window and checks it again after file selection", async () => {
    const { controlWindow, edit } = setup();
    const settings = bindSettings(controlWindow);
    const request = { action: "chooseThumbnail", characterId: "c", expectedRevision: 1 };
    await expect(invoke(channels.edit, request)).rejects.toThrow("このウィンドウ");
    expect(showOpenDialog).not.toHaveBeenCalled();
    showOpenDialog.mockImplementationOnce(async () => {
      settings.off();
      return { canceled: false, filePaths: ["/stale"] };
    });
    await expect(settings.invoke(channels.edit, request)).rejects.toThrow("このウィンドウ");
    expect(decode).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  function bindSettings(control: BrowserWindow) {
    const sender = { mainFrame: {}, isDestroyed: () => false, send: vi.fn() };
    const window = { webContents: sender, isDestroyed: () => false } as unknown as BrowserWindow;
    const off = bindSettingsWindow(control, window);
    return { window, off, invoke: (channel: string, request: unknown) =>
      handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, request) };
  }

  it("uses the picker for a Stage PNG and publishes only the resized image, preserving it on errors", async () => {
    const { edit, controlWindow } = setup();
    const { window, invoke } = bindSettings(controlWindow);
    const request = { action: "chooseThumbnail", characterId: "c", expectedRevision: 1 };
    await expect(invoke(channels.edit, { ...request, file: "/untrusted" })).rejects.toThrow();
    expect(showOpenDialog).not.toHaveBeenCalled();
    const directory = await mkdtemp(path.join(tmpdir(), "character-icon-"));
    try {
      const file = path.join(directory, "Stage.png");
      const bytes = Buffer.from("fixture");
      await writeFile(file, bytes);
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] });
      const resized = Buffer.from("iVBORw0KGgoAAA==", "base64");
      const resize = vi.fn(() => ({ isEmpty: () => false, toPNG: () => resized }));
      decode.mockReturnValueOnce({ isEmpty: () => false, getSize: () => ({ width: 800, height: 400 }), resize });
      expect(await invoke(channels.edit, request)).toMatchObject({ result: "saved" });
      expect(showOpenDialog).toHaveBeenCalledWith(window, expect.objectContaining({ properties: ["openFile"] }));
      expect(decode).toHaveBeenCalledWith(bytes);
      expect(resize).toHaveBeenCalledWith({ width: 192, height: 96, quality: "best" });
      expect(edit).toHaveBeenCalledWith({
        ...request, action: "setThumbnail", thumbnail: "data:image/png;base64," + resized.toString("base64")
      }, undefined);
      decode.mockReturnValueOnce({ isEmpty: () => true });
      expect(await invoke(channels.edit, request)).toMatchObject({ result: "error" });
      showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
      expect(await invoke(channels.edit, request)).toMatchObject({ result: "canceled" });
      expect(edit).toHaveBeenCalledOnce();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("delivers delayed tracking and recovery through preload to Control without a selection error or retry", async () => {
    const warning = "3D tracking input is delayed. If it does not resume, select this model again.";
    const selection = {
      selectedModelId: "sky", displayedModelId: "sky", displayedKind: "3d" as const,
      warningMessage: null, inputWarning: null as string | null, previewVisible: false
    };
    const { publishStatus, retry, selectModel } = setup(selection);
    sender.send.mockImplementation((channel, payload) => renderer.emit(channel, event, payload));
    const session = createCharacterSession(createCharacterBridge());
    const dispose = session.subscribe();
    try {
      await vi.waitFor(() => expect(session.store.getState()?.status.displayedKind).toBe("3d"));
      selection.inputWarning = warning;
      publishStatus();
      expect(session.store.getState()?.status.inputWarning).toBe(warning);
      expect(session.store.getState()?.status.errorMessage).toBeUndefined();
      selection.inputWarning = null;
      publishStatus();
      expect(session.store.getState()?.status.inputWarning).toBeNull();
      expect(retry).not.toHaveBeenCalled();
      expect(selectModel).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
    expect(renderer.listenerCount(channels.statusChanged)).toBe(0);
  });

  it("rejects other windows and subframes before any operations", async () => {
    const { registry, retry, selectModel } = setup();
    expect(handlers.size).toBe(5);
    for (const handler of handlers.values()) {
      await expect(handler({ sender: {}, senderFrame: mainFrame })).rejects.toThrow("このウィンドウ");
      await expect(handler({ sender, senderFrame: {} })).rejects.toThrow("このウィンドウ");
    }
    for (const call of [registry.read, showOpenDialog, retry, selectModel]) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("rejects arbitrary paths and ambiguous or blank fields", async () => {
    const { selectModel, controlWindow } = setup();
    const settings = bindSettings(controlWindow);
    await expect(invoke(channels.register, { characterId: "c", modelName: "n" })).rejects.toThrow("このウィンドウ");
    const good = { characterId: "c", modelName: "Sky" };
    for (const request of [
      null, {}, { ...good, directoryPath: "/wrong" }, { ...good, characterName: "Sol" },
      { ...good, characterId: "../x" }, { ...good, modelName: " " },
      { ...good, kind: "unknown" }, { ...good, kind: null },
      { ...good, kind: "3d", manifestPath: "/wrong" }, { ...good, kind: "3d", packageId: "fake" }
    ]) {
      await expect(settings.invoke(channels.register, request)).rejects.toThrow("Invalid");
    }
    await expect(invoke(channels.select, "../x")).rejects.toThrow("Invalid");
    expect(showOpenDialog).not.toHaveBeenCalled();
    expect(selectModel).not.toHaveBeenCalled();
  });

  it("returns only public model and selection fields, even when the registry cannot be read", async () => {
    const selection: CharacterSelectionStatus = {
      ...status, requestedModelId: "sky", displayedModelId: "sky", displayedKind: "3d",
      savedModelId: "m", supports3d: true, loading: false, errorMessage: null, previewVisible: false,
      inputWarning: "3D tracking input is delayed."
    };
    const { registry, retry, publishStatus } = setup(selection);
    const sky = { ...model, modelId: "sky", kind: "3d" };
    registry.read.mockResolvedValueOnce({
      characters: [character], models: [registered, { ...registered, ...sky }]
    });
    await expect(invoke(channels.read)).resolves.toEqual({
      list: { characters: [character], models: [{ ...model, kind: "2d" }, sky] }, status: selection
    });
    registry.read.mockRejectedValueOnce(new Error("/private"));
    await expect(invoke(channels.read)).resolves.toEqual({ list: null, status: selection });
    await expect(invoke(channels.retry)).resolves.toEqual(selection);
    expect(retry).toHaveBeenCalledOnce();
    publishStatus();
    expect(sender.send).toHaveBeenCalledWith(channels.statusChanged, selection);
  });

  it.each([{ characterId: "c" }, { characterName: "Sol" }])("registers a verified 2D export for %o", async owner => {
    const { registry, controlWindow, selectModel } = setup();
    const { window, invoke } = bindSettings(controlWindow);
    await expect(invoke(channels.register, { ...owner, modelName: " Sky " })).resolves.toEqual({
      result: "registered", modelId: "m"
    });
    expect(showOpenDialog).toHaveBeenCalledWith(window, expect.objectContaining({ properties: ["openDirectory"] }));
    expect(load).toHaveBeenCalledWith("/picked");
    expect(registry.register).toHaveBeenCalledWith({
      ...owner, modelName: "Sky", directoryPath: "/validated", packageId: "verified"
    });
    expect(selectModel).not.toHaveBeenCalled();
  });

  it.each([{ characterId: "c" }, { characterName: "Sol" }])("registers the picked 3D manifest for %o only after bundle verification", async owner => {
    const { registry, controlWindow, selectModel } = setup();
    const { window, invoke } = bindSettings(controlWindow);
    const request = { ...owner, kind: "3d", modelName: " Sky " };
    const fixture = new URL("../../../../../../packages/stage3d-format/Tests~/valid.stage3d.json", import.meta.url);
    const data = await readFile(fixture, "utf8");
    const directoryPath = await realpath(await mkdtemp(path.join(tmpdir(), "stage3d-registration-")));
    try {
      const manifest = path.join(directoryPath, "model.stage3d.json");
      const bundle = path.join(directoryPath, "avatar.bundle");
      await writeFile(manifest, data);
      await writeFile(bundle, "different hash");
      showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [manifest] })
        .mockResolvedValueOnce({ canceled: true, filePaths: [manifest] });
      await expect(invoke(channels.register, request)).resolves.toEqual({ result: "canceled" });
      expect(showOpenDialog).toHaveBeenCalledWith(window, expect.objectContaining({ properties: ["openFile"] }));
      const failure = await invoke(channels.register, request);
      expect(failure).toMatchObject({ result: "error", message: expect.stringContaining("model.stage3d.json") });
      expect(JSON.stringify(failure)).not.toContain(path.basename(directoryPath));
      expect(registry.register).not.toHaveBeenCalled();

      await writeFile(bundle, "");
      await expect(invoke(channels.register, request)).resolves.toEqual({ result: "registered", modelId: "m" });
      expect(registry.register).toHaveBeenCalledExactlyOnceWith({
        ...owner, kind: "3d", modelName: "Sky", directoryPath, packageId: JSON.parse(data).modelId
      });
      expect(load).not.toHaveBeenCalled();
      expect(selectModel).not.toHaveBeenCalled();
    } finally {
      await rm(directoryPath, { recursive: true, force: true });
    }
  });

  it("checks Settings again if the page changed while picking an export", async () => {
    const { registry, controlWindow } = setup();
    const source = { ...sender };
    const original = { sender: source, senderFrame: mainFrame };
    Object.assign(bindSettings(controlWindow).window, { webContents: source });
    showOpenDialog.mockImplementationOnce(async () => {
      source.mainFrame = {};
      return { canceled: false, filePaths: ["/picked"] };
    });
    const register = handlers.get(channels.register)!;
    await expect(register(original, { characterId: "c", modelName: "Sky" })).rejects.toThrow("このウィンドウ");
    expect(showOpenDialog).toHaveBeenCalledOnce();
    expect(registry.register).not.toHaveBeenCalled();
  });

  it("passes the 3D failure reason and retries the registration ID without requiring a 2D payload", async () => {
    const { selectModel } = setup();
    const failure = { result: "error", message: "3D runtime missing." } as const;
    selectModel.mockResolvedValueOnce(failure).mockResolvedValueOnce({ result: "loaded" });
    await expect(invoke(channels.select, "sky")).resolves.toEqual(failure);
    await expect(invoke(channels.select, "sky")).resolves.toEqual({ result: "loaded" });
    expect(selectModel.mock.calls).toEqual([["sky"], ["sky"]]);
  });

  it("leaves registration untouched on cancel and validation failure, then permits retry after a write failure", async () => {
    const { registry, controlWindow } = setup();
    const { invoke } = bindSettings(controlWindow);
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
