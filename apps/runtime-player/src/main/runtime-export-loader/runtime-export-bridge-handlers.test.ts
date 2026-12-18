import { setImmediate } from "node:timers/promises";

import { beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  ipcMainHandle: vi.fn(),
  showOpenDialog: vi.fn()
}));

vi.mock("electron", () => ({
  dialog: {
    showOpenDialog: electronMocks.showOpenDialog
  },
  ipcMain: {
    handle: electronMocks.ipcMainHandle
  }
}));

import { runtimeExportBridgeChannels } from "../../preload/runtime-export-bridge-channels";
import type {
  RuntimeExportLoadedPayload,
  RuntimeExportOpenDirectoryResult,
  RuntimeExportRestoreLastDirectoryResult,
  RuntimeExportSummary
} from "../../preload/runtime-export-bridge-contract";
import { bindSettingsWindow } from "../window-management/control-ipc";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { RuntimeExportLoaderError } from "./runtime-export-errors";
import { registerRuntimeExportBridgeHandlers } from "./runtime-export-bridge-handlers";

type IpcHandler = (event?: unknown, ...args: unknown[]) => unknown;

let handlers: Map<string, IpcHandler>;

beforeEach(() => {
  handlers = new Map();
  electronMocks.ipcMainHandle.mockReset();
  electronMocks.showOpenDialog.mockReset();
  electronMocks.ipcMainHandle.mockImplementation(
    (channel: string, handler: IpcHandler) => {
      handlers.set(channel, handler);
    }
  );
});

function targets(savedPath: string | null = null) {
  const save = vi.fn(async (_path: string) => {});
  const manualTarget = (directoryPath: string) => ({
    directoryPath,
    prepare: async () => ({
      applyView: vi.fn(),
      remember: () => save(directoryPath)
    })
  });
  const restoreTarget = vi.fn(async () => savedPath ? manualTarget(savedPath) : null);
  return { manualTarget, restoreTarget, save };
}

describe("registerRuntimeExportBridgeHandlers startup restore", () => {
  it("restricts the picker to Settings and rejects a stale picker after window replacement", async () => {
    const windows = createFakeWindows();
    registerRuntimeExportBridgeHandlers({ windows, ...targets() });
    const picker = handlers.get(runtimeExportBridgeChannels.openDirectory)!;
    await expect(picker({ sender, senderFrame: sender.mainFrame })).rejects.toThrow("このウィンドウ");
    expect(electronMocks.showOpenDialog).not.toHaveBeenCalled();
    electronMocks.showOpenDialog.mockImplementationOnce(async () => {
      bindSettingsWindow(windows.controlWindow, createFakeWindow() as unknown as RuntimePlayerWindowSet["controlWindow"]);
      return { canceled: false, filePaths: ["late"] };
    });
    await expect(invokeHandler(runtimeExportBridgeChannels.openDirectory)).rejects.toThrow("このウィンドウ");
    expect(() => invokeHandler(runtimeExportBridgeChannels.getLoadedPayload)).toThrow();
    expect(() => invokeHandler(runtimeExportBridgeChannels.getStatus)).toThrow();
  });

  it("discards a dialog completed during confirmed stop without publishing a loading state", async () => {
    const use = { release: vi.fn() };
    const onRequest = vi.fn();
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    const session = registerRuntimeExportBridgeHandlers({
      windows: createFakeWindows(), ...targets("active"), onRequest, onStop: () => waiting,
      acquireUse: async () => use,
      loadDirectory: async directoryPath => ({ directoryPath, payload: createLoadedPayload(directoryPath) })
    });
    await session.restore("startup-restore");
    onRequest.mockClear();
    let choose!: () => void;
    electronMocks.showOpenDialog.mockImplementationOnce(() =>
      new Promise(resolve => { choose = () => resolve({ canceled: false, filePaths: ["late"] }); }));
    const late = invokeHandler(runtimeExportBridgeChannels.openDirectory);
    const stopping = session.stop(use);
    await setImmediate();
    choose();
    expect(await late).toEqual({ result: "superseded" });
    finish();
    await stopping;
    expect(onRequest).not.toHaveBeenCalled();
    expect(session.getStatus().status).toBe("empty");
  });
  it("allows only the current Stage main frame to recover the payload after recreation", () => {
    const windows = createFakeWindows();
    registerRuntimeExportBridgeHandlers({ windows, ...targets() });
    const payload = handlers.get(runtimeExportBridgeChannels.getLoadedPayload)!;
    const previous = windows.stageWindow.webContents;
    const from = (sender: typeof previous) => payload({ sender, senderFrame: sender.mainFrame });
    expect(from(previous)).toBeNull();
    Object.assign(windows, { stageWindow: createFakeWindow() });
    expect(() => from(previous)).toThrow();
    expect(from(windows.stageWindow.webContents)).toBeNull();
    expect(() => payload({ sender: windows.stageWindow.webContents, senderFrame: {} })).toThrow();
  });
  it.each(["loaded", "error"])("ignores a late restore (%s) after a manual open", async (outcome) => {
    const windows = createFakeWindows();
    const selection = targets("old");
    const { save } = selection;
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    const loadDirectory = vi.fn(async (directoryPath: string) => {
      if (directoryPath === "old") {
        await waiting;
        if (outcome === "error") throw new Error("late failure");
      }
      return { directoryPath, payload: createLoadedPayload(directoryPath) };
    });
    const onRuntimeExportCleared = vi.fn();
    const onRuntimeExportLoaded = vi.fn();
    const session = registerRuntimeExportBridgeHandlers({
      windows, ...selection, loadDirectory, onRuntimeExportLoaded, onRuntimeExportCleared
    });
    const stale = invokeHandler<Promise<RuntimeExportRestoreLastDirectoryResult>>(
      runtimeExportBridgeChannels.restoreLastDirectory
    );
    await setImmediate();
    expect(loadDirectory).toHaveBeenCalledWith("old");
    electronMocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ["new"] });
    expect(await invokeHandler(runtimeExportBridgeChannels.openDirectory)).toMatchObject({
      result: "loaded", runtimeExport: { directoryPath: "new" }
    });
    expect(save).toHaveBeenCalledWith("new");
    vi.clearAllMocks();
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    expect(session.getLoadedPayload()?.summary.modelDisplayName).toBe("new");
    expect(onRuntimeExportLoaded).not.toHaveBeenCalled();
    expect(onRuntimeExportCleared).not.toHaveBeenCalled();
    expect(windows.stageWindow.webContents.send).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("ignores a late dialog but does not supersede a load when a dialog is canceled", async () => {
    const loadDirectory = vi.fn(async (directoryPath: string) => ({
      directoryPath, payload: createLoadedPayload(directoryPath)
    }));
    const session = registerRuntimeExportBridgeHandlers({ windows: createFakeWindows(), ...targets(), loadDirectory });
    let finish!: () => void;
    electronMocks.showOpenDialog.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { canceled: false, filePaths: ["stale"] };
    });
    const stale = invokeHandler<Promise<RuntimeExportOpenDirectoryResult>>(runtimeExportBridgeChannels.openDirectory);
    let finishRead!: () => void;
    loadDirectory.mockImplementationOnce(async (directoryPath) => {
      await new Promise<void>((resolve) => { finishRead = resolve; });
      return { directoryPath, payload: createLoadedPayload(directoryPath) };
    });
    electronMocks.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ["current"] });
    const current = invokeHandler<Promise<RuntimeExportOpenDirectoryResult>>(runtimeExportBridgeChannels.openDirectory);
    await setImmediate();
    electronMocks.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await invokeHandler(runtimeExportBridgeChannels.openDirectory)).toMatchObject({ result: "canceled" });
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    finishRead();
    expect(await current).toMatchObject({ result: "loaded" });
    expect(loadDirectory).toHaveBeenCalledOnce();
    expect(session.getStatus()).toMatchObject({ directoryPath: "current" });
  });

  it("saves the last successful Runtime Export directory after manual open", async () => {
    const selectedPath = "C:/exports/manual.runtime-export";
    const payload = createLoadedPayload("Manual Model");
    const loadDirectory = vi.fn(async () => ({
      directoryPath: selectedPath,
      payload
    }));
    const selection = targets();
    const windows = createFakeWindows();

    electronMocks.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [selectedPath]
    });
    registerRuntimeExportBridgeHandlers({
      windows,
      loadDirectory,
      ...selection
    });

    const result = await invokeHandler<Promise<RuntimeExportOpenDirectoryResult>>(
      runtimeExportBridgeChannels.openDirectory
    );

    expect(result).toMatchObject({
      result: "loaded",
      runtimeExport: {
        directoryPath: selectedPath,
        operation: "manual-open"
      }
    });
    expect(selection.save).toHaveBeenCalledWith(selectedPath);
    expect(loadDirectory).toHaveBeenCalledWith(selectedPath);
    expect(windows.stageWindow.webContents.send).toHaveBeenCalledWith(
      runtimeExportBridgeChannels.loadedPayload,
      payload
    );
  });

  it("restores the saved Runtime Export directory on startup through the shared load path", async () => {
    const savedPath = "D:/exports/saved.runtime-export";
    const payload = createLoadedPayload("Restored Model");
    const onRuntimeExportLoaded = vi.fn();
    const loadDirectory = vi.fn(async () => ({
      directoryPath: savedPath,
      payload
    }));
    const selection = targets(savedPath);
    const windows = createFakeWindows();

    registerRuntimeExportBridgeHandlers({
      windows,
      loadDirectory,
      ...selection,
      onRuntimeExportLoaded
    });

    const result = await invokeHandler<
      Promise<RuntimeExportRestoreLastDirectoryResult>
    >(runtimeExportBridgeChannels.restoreLastDirectory, { reason: "startup" });

    expect(result).toMatchObject({
      result: "loaded",
      runtimeExport: {
        statusLabel: "Runtime Export restored",
        directoryPath: savedPath,
        operation: "startup-restore"
      }
    });
    expect(onRuntimeExportLoaded).toHaveBeenCalledWith(payload, expect.any(Function), expect.any(Function));
    expect(selection.save).toHaveBeenCalledWith(savedPath);
    expect(electronMocks.showOpenDialog).not.toHaveBeenCalled();
    expect(settings.webContents.send).toHaveBeenCalledWith(
      runtimeExportBridgeChannels.statusChanged,
      expect.objectContaining({
        status: "loading",
        statusLabel: "Restoring Runtime Export",
        directoryPath: savedPath
      })
    );
  });

  it("reports a retry restore error without clearing the saved invalid path", async () => {
    const savedPath = "Z:/missing/saved.runtime-export";
    const selection = targets(savedPath);
    const loadDirectory = vi.fn(async () => {
      throw new RuntimeExportLoaderError(
        "runtimeExport.missingArtifact",
        "Runtime Export is missing required artifact \"runtime-export.json\".",
        "runtime-export.json"
      );
    });
    const windows = createFakeWindows();

    registerRuntimeExportBridgeHandlers({
      windows,
      loadDirectory,
      ...selection
    });

    const result = await invokeHandler<
      Promise<RuntimeExportRestoreLastDirectoryResult>
    >(runtimeExportBridgeChannels.restoreLastDirectory, { reason: "retry" });

    expect(result).toMatchObject({
      result: "error",
      runtimeExport: {
        statusLabel: "Runtime Export restore failed",
        directoryPath: savedPath,
        operation: "retry-restore",
        error: {
          code: "runtimeExport.missingArtifact",
          artifactPath: "runtime-export.json"
        }
      }
    });
    expect(selection.save).not.toHaveBeenCalled();
    expect(settings.webContents.send).toHaveBeenCalledWith(
      runtimeExportBridgeChannels.statusChanged,
      expect.objectContaining({
        status: "error",
        directoryPath: savedPath
      })
    );
  });

  it("reports a startup restore error without clearing the saved invalid path", async () => {
    const savedPath = "Z:/missing/startup.runtime-export";
    const selection = targets(savedPath);
    const loadDirectory = vi.fn(async () => {
      throw new RuntimeExportLoaderError(
        "runtimeExport.missingArtifact",
        "Runtime Export is missing required artifact \"runtime-export.json\".",
        "runtime-export.json"
      );
    });
    const windows = createFakeWindows();

    registerRuntimeExportBridgeHandlers({
      windows,
      loadDirectory,
      ...selection
    });

    const result = await invokeHandler<
      Promise<RuntimeExportRestoreLastDirectoryResult>
    >(runtimeExportBridgeChannels.restoreLastDirectory, { reason: "startup" });

    expect(result).toMatchObject({
      result: "error",
      runtimeExport: {
        statusLabel: "Runtime Export restore failed",
        directoryPath: savedPath,
        operation: "startup-restore",
        error: {
          code: "runtimeExport.missingArtifact",
          artifactPath: "runtime-export.json"
        }
      }
    });
    expect(selection.save).not.toHaveBeenCalled();
    expect(settings.webContents.send).toHaveBeenCalledWith(
      runtimeExportBridgeChannels.statusChanged,
      expect.objectContaining({
        status: "error",
        statusLabel: "Runtime Export restore failed",
        directoryPath: savedPath,
        operation: "startup-restore"
      })
    );
  });

  it("returns not-configured when no saved Runtime Export path exists", async () => {
    const selection = targets();
    const loadDirectory = vi.fn();

    registerRuntimeExportBridgeHandlers({
      windows: createFakeWindows(),
      loadDirectory,
      ...selection
    });

    const result = await invokeHandler<
      Promise<RuntimeExportRestoreLastDirectoryResult>
    >(runtimeExportBridgeChannels.restoreLastDirectory, { reason: "startup" });

    expect(result).toEqual({
      result: "not-configured",
      runtimeExport: {
        status: "empty",
        loaded: false,
        statusLabel: "No Runtime Export loaded"
      }
    });
    expect(loadDirectory).not.toHaveBeenCalled();
  });
});

function invokeHandler<TResult>(
  channel: string,
  ...args: unknown[]
): TResult {
  const handler = handlers.get(channel);
  expect(handler).toBeTypeOf("function");
  const source = channel === runtimeExportBridgeChannels.openDirectory ? settings.webContents : sender;
  return handler?.({ sender: source, senderFrame: source.mainFrame }, ...args) as TResult;
}

let settings: ReturnType<typeof createFakeWindow>;
let sender: ReturnType<typeof createFakeWindow>["webContents"];
function createFakeWindows(): RuntimePlayerWindowSet {
  const controlWindow = createFakeWindow();
  sender = controlWindow.webContents;
  settings = createFakeWindow();
  bindSettingsWindow(controlWindow as unknown as RuntimePlayerWindowSet["controlWindow"],
    settings as unknown as RuntimePlayerWindowSet["controlWindow"]);
  return {
    controlWindow: controlWindow as unknown as RuntimePlayerWindowSet["controlWindow"],
    stageWindow: createFakeWindow() as unknown as RuntimePlayerWindowSet["stageWindow"]
  };
}

function createFakeWindow() {
  return {
    webContents: {
      mainFrame: {},
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    },
    isDestroyed: vi.fn(() => false)
  };
}

function createLoadedPayload(modelDisplayName: string): RuntimeExportLoadedPayload {
  return {
    artifacts: {
      manifest: {},
      model: {},
      atlas: {}
    },
    texturePage: {
      metadata: {},
      bytes: new Uint8Array([1, 2, 3, 4])
    },
    summary: createSummary(modelDisplayName),
    loadedAtIso: "2026-06-23T01:00:00.000Z"
  } as unknown as RuntimeExportLoadedPayload;
}

function createSummary(modelDisplayName: string): RuntimeExportSummary {
  return {
    modelDisplayName,
    packageId: "pkg_fixture",
    packageRevision: 1,
    drawableCount: 1,
    meshCount: 1,
    parameterCount: 1,
    maskCount: 0,
    texturePage: {
      pageId: "atlas_page_0",
      path: "assets/textures/atlas_page_0.raw-rgba",
      width: 1,
      height: 1,
      pixelFormat: "rgba8",
      byteLength: 4
    },
    requiredCapabilities: [
      "directory-runtime-export-v0",
      "raw-rgba8-texture-pages-v1",
      "materialized-atlas-uvs-v1",
      "transparent-background-v1"
    ]
  };
}
