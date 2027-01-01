import { realpath } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";

import { characterBridgeChannels } from "../../preload/character-bridge-channels";
import { runtimeExportBridgeChannels } from "../../preload/runtime-export-bridge-channels";
import type { RuntimeExportOpenDirectoryResult } from "../../preload/runtime-export-bridge-contract";
import { stageViewBridgeChannels } from "../../preload/stage-view-bridge-channels";
import { createModelMappingProfileTestPayload } from "../models/two-d/mapping/profiles/model-mapping-profile-test-fixtures.test-support";
import * as loader from "../runtime-export-loader/runtime-export-directory-loader";
import { bindSettingsWindow } from "../window-management/control-ipc";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { createResetRuntimePlayerStageViewTransform } from "../window-state/window-state-document";
import type { ResolvedStageModel, StageSelection } from "./selection/stage-selection";
import { createStageModel } from "./stage-model";

type Handler = (event: unknown, request?: unknown) => Promise<unknown>;
const { handlers, showOpenDialog } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(), showOpenDialog: vi.fn()
}));
vi.mock("electron", () => ({
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  dialog: { showOpenDialog }
}));

afterEach(() => { vi.restoreAllMocks(); });

const view = (zoomScale: number) => ({ ...createResetRuntimePlayerStageViewTransform(), zoomScale });

function createFixture() {
  const load = vi.spyOn(loader, "loadRuntimeExportDirectory").mockImplementation(async (path) => ({
    directoryPath: path,
    payload: createModelMappingProfileTestPayload({ packageId: path })
  }));
  const send = vi.fn();
  const window = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send, mainFrame: {} } };
  const settings = { ...window, webContents: { ...window.webContents, send: vi.fn(), mainFrame: {} } };
  bindSettingsWindow(window as unknown as RuntimePlayerWindowSet["controlWindow"],
    settings as unknown as RuntimePlayerWindowSet["controlWindow"]);
  const invoke = (channel: string, request?: unknown) => {
    const sender = [runtimeExportBridgeChannels.openDirectory, characterBridgeChannels.register,
      characterBridgeChannels.edit].some(name => name === channel) ? settings.webContents : window.webContents;
    return handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, request);
  };
  let transform = view(1);
  let notify = () => {};
  const unsubscribeView = vi.fn();
  const unsubscribeStatus = vi.fn();
  const selection = {
    initialize: vi.fn(),
    getRecent: vi.fn(() => []), forget: vi.fn(),
    getSelectedModelId: vi.fn<StageSelection["getSelectedModelId"]>(() => null),
    getSavedModelId: vi.fn<StageSelection["getSavedModelId"]>(() => null),
    getStatus: vi.fn<StageSelection["getStatus"]>(() => ({
      selectedModelId: null, warningMessage: null, pendingDirectoryPath: null, protectLegacyWindowState: false
    })),
    resolve: vi.fn<StageSelection["resolve"]>(),
    retry: vi.fn(),
    subscribe: vi.fn(() => unsubscribeStatus),
    updateTransform: vi.fn(),
    commitSelection: vi.fn<StageSelection["commitSelection"]>().mockResolvedValue(undefined),
    flush: vi.fn<StageSelection["flush"]>().mockResolvedValue(undefined)
  };
  const profile = () => ({
    prepareRuntimeExportPayload: vi.fn().mockResolvedValue(vi.fn()),
    setRuntimeExportPayload: vi.fn(),
    clearRuntimeExport: vi.fn(),
    flushPendingProfileSave: vi.fn(),
    setProfileWritesBlocked: vi.fn(),
    publishStatus: vi.fn()
  });
  const input = {
    windows: { controlWindow: window, stageWindow: window } as unknown as RuntimePlayerWindowSet,
    selection,
    registry: { edit: vi.fn(), subscribe: vi.fn(() => vi.fn()), acquireUse: vi.fn(async () => ({ release: vi.fn() })), read: vi.fn(), register: vi.fn().mockRejectedValue(new Error("read only")) },
    windowState: {
      subscribe: (listener: () => void) => { notify = listener; return unsubscribeView; },
      getStageViewTransform: () => transform,
      updateStageViewTransform: vi.fn((next: unknown) => {
        transform = next as typeof transform;
        notify();
        return transform;
      })
    },
    inputSubsystem: {
      ...profile(),
      threeDInput: { source: "autonomous", bindBeforeOutput: true } as const,
      clearLiveParameterFrame: vi.fn(),
      publishMappingStatus: vi.fn(),
      publishLatestParameterFrame: vi.fn()
    },
    bodyFollowState: { reset: vi.fn() },
    vowelLipsyncState: { reset: vi.fn() },
    dynamicsTuningBridge: { ...profile(), publishEffectiveProfile: vi.fn() },
    dynamicsTuningState: { getEffectiveProfile: () => null },
    physiologyBridge: profile(),
    runtimeVariantBridge: {
      setRuntimeExportPayload: vi.fn().mockReturnValue({ activeVariantSelection: {} }),
      clearRuntimeExport: vi.fn()
    },
    stageOutput: { publishRuntimeExportLoaded: vi.fn(), clearRuntimeExport: vi.fn() },
    setChannelModel: vi.fn(),
    setLoadedModelName: vi.fn()
  };
  const model = createStageModel(input);
  const select = (path: string) => {
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [path] });
    return invoke(runtimeExportBridgeChannels.openDirectory) as Promise<RuntimeExportOpenDirectoryResult>;
  };
  const register = async (zoomScale = 2): Promise<ResolvedStageModel> => {
    const directoryPath = await realpath(".");
    const registered = { kind: "2d" as const, modelId: "id", packageId: directoryPath, directoryPath, transform: view(zoomScale) };
    input.registry.register.mockResolvedValue(registered);
    selection.resolve.mockResolvedValue(registered);
    return registered;
  };
  return {
    ...input, load, send, model, select, register, invoke, unsubscribeView, unsubscribeStatus,
    notify: () => notify()
  };
}

describe("Stage model exchange", () => {
  it("keeps the current display and lock when a refused selection is gone on retry", async () => {
    const f = createFixture();
    const current = await f.register();
    await f.select(current.directoryPath);
    const lease = await f.registry.acquireUse.mock.results[0]!.value;
    vi.clearAllMocks();
    f.selection.resolve.mockResolvedValueOnce({ ...current, modelId: "other" })
      .mockRejectedValueOnce(new Error("Removed by another Stage"));
    f.registry.acquireUse.mockRejectedValueOnce(new Error("busy"));
    expect(await f.invoke(characterBridgeChannels.select, "other")).toMatchObject({ result: "error" });
    expect(await f.invoke(characterBridgeChannels.retry)).toMatchObject({
      displayedModelId: current.modelId, requestedModelId: "other", errorMessage: expect.any(String), loading: false
    });
    expect(f.selection.resolve.mock.calls).toEqual([["other"], ["other"]]);
    expect(f.registry.acquireUse).toHaveBeenCalledOnce();
    expect(f.model.getStatus()).toMatchObject({ status: "loaded", directoryPath: current.directoryPath });
    expect(f.inputSubsystem.clearRuntimeExport).not.toHaveBeenCalled();
    expect(f.stageOutput.clearRuntimeExport).not.toHaveBeenCalled();
    expect(lease.release).not.toHaveBeenCalled();
  });

  it("leaves the displayed model, pending profiles and lock intact if the next acquisition fails", async () => {
    const f = createFixture();
    const current = await f.register();
    await f.select(current.directoryPath);
    const lease = await f.registry.acquireUse.mock.results[0]!.value;
    vi.clearAllMocks();
    f.windowState.updateStageViewTransform(view(3));
    f.registry.acquireUse.mockRejectedValueOnce(new Error("busy"));
    await f.select("busy");
    expect(f.model.getStatus()).toMatchObject({ status: "loaded", directoryPath: current.directoryPath });
    expect(f.inputSubsystem.clearRuntimeExport).not.toHaveBeenCalled();
    expect(f.stageOutput.clearRuntimeExport).not.toHaveBeenCalled();
    expect(lease.release).not.toHaveBeenCalled();
    expect(f.send).toHaveBeenCalledWith(characterBridgeChannels.statusChanged,
      expect.objectContaining({ displayedModelId: current.modelId, loading: false, errorMessage: expect.any(String) }));
    await f.invoke(characterBridgeChannels.retry);
    expect(f.load).toHaveBeenCalledWith("busy");
    expect(f.inputSubsystem.flushPendingProfileSave).toHaveBeenCalledBefore(lease.release);
    expect(f.selection.flush).toHaveBeenCalledBefore(lease.release);
  });
  it("applies the verified base view to the Stage and records only new base view edits", async () => {
    const f = createFixture();
    const model = await f.register();
    expect(await f.select(model.directoryPath)).toMatchObject({ result: "loaded" });
    expect(f.registry.register).toHaveBeenCalledWith({
      directoryPath: model.directoryPath,
      packageId: model.packageId,
      modelName: expect.any(String)
    });
    expect(f.windowState.getStageViewTransform()).toEqual(model.transform);
    expect(f.send).toHaveBeenCalledWith(stageViewBridgeChannels.applyViewTransformRequested, model.transform);
    expect(f.send.mock.calls.findIndex(([channel]) => channel === stageViewBridgeChannels.applyViewTransformRequested))
      .toBeLessThan(f.send.mock.calls.findIndex(([channel]) => channel === runtimeExportBridgeChannels.loadedPayload));
    f.notify();
    f.windowState.updateStageViewTransform(view(2));
    expect(f.selection.updateTransform).not.toHaveBeenCalled();
    f.windowState.updateStageViewTransform(view(3));
    f.notify();
    expect(f.selection.updateTransform).toHaveBeenCalledExactlyOnceWith("id", view(3));
    f.model.dispose();
    expect(f.unsubscribeStatus).toHaveBeenCalledOnce();
    expect(f.unsubscribeView).toHaveBeenCalledOnce();
  });

  it("keeps edits through the last old profile save, then restores the latest view on same-ID reload", async () => {
    const f = createFixture();
    const model = await f.register();
    await f.select(model.directoryPath);
    f.inputSubsystem.flushPendingProfileSave.mockImplementationOnce(async () => {
      f.windowState.updateStageViewTransform(view(3));
    });
    f.selection.flush.mockImplementationOnce(async () => {
      expect(f.selection.updateTransform).toHaveBeenCalledWith(model.modelId, view(3));
      f.selection.resolve.mockResolvedValue({ ...model, transform: view(3) });
      f.windowState.updateStageViewTransform(view(4));
    });
    expect(await f.invoke(characterBridgeChannels.select, "id")).toEqual({ result: "loaded" });
    expect(f.selection.updateTransform).toHaveBeenCalledExactlyOnceWith("id", view(3));
    expect(f.windowState.getStageViewTransform()).toEqual(view(3));
    expect(f.selection.commitSelection).toHaveBeenLastCalledWith({ ...model, transform: view(3) });
  });

  it("keeps a manually opened model visible on registry failure and retries without touching the old ID", async () => {
    const f = createFixture();
    const model = await f.register();
    await f.select(model.directoryPath);
    f.registry.register.mockRejectedValueOnce(new Error("registration failed"));
    expect(await f.select(model.directoryPath)).toMatchObject({ result: "loaded" });
    expect(f.send).toHaveBeenCalledWith(characterBridgeChannels.statusChanged, expect.objectContaining({
      selectedModelId: null, warningMessage: expect.stringContaining("could not be registered")
    }));
    f.windowState.updateStageViewTransform(view(3));
    expect(f.selection.updateTransform).not.toHaveBeenCalled();
    expect(f.selection.commitSelection).toHaveBeenCalledOnce();
    f.selection.resolve.mockResolvedValue({ ...model, modelId: "new" });
    f.registry.register.mockResolvedValue({ modelId: "new" });
    await f.invoke(characterBridgeChannels.retry);
    expect(f.selection.retry).toHaveBeenCalledOnce();
    expect(f.load).toHaveBeenCalledTimes(2);
    expect(f.windowState.getStageViewTransform()).toEqual(view(3));
    expect(f.selection.updateTransform).toHaveBeenCalledExactlyOnceWith("new", view(3));
  });

  it("keeps the new selection live after a failed slot save and does not reload it during retry", async () => {
    const f = createFixture();
    const model = await f.register();
    f.selection.commitSelection.mockRejectedValueOnce(new Error("slot unavailable"));
    f.selection.flush.mockRejectedValueOnce(new Error("previous edits pending"));
    expect(await f.invoke(characterBridgeChannels.select, model.modelId)).toEqual({ result: "loaded" });
    f.windowState.updateStageViewTransform(view(3));
    expect(f.selection.updateTransform).toHaveBeenCalledExactlyOnceWith(model.modelId, view(3));
    f.selection.getSelectedModelId.mockReturnValue("other");
    await f.invoke(characterBridgeChannels.retry);
    expect(f.selection.retry).toHaveBeenCalledOnce();
    expect(f.model.getStatus()).toMatchObject({ status: "loaded" });
    expect(f.load).toHaveBeenCalledOnce();
    expect(f.stageOutput.publishRuntimeExportLoaded).toHaveBeenCalledOnce();
  });

  it("updates only the displayed view when retry recovers its original framing", async () => {
    const f = createFixture();
    const model = await f.register(1);
    const transform = { ...view(1.8), pan: { x: 12, y: -9 } };
    await f.select(model.directoryPath);
    f.selection.getSelectedModelId.mockReturnValue(model.modelId);
    f.selection.retry.mockImplementationOnce(async () => {
      f.selection.resolve.mockResolvedValue({ ...model, transform });
    });
    f.send.mockClear();
    await f.invoke(characterBridgeChannels.retry);
    expect(f.windowState.getStageViewTransform()).toEqual(transform);
    expect(f.send).toHaveBeenCalledExactlyOnceWith(stageViewBridgeChannels.applyViewTransformRequested, transform);
    expect(f.selection.updateTransform).not.toHaveBeenCalled();
    expect(f.selection.commitSelection).toHaveBeenCalledOnce();
    expect(f.load).toHaveBeenCalledOnce();
    f.windowState.updateStageViewTransform(view(3));
    expect(f.selection.updateTransform).toHaveBeenCalledExactlyOnceWith(model.modelId, view(3));
  });

  it("preserves an explicit reset of the provisional view but ignores persistence notifications", async () => {
    const f = createFixture();
    const model = await f.register(1);
    f.selection.getStatus.mockReturnValue({
      selectedModelId: model.modelId, warningMessage: "Read failed",
      pendingDirectoryPath: null, protectLegacyWindowState: true
    });
    await f.select(model.directoryPath);
    f.notify();
    expect(f.selection.updateTransform).not.toHaveBeenCalled();
    f.windowState.updateStageViewTransform(view(1));
    expect(f.selection.updateTransform).toHaveBeenCalledExactlyOnceWith(model.modelId, view(1));
    f.selection.getSelectedModelId.mockReturnValue(model.modelId);
    f.selection.resolve.mockResolvedValue({ ...model, transform: view(1.8) });
    await f.invoke(characterBridgeChannels.retry);
    expect(f.windowState.getStageViewTransform()).toEqual(view(1));
  });

  it.each(["edit", "reload", "change selection", "quit"])(
    "discards a delayed framing recovery after %s", async action => {
      const f = createFixture();
      const model = await f.register(1);
      await f.select(model.directoryPath);
      f.selection.getSelectedModelId.mockReturnValue(model.modelId);
      let finish!: () => void;
      f.selection.resolve.mockImplementationOnce(() => new Promise((resolve) => {
        finish = () => resolve({ ...model, transform: view(1.8) });
      }));
      const retry = f.invoke(characterBridgeChannels.retry);
      await setImmediate();
      if (action === "edit") f.windowState.updateStageViewTransform(view(3));
      if (action === "reload") await f.select(model.directoryPath);
      if (action === "change selection") f.selection.getSelectedModelId.mockReturnValue("other");
      if (action === "quit") f.model.dispose();
      f.send.mockClear();
      finish();
      await retry;
      expect(f.windowState.getStageViewTransform()).toEqual(view(action === "edit" ? 3 : 1));
      expect(f.send).not.toHaveBeenCalled();
    }
  );

  it("distinguishes empty history from a failed migration and restores the ID resolved on retry", async () => {
    const f = createFixture();
    const model = await f.register();
    expect(await f.invoke(runtimeExportBridgeChannels.restoreLastDirectory)).toMatchObject({ result: "not-configured" });
    f.selection.getStatus.mockReturnValue({
      selectedModelId: null, warningMessage: "Missing export", pendingDirectoryPath: "missing",
      protectLegacyWindowState: false
    });
    expect(await f.invoke(runtimeExportBridgeChannels.restoreLastDirectory)).toMatchObject({
      result: "error", runtimeExport: { directoryPath: "missing", operation: "startup-restore" }
    });
    expect(f.load).not.toHaveBeenCalled();
    f.selection.retry.mockImplementationOnce(async () => {
      f.selection.getSelectedModelId.mockReturnValue(model.modelId);
    });
    await f.invoke(characterBridgeChannels.retry);
    expect(f.model.getStatus()).toMatchObject({ status: "loaded", operation: "retry-restore" });
    expect(f.selection.commitSelection).toHaveBeenCalledWith(model);
  });

  it("rejects a replaced package before attaching any input or applying the registered view", async () => {
    const f = createFixture();
    const model = await f.register();
    f.selection.getSelectedModelId.mockReturnValue(model.modelId);
    f.selection.resolve.mockResolvedValue({ ...model, packageId: "different" });
    expect(await f.invoke(runtimeExportBridgeChannels.restoreLastDirectory)).toMatchObject({
      result: "error", runtimeExport: { error: { message: expect.stringContaining("no longer matches") } }
    });
    expect(f.inputSubsystem.setRuntimeExportPayload).not.toHaveBeenCalled();
    expect(f.windowState.updateStageViewTransform).not.toHaveBeenCalled();
    expect(f.selection.commitSelection).not.toHaveBeenCalled();
  });

  it("ignores late automatic registration after a new selection", async () => {
    const f = createFixture();
    const model = await f.register();
    let finish!: () => void;
    f.registry.register.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ modelId: "stale" });
    }));
    const stale = f.select("old");
    await setImmediate();
    expect(f.registry.register).toHaveBeenCalledOnce();
    expect(await f.invoke(characterBridgeChannels.select, model.modelId)).toEqual({ result: "loaded" });
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    expect(f.selection.commitSelection).toHaveBeenCalledExactlyOnceWith(model);
    expect(f.windowState.updateStageViewTransform).toHaveBeenCalledExactlyOnceWith(model.transform);
    expect(f.selection.resolve).not.toHaveBeenCalledWith("stale");
  });

  it("does not register a character from a picker that completed after shutdown", async () => {
    const f = createFixture();
    let finish!: () => void;
    showOpenDialog.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ canceled: false, filePaths: ["test"] });
    }));
    const registering = f.invoke(characterBridgeChannels.register, { characterName: "Person", modelName: "Model" });
    f.model.dispose();
    finish();
    expect(await registering).toMatchObject({ result: "error" });
    expect(f.registry.register).not.toHaveBeenCalled();
  });

  it("discards a delayed registration retry when its unregistered model has been replaced", async () => {
    const f = createFixture();
    expect(await f.select("old")).toMatchObject({ result: "loaded" });
    const model = await f.register();
    let finish!: () => void;
    f.registry.register.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ modelId: "stale" });
    }));
    const retry = f.invoke(characterBridgeChannels.retry);
    await setImmediate();
    expect(f.registry.register).toHaveBeenCalledTimes(2);
    expect(await f.invoke(characterBridgeChannels.select, model.modelId)).toEqual({ result: "loaded" });
    finish();
    await retry;
    expect(f.selection.resolve).not.toHaveBeenCalledWith("stale");
    expect(f.selection.commitSelection).toHaveBeenCalledExactlyOnceWith(model);
    expect(f.windowState.getStageViewTransform()).toEqual(model.transform);
  });

  it.each(["inputSubsystem", "dynamicsTuningBridge", "physiologyBridge"] as const)(
    "preserves the displayed model and releases write guards after a %s save failure", async source => {
      const f = createFixture();
      const current = await f.register();
      await f.select(current.directoryPath);
      const lease = await f.registry.acquireUse.mock.results[0]!.value;
      vi.clearAllMocks();
      f[source].flushPendingProfileSave.mockRejectedValueOnce(new Error("save failed"));
      await f.select("next");
      expect(f.model.getStatus()).toMatchObject({ status: "loaded", directoryPath: current.directoryPath });
      expect(f.send).toHaveBeenCalledWith(characterBridgeChannels.statusChanged,
        expect.objectContaining({ loading: false, displayedModelId: "id", errorMessage: expect.stringContaining("保存") }));
      expect(f.load).not.toHaveBeenCalled();
      for (const profile of [f.inputSubsystem, f.dynamicsTuningBridge, f.physiologyBridge]) {
        expect(profile.setProfileWritesBlocked.mock.calls).toEqual([[true], [false]]);
        expect(profile.flushPendingProfileSave).toHaveBeenCalledOnce();
        expect(profile.clearRuntimeExport).not.toHaveBeenCalled();
      }
      expect(f.stageOutput.clearRuntimeExport).not.toHaveBeenCalled();
      expect(f.setChannelModel).not.toHaveBeenCalled();
      expect(lease.release).not.toHaveBeenCalled();
      expect((await f.registry.acquireUse.mock.results[0]!.value).release).toHaveBeenCalledOnce();
      await f.invoke(characterBridgeChannels.retry);
      expect(f.load).toHaveBeenCalledWith("next");
      expect(lease.release).toHaveBeenCalledOnce();
      expect(f[source].setProfileWritesBlocked.mock.calls).toEqual([[true], [false], [true], [false]]);
    }
  );

  it("blocks all profile edits during a delayed save, then only the newest request can detach", async () => {
    const f = createFixture();
    await f.select("old");
    vi.clearAllMocks();
    let finish!: () => void;
    f.inputSubsystem.flushPendingProfileSave.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    const obsolete = f.select("old-request");
    await setImmediate();
    const latest = f.select("new-request");
    await setImmediate();
    for (const profile of [f.inputSubsystem, f.dynamicsTuningBridge, f.physiologyBridge]) {
      expect(profile.setProfileWritesBlocked.mock.calls).toEqual([[true]]);
    }
    expect(f.stageOutput.clearRuntimeExport).not.toHaveBeenCalled();
    finish();
    expect(await obsolete).toMatchObject({ result: "superseded" });
    expect(await latest).toMatchObject({ result: "loaded" });
    expect(f.stageOutput.clearRuntimeExport).toHaveBeenCalledOnce();
    expect(f.inputSubsystem.setProfileWritesBlocked.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("protects profile writes through an explicit stop and resumes after rejection or success", async () => {
    const f = createFixture();
    const current = await f.register();
    await f.select(current.directoryPath);
    const lease = await f.registry.acquireUse.mock.results[0]!.value;
    vi.clearAllMocks();
    f.registry.edit.mockImplementation(async (_request, own) => { await own.stop(); return "id"; });
    f.registry.read.mockResolvedValue({ retired: [], models: [] });
    const remove = () => f.invoke(characterBridgeChannels.edit, {
      action: "removeModel", modelId: "id", expectedRevision: 1, stopModelId: "id"
    });
    f.physiologyBridge.flushPendingProfileSave.mockRejectedValueOnce(new Error("profile"));
    expect(await remove()).toMatchObject({ result: "error" });
    expect(f.stageOutput.clearRuntimeExport).not.toHaveBeenCalled();
    expect(f.setChannelModel).not.toHaveBeenCalled();
    expect(lease.release).not.toHaveBeenCalled();
    f.selection.flush.mockImplementationOnce(async () => {
      expect(f.inputSubsystem.setProfileWritesBlocked).toHaveBeenLastCalledWith(true);
    });
    expect(await remove()).toMatchObject({ result: "saved" });
    expect(lease.release).toHaveBeenCalledOnce();
    expect(f.setChannelModel).toHaveBeenCalledExactlyOnceWith(null, "stop");
    for (const profile of [f.inputSubsystem, f.dynamicsTuningBridge, f.physiologyBridge]) {
      expect(profile.setProfileWritesBlocked.mock.calls).toEqual([[true], [false], [true], [false]]);
    }
  });

  it("revokes the targets and clears a partially attached model on failure", async () => {
    const f = createFixture();
    f.stageOutput.publishRuntimeExportLoaded.mockImplementationOnce(() => { throw new Error("failed"); });
    expect(await f.select("first")).toMatchObject({ result: "error" });
    expect(f.setChannelModel).toHaveBeenLastCalledWith(null);
    expect(f.inputSubsystem.clearRuntimeExport).toHaveBeenCalledTimes(2);
    expect(f.runtimeVariantBridge.clearRuntimeExport).toHaveBeenCalledTimes(2);
    expect(f.send).not.toHaveBeenCalledWith(runtimeExportBridgeChannels.loadedPayload, expect.anything());
    expect(f.model.getStatus()).toMatchObject({ status: "error" });
  });

  it("discards stale profile reads before attaching the newer selection", async () => {
    const f = createFixture();
    let finish!: () => void;
    const applyOld = vi.fn();
    f.dynamicsTuningBridge.prepareRuntimeExportPayload.mockReturnValueOnce(
      new Promise((resolve) => { finish = () => resolve(applyOld); })
    );
    const stale = f.select("old");
    await setImmediate();
    expect(f.model.getStatus()).toMatchObject({ status: "loading" });
    expect(f.dynamicsTuningBridge.prepareRuntimeExportPayload).toHaveBeenCalledOnce();
    expect(f.inputSubsystem.setRuntimeExportPayload).not.toHaveBeenCalled();
    const latest = f.select("new");
    await setImmediate();
    expect(f.load).toHaveBeenCalledOnce();
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    expect(await latest).toMatchObject({ result: "loaded" });
    expect(applyOld).not.toHaveBeenCalled();
    expect(f.inputSubsystem.setRuntimeExportPayload).toHaveBeenCalledOnce();
    expect(f.stageOutput.publishRuntimeExportLoaded).toHaveBeenCalledOnce();
    expect(f.setChannelModel.mock.calls.filter(([payload]) => payload !== null))
      .toMatchObject([[{ summary: { packageId: "new" } }]]);
  });

  it("does not attach input or publish tuning when physiology preparation fails", async () => {
    const f = createFixture();
    const apply = vi.fn();
    f.dynamicsTuningBridge.prepareRuntimeExportPayload.mockResolvedValueOnce(apply);
    f.physiologyBridge.prepareRuntimeExportPayload.mockRejectedValueOnce(new Error("unavailable"));
    expect(await f.select("old")).toMatchObject({ result: "error" });
    expect(apply).not.toHaveBeenCalled();
    expect(f.inputSubsystem.setRuntimeExportPayload).not.toHaveBeenCalled();
    expect(f.dynamicsTuningBridge.publishEffectiveProfile).not.toHaveBeenCalled();
    expect(f.stageOutput.publishRuntimeExportLoaded).not.toHaveBeenCalled();
  });

  it("stops an attachment that completes during shutdown without publishing it", async () => {
    const f = createFixture();
    let finish!: () => void;
    f.inputSubsystem.setRuntimeExportPayload.mockReturnValueOnce(
      new Promise<void>((resolve) => { finish = resolve; })
    );
    const stale = f.select("old");
    await setImmediate();
    expect(f.inputSubsystem.setRuntimeExportPayload).toHaveBeenCalledOnce();
    f.model.dispose();
    vi.clearAllMocks();
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    expect(f.inputSubsystem.clearRuntimeExport).toHaveBeenCalledOnce();
    expect(f.dynamicsTuningBridge.setRuntimeExportPayload).not.toHaveBeenCalled();
    expect(f.setChannelModel).not.toHaveBeenCalled();
    expect(f.setLoadedModelName).not.toHaveBeenCalled();
    expect(f.stageOutput.publishRuntimeExportLoaded).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(await f.select("next")).toEqual({ result: "superseded" });
    expect(f.load).not.toHaveBeenCalled();
  });

  it("shares pending profile saves with shutdown and skips the remaining exchange", async () => {
    const f = createFixture();
    let finish!: () => void;
    f.inputSubsystem.flushPendingProfileSave.mockReturnValueOnce(
      new Promise<void>((resolve) => { finish = resolve; })
    );
    const stale = f.select("next");
    await setImmediate();
    expect(f.inputSubsystem.flushPendingProfileSave).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledExactlyOnceWith(characterBridgeChannels.statusChanged,
      expect.objectContaining({ loading: true, displayedModelId: null }));
    f.send.mockClear();
    f.model.dispose();
    const quit = f.model.flushPendingProfileSave();
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    await quit;
    expect(f.inputSubsystem.flushPendingProfileSave).toHaveBeenCalledOnce();
    expect(f.physiologyBridge.flushPendingProfileSave).toHaveBeenCalledOnce();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.load).not.toHaveBeenCalled();
    expect(f.setChannelModel).toHaveBeenLastCalledWith(null, "stop");
  });

  it("drains an in-flight selection write before shutdown finishes", async () => {
    const f = createFixture();
    const next = await f.register();
    let finish!: () => void;
    f.selection.commitSelection.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const selected = f.select(next.directoryPath);
    await vi.waitFor(() => expect(f.selection.commitSelection).toHaveBeenCalledWith(next));
    f.selection.flush.mockClear();
    f.model.dispose();
    const done = vi.fn();
    const quit = f.model.flushPendingProfileSave().then(done);
    await setImmediate();
    expect(done).not.toHaveBeenCalled();
    expect(f.selection.flush).not.toHaveBeenCalled();
    finish();
    await quit;
    expect(f.selection.flush).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
    expect(await selected).toEqual({ result: "superseded" });
  });

  it("does not wait for directory reads or connect their late results on quit", async () => {
    const f = createFixture();
    let finish!: () => void;
    f.load.mockImplementationOnce(async (directoryPath) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { directoryPath, payload: createModelMappingProfileTestPayload() };
    });
    const stale = f.select("old");
    await setImmediate();
    expect(f.load).toHaveBeenCalledOnce();
    f.model.dispose();
    await f.model.flushPendingProfileSave();
    vi.clearAllMocks();
    finish();
    expect(await stale).toEqual({ result: "superseded" });
    expect(f.setChannelModel).not.toHaveBeenCalled();
    expect(f.inputSubsystem.setRuntimeExportPayload).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
});
