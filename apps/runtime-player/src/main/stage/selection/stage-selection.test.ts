import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCharacterRegistry } from "../../characters/character-registry";
import { adoptRuntimePlayerLegacyDefaults } from "../../profile-slots/legacy-adoption";
import * as loader from "../../runtime-export-loader/runtime-export-directory-loader";
import { RuntimePlayerStartupStateStore } from "../../startup-state/runtime-player-startup-state-store";
import {
  createEmptyRuntimePlayerWindowStateDocument,
  createResetRuntimePlayerStageViewTransform
} from "../../window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "../../window-state/window-state-store";
import { assertStageModelMatches, createStageSelection } from "./stage-selection";
import { writeStageExport } from "./stage-export.test-support";

const { loadRuntimeExportDirectory } = loader;

let root: string;
let registry: ReturnType<typeof createCharacterRegistry>;
let x: string;

function writeExport(packageId?: string, packageRevision?: number) {
  return writeStageExport(x, packageId, packageRevision);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "stage-selection-"));
  registry = createCharacterRegistry(root);
  x = path.join(root, "X");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function slot(slotName = "a") {
  return {
    defaultUserDataPath: root,
    slotUserDataPath: path.join(root, "slots", slotName),
    slotName,
    registry
  };
}

function view(zoomScale: number) {
  return { ...createResetRuntimePlayerStageViewTransform(), zoomScale, pan: { x: 30, y: -7 } };
}

async function legacy(userDataPath: string, zoom: number) {
  await new RuntimePlayerStartupStateStore({ userDataPath }).saveLastRuntimeExportDirectory(x);
  await new RuntimePlayerWindowStateStore({ userDataPath }).saveDocument({
    ...createEmptyRuntimePlayerWindowStateDocument(),
    stageView: { transform: view(zoom) }
  });
}

function file() {
  return path.join(slot().slotUserDataPath, "stage-selection", "runtime-player.json");
}

async function registerY() {
  const directoryPath = path.join(root, "Y");
  await mkdir(directoryPath);
  return registry.register({ directoryPath, packageId: "pkg_x", modelName: "Y" });
}

describe("Stage selection and framing", () => {
  it("reports a committed removal separately from failed slot cleanup and retries only the slot", async () => {
    const stage = createStageSelection(slot());
    await stage.initialize();
    const { modelId } = await registerY();
    await stage.commitSelection(await stage.resolve(modelId));
    const original = await readFile(file());
    await registry.edit({ action: "removeModel", modelId, expectedRevision: 1 });
    await writeFile(file(), "{");
    await stage.forget(new Set([modelId]));
    expect(stage.getStatus().warningMessage).toContain("登録は解除されました");
    expect(await readFile(file(), "utf8")).toBe("{");
    await writeFile(file(), original);
    expect(await stage.retry()).toMatchObject({ selectedModelId: null, warningMessage: null });
    expect(stage.getRecent()).toEqual([]);
    expect(await registry.read()).toMatchObject({ revision: 2, models: [] });
  });
  it("never pins an unverified legacy view to a manually opened replacement before retry", async () => {
    await legacy(slot().slotUserDataPath, 3);
    const stage = createStageSelection(slot());
    expect((await stage.initialize()).pendingDirectoryPath).toBe(x);
    await writeExport();
    const first = await registry.register({ directoryPath: x, packageId: "pkg_x", modelName: "old" });
    await registry.edit({ action: "removeModel", modelId: first.modelId, expectedRevision: 1 });
    await writeExport("pkg_replacement");
    const replacement = await registry.register({ directoryPath: x, packageId: "pkg_replacement", modelName: "new" });
    const model = await stage.resolve(replacement.modelId);
    expect(model.transform).toEqual(createResetRuntimePlayerStageViewTransform());
    await stage.commitSelection(model);
    expect((await stage.retry()).pendingDirectoryPath).toBeNull();
    const reopened = createStageSelection(slot());
    expect((await reopened.initialize()).selectedModelId).toBe(model.modelId);
    expect((await reopened.resolve(model.modelId)).transform).toEqual(createResetRuntimePlayerStageViewTransform());
  });
  it("retains selections and recent outfits while the registry is temporarily missing", async () => {
    const stage = createStageSelection(slot());
    await stage.initialize();
    const model = await registerY();
    await stage.commitSelection(await stage.resolve(model.modelId));
    const bytes = await readFile(file());
    const location = path.join(root, "character-registry.json");
    await rename(location, location + ".offline");
    const next = createStageSelection(slot());
    expect(await next.initialize()).toMatchObject({ selectedModelId: model.modelId, warningMessage: expect.any(String) });
    expect(await readFile(file())).toEqual(bytes);
    await rename(location + ".offline", location);
    expect(await next.retry()).toMatchObject({ selectedModelId: model.modelId, warningMessage: null });
    expect(next.getRecent()).toEqual([{ characterId: model.characterId, kind: "2d", modelId: model.modelId }]);
  });

  it("remembers the last attached outfit in each kind after failed writes, switches and restart", async () => {
    const stage = createStageSelection(slot());
    await stage.initialize();
    const first = await registerY();
    await mkdir(x);
    const actor = { directoryPath: x, packageId: "pkg_x", characterId: first.characterId };
    const second = await registry.register({ ...actor, modelName: "dress" });
    const avatar = await registry.register({ ...actor, kind: "3d", modelName: "avatar" });
    await stage.commitSelection(await stage.resolve(first.modelId));
    await rename(file(), file() + ".offline");
    await expect(stage.commitSelection(await stage.resolve(second.modelId))).rejects.toThrow();
    await expect(stage.commitSelection(await stage.resolve(avatar.modelId))).rejects.toThrow();
    await rename(file() + ".offline", file());
    await stage.retry();
    const next = createStageSelection(slot());
    expect((await next.initialize()).selectedModelId).toBe(avatar.modelId);
    expect(next.getRecent()).toEqual([
      { characterId: first.characterId, kind: "2d", modelId: second.modelId },
      { characterId: first.characterId, kind: "3d", modelId: avatar.modelId }
    ]);
  });

  it("finishes only the retired pending legacy migration even after the old folder returns", async () => {
    await legacy(slot().slotUserDataPath, 3);
    const stage = createStageSelection(slot());
    expect((await stage.initialize()).pendingDirectoryPath).toBe(x);
    await writeExport();
    const current = await registry.register({ directoryPath: x, packageId: "pkg_x", modelName: "old" });
    await registry.edit({ action: "removeModel", modelId: current.modelId, expectedRevision: 1 });
    await writeExport("pkg_replacement");
    expect(await stage.retry()).toMatchObject({ selectedModelId: null, pendingDirectoryPath: null, warningMessage: null });
    expect((await registry.read()).models).toHaveLength(0);
    const replacement = await registry.register({ directoryPath: x, packageId: "pkg_replacement", modelName: "new" });
    expect((await stage.resolve(replacement.modelId)).transform).toEqual(createResetRuntimePlayerStageViewTransform());
  });
  it("starts without a fabricated model and never applies an orphaned old view", async () => {
    const userDataPath = slot().slotUserDataPath;
    await new RuntimePlayerWindowStateStore({ userDataPath }).saveDocument({
      ...createEmptyRuntimePlayerWindowStateDocument(), stageView: { transform: view(9) }
    });
    const stage = createStageSelection(slot());
    expect(await stage.initialize()).toMatchObject({ selectedModelId: null, warningMessage: null });
    expect((await registry.read()).models).toHaveLength(0);
    const y = await registerY();
    expect((await stage.resolve(y.modelId)).transform).toEqual(createResetRuntimePlayerStageViewTransform());
    await expect(stage.resolve("missing")).rejects.toThrow("no longer registered");
  });

  it("shares X across two slots, preserving separate views across X → Y → X and restart", async () => {
    await writeExport();
    await legacy(slot().slotUserDataPath, 1.2);
    await legacy(slot("b").slotUserDataPath, 1.8);
    const a = createStageSelection(slot());
    const b = createStageSelection(slot("b"));
    await Promise.all([a.initialize(), b.initialize()]);
    const id = a.getSelectedModelId()!;
    expect(b.getSelectedModelId()).toBe(id);
    expect((await registry.read()).models).toHaveLength(1);
    expect((await a.resolve(id)).transform).toEqual(view(1.2));
    expect((await b.resolve(id)).transform).toEqual(view(1.8));

    const y = await a.resolve((await registerY()).modelId);
    expect(y.transform).toEqual(createResetRuntimePlayerStageViewTransform());
    a.updateTransform(id, view(2));
    const writing = a.flush();
    a.updateTransform(id, view(3));
    await a.commitSelection(y);
    await writing;
    a.updateTransform(id, view(99)); // late old view notification
    a.updateTransform(y.modelId, view(4));
    await a.commitSelection(await a.resolve(id));
    a.updateTransform(id, view(5));
    await a.flush();
    const reopened = createStageSelection(slot());
    expect((await reopened.initialize()).selectedModelId).toBe(id);
    expect((await reopened.resolve(id)).transform).toEqual(view(5));
    expect((await reopened.resolve(y.modelId)).transform).toEqual(view(4));
    expect((await b.resolve(id)).transform).toEqual(view(1.8));
  });

  it("accepts re-export but rejects package replacement or a different folder before attach", async () => {
    await writeExport();
    await legacy(slot().slotUserDataPath, 1.7);
    const stage = createStageSelection(slot());
    const id = (await stage.initialize()).selectedModelId!;
    const expected = await stage.resolve(id);
    await writeExport("pkg_x", 2);
    const loaded = await loadRuntimeExportDirectory(x);
    await assertStageModelMatches(expected, loaded);
    expect((await registry.register({ directoryPath: x, packageId: "pkg_x", modelName: "new" })).modelId).toBe(id);
    expect((await stage.resolve(id)).transform).toEqual(view(1.7));
    const y = await registerY();
    await expect(assertStageModelMatches(expected, { ...loaded, directoryPath: y.directoryPath })).rejects.toThrow();
    await writeExport("pkg_z");
    await expect(assertStageModelMatches(expected, await loadRuntimeExportDirectory(x))).rejects.toThrow();
    expect(stage.getSelectedModelId()).toBe(id);
  });

  it("keeps a missing export's view through an intervening selection, window save and restart", async () => {
    await legacy(slot().slotUserDataPath, 1.4);
    const stage = createStageSelection(slot());
    expect(await stage.initialize()).toMatchObject({
      selectedModelId: null, warningMessage: expect.any(String),
      pendingDirectoryPath: x, protectLegacyWindowState: false
    });
    const y = await stage.resolve((await registerY()).modelId);
    expect(y.transform).toEqual(createResetRuntimePlayerStageViewTransform());
    await stage.commitSelection(y);
    stage.updateTransform(y.modelId, view(7));
    await stage.flush();
    await new RuntimePlayerWindowStateStore({ userDataPath: slot().slotUserDataPath }).saveDocument({
      ...createEmptyRuntimePlayerWindowStateDocument(), stageView: { transform: view(7) }
    });
    const reopened = createStageSelection(slot());
    expect((await reopened.initialize()).pendingDirectoryPath).toBe(x);
    await writeExport();
    expect(await reopened.retry()).toMatchObject({ selectedModelId: y.modelId, warningMessage: null });
    const old = (await registry.read()).models.find(model => model.modelId !== y.modelId)!;
    expect((await reopened.resolve(old.modelId)).transform).toEqual(view(1.4));
    expect((await reopened.resolve(y.modelId)).transform).toEqual(view(7));
  });

  it.each([false, true])(
    "keeps a 2D migration separate from a 3D model with the same path and package ID (pinned: %s)",
    async pinned => {
      await legacy(slot().slotUserDataPath, 1.8);
      const stage = createStageSelection(slot());
      expect((await stage.initialize()).pendingDirectoryPath).toBe(x);
      await writeExport();
      const loaded = await loadRuntimeExportDirectory(x);
      const common = { directoryPath: x, packageId: "pkg_x" };
      const flat = await registry.register({ ...common, modelName: "X" });
      if (pinned) {
        const original = await stage.resolve(flat.modelId);
        await assertStageModelMatches(original, loaded);
        await stage.commitSelection(original);
      }
      const volume = await registry.register({ ...common, kind: "3d", modelName: "X 3D" });
      const selected = await stage.resolve(volume.modelId);
      expect(selected).toMatchObject({ kind: "3d", transform: createResetRuntimePlayerStageViewTransform() });
      await expect(assertStageModelMatches(selected, loaded)).rejects.toThrow("no longer matches");
      await stage.commitSelection(selected);
      stage.updateTransform(volume.modelId, view(3));
      await stage.flush();
      expect(JSON.parse(await readFile(file(), "utf8")).migration).toMatchObject({
        state: "pending", packageId: pinned ? "pkg_x" : null, transform: view(1.8)
      });

      const reopened = createStageSelection(slot());
      expect(await reopened.initialize()).toMatchObject({
        selectedModelId: volume.modelId, pendingDirectoryPath: null, warningMessage: null
      });
      expect(await reopened.resolve(flat.modelId)).toMatchObject({ kind: "2d", transform: view(1.8) });
      expect(await reopened.resolve(volume.modelId)).toMatchObject({ kind: "3d", transform: view(3) });
    }
  );

  it("keeps the last saved 2D selection and live 3D edits distinct until retry succeeds", async () => {
    await writeExport();
    await legacy(slot().slotUserDataPath, 1.4);
    const stage = createStageSelection(slot());
    const flatId = (await stage.initialize()).selectedModelId!;
    expect(stage.getSavedModelId()).toBe(flatId);
    const { modelId } = await registry.register({
      kind: "3d", directoryPath: x, packageId: "pkg_x", modelName: "X 3D"
    });
    const previous = await readFile(file(), "utf8");
    await writeFile(file(), "{");
    await expect(stage.commitSelection(await stage.resolve(modelId))).rejects.toThrow("changed on disk");
    expect(stage.getStatus()).toMatchObject({ selectedModelId: modelId, warningMessage: expect.any(String) });
    expect(stage.getSavedModelId()).toBe(flatId);
    stage.updateTransform(modelId, view(2.5));
    stage.updateTransform(flatId, view(9)); // late update from the previous model
    await expect(stage.flush()).rejects.toThrow("changed on disk");
    expect((await stage.resolve(modelId)).transform).toEqual(view(2.5));
    expect(stage.getSavedModelId()).toBe(flatId);
    expect(await readFile(file(), "utf8")).toBe("{");
    await writeFile(file(), previous);
    expect(await stage.retry()).toMatchObject({ selectedModelId: modelId, warningMessage: null });
    expect(stage.getSavedModelId()).toBe(modelId);
    const reopened = createStageSelection(slot());
    expect((await reopened.initialize()).selectedModelId).toBe(modelId);
    expect(reopened.getSavedModelId()).toBe(modelId);
    expect((await reopened.resolve(modelId)).transform).toEqual(view(2.5));
    expect((await reopened.resolve(flatId)).transform).toEqual(view(1.4));
  });

  it.each([null, view(2.6), createResetRuntimePlayerStageViewTransform()])(
    "recovers the original view on manual reopen before retry and respects an explicit edit (%j)",
    async adjustment => {
      await legacy(slot().slotUserDataPath, 1.8);
      const stage = createStageSelection(slot());
      expect((await stage.initialize()).pendingDirectoryPath).toBe(x);
      await writeExport();
      const loaded = await loadRuntimeExportDirectory(x);
      const { packageId, modelDisplayName } = loaded.payload.summary;
      const { modelId } = await registry.register({
        directoryPath: loaded.directoryPath, packageId, modelName: modelDisplayName
      });
      const selected = await stage.resolve(modelId);
      await assertStageModelMatches(selected, loaded);
      expect(selected.transform).toEqual(view(1.8));
      await stage.commitSelection(selected);
      if (adjustment) stage.updateTransform(modelId, adjustment);
      await stage.flush();
      expect(await stage.retry()).toMatchObject({ selectedModelId: modelId, warningMessage: null });
      const reopened = createStageSelection(slot());
      await reopened.initialize();
      expect((await reopened.resolve(modelId)).transform).toEqual(adjustment ?? view(1.8));
    }
  );

  it("pins the recovered package after manual open and never gives its view to a replacement", async () => {
    await legacy(slot().slotUserDataPath, 1.8);
    const stage = createStageSelection(slot());
    await stage.initialize();
    await writeExport();
    const original = await registry.register({ directoryPath: x, packageId: "pkg_x", modelName: "X" });
    const selected = await stage.resolve(original.modelId);
    await assertStageModelMatches(selected, await loadRuntimeExportDirectory(x));
    await stage.commitSelection(selected);
    await writeExport("pkg_replacement");
    const replacement = await registry.register({
      directoryPath: x, packageId: "pkg_replacement", modelName: "Replacement"
    });
    const reopened = createStageSelection(slot());
    expect((await reopened.initialize()).warningMessage).toBeTruthy();
    const next = await reopened.resolve(replacement.modelId);
    await assertStageModelMatches(next, await loadRuntimeExportDirectory(x));
    expect(next.transform).toEqual(createResetRuntimePlayerStageViewTransform());
    await reopened.commitSelection(next);
    await writeExport();
    expect((await reopened.retry()).selectedModelId).toBe(replacement.modelId);
    expect((await reopened.resolve(original.modelId)).transform).toEqual(view(1.8));
  });

  it.each([
    ["manual", true], ["manual", false], ["migration", true], ["migration", false]
  ] as const)(
    "retains the identity after a failed %s checkpoint (retry before another selection: %s)",
    async (mode, retryFirst) => {
      await legacy(slot().slotUserDataPath, 1.8);
      const stage = createStageSelection(slot());
      const backup = file() + ".backup";
      if (mode === "manual") {
        await stage.initialize();
        await writeExport();
        const original = await registry.register({ directoryPath: x, packageId: "pkg_x", modelName: "X" });
        const selected = await stage.resolve(original.modelId);
        await assertStageModelMatches(selected, await loadRuntimeExportDirectory(x));
        expect(selected.transform).toEqual(view(1.8));
        await rename(file(), backup);
        await expect(stage.commitSelection(selected)).rejects.toThrow("changed on disk");
      } else {
        await writeExport();
        vi.spyOn(loader, "loadRuntimeExportDirectory").mockImplementationOnce(async directory => {
          const loaded = await loadRuntimeExportDirectory(directory);
          await rename(file(), backup);
          return loaded;
        });
        await stage.initialize();
        expect((await registry.read()).models).toHaveLength(0);
      }
      expect(stage.getStatus().warningMessage).toBeTruthy();
      await rename(backup, file());
      await writeExport("pkg_replacement");
      const replacement = await registry.register({
        directoryPath: x, packageId: "pkg_replacement", modelName: "Replacement"
      });
      const next = await stage.resolve(replacement.modelId);
      await assertStageModelMatches(next, await loadRuntimeExportDirectory(x));
      expect(next.transform).toEqual(createResetRuntimePlayerStageViewTransform());
      if (retryFirst) {
        expect((await stage.retry()).warningMessage).toBeTruthy();
        expect((await stage.resolve(replacement.modelId)).transform).toEqual(createResetRuntimePlayerStageViewTransform());
      }
      await stage.commitSelection(next);
      stage.updateTransform(next.modelId, view(2.4));
      await stage.flush();
      expect(stage.getStatus().warningMessage).toBeTruthy();
      const reopened = createStageSelection(slot());
      expect((await reopened.initialize()).warningMessage).toBeTruthy();
      await writeExport();
      expect(await reopened.retry()).toMatchObject({ selectedModelId: next.modelId, warningMessage: null });
      const original = (await registry.read()).models.find(model => model.packageId === "pkg_x")!;
      const restored = createStageSelection(slot());
      expect((await restored.initialize()).warningMessage).toBeNull();
      expect((await restored.resolve(original.modelId)).transform).toEqual(view(1.8));
      expect((await restored.resolve(next.modelId)).transform).toEqual(view(2.4));
    }
  );

  it("reuses a committed registration after just one slot fails to save", async () => {
    await writeExport();
    await legacy(slot().slotUserDataPath, 2);
    await legacy(slot("b").slotUserDataPath, 3);
    const moved = file() + ".backup";
    const a = createStageSelection({
      ...slot(),
      registry: {
        ...registry,
        async registerLegacy(input, knownPackage) {
          const model = await registry.registerLegacy(input, knownPackage);
          await rename(file(), moved);
          return model;
        }
      }
    });
    expect(await a.initialize()).toMatchObject({ warningMessage: expect.any(String), selectedModelId: null });
    const b = createStageSelection(slot("b"));
    const id = (await b.initialize()).selectedModelId!;
    await rename(moved, file());
    await writeExport("pkg_other");
    const retry = createStageSelection(slot());
    expect((await retry.initialize()).warningMessage).toBeTruthy();
    await writeExport();
    expect(await retry.retry()).toMatchObject({ selectedModelId: id, warningMessage: null });
    expect((await registry.read()).models).toHaveLength(1);
    expect((await retry.resolve(id)).transform).toEqual(view(2));
    expect((await b.resolve(id)).transform).toEqual(view(3));
  });

  it.each(["startup", "window"])("protects a broken legacy %s document and re-reads after repair", async kind => {
    const userDataPath = slot().slotUserDataPath;
    await legacy(userDataPath, 2);
    const target = kind === "startup"
      ? new RuntimePlayerStartupStateStore({ userDataPath }).getStartupStateFilePath()
      : new RuntimePlayerWindowStateStore({ userDataPath }).getWindowStateFilePath();
    await writeFile(target, "{");
    const stage = createStageSelection(slot());
    expect(await stage.initialize()).toMatchObject({ warningMessage: expect.any(String), protectLegacyWindowState: true });
    expect(await readFile(target, "utf8")).toBe("{");
    await legacy(userDataPath, 2);
    await writeExport();
    expect(await stage.retry()).toMatchObject({ selectedModelId: expect.any(String), warningMessage: null });
  });

  describe.each(["startup", "window", "selection"])("manual open with a broken %s file", kind => {
    async function openDuringRepair() {
      const userDataPath = slot().slotUserDataPath;
      await writeExport();
      await new RuntimePlayerStartupStateStore({ userDataPath }).saveLastRuntimeExportDirectory(x);
      const original = { ...view(1.8), pan: { x: 12, y: -9 } };
      await new RuntimePlayerWindowStateStore({ userDataPath }).saveDocument({
        ...createEmptyRuntimePlayerWindowStateDocument(), stageView: { transform: original }
      });
      if (kind === "selection") await createStageSelection(slot()).initialize();
      const target = kind === "startup"
        ? new RuntimePlayerStartupStateStore({ userDataPath }).getStartupStateFilePath()
        : kind === "window"
          ? new RuntimePlayerWindowStateStore({ userDataPath }).getWindowStateFilePath()
          : file();
      const previous = await readFile(target, "utf8");
      await writeFile(target, "{");
      const stage = createStageSelection(slot());
      expect(await stage.initialize()).toMatchObject({ warningMessage: expect.any(String), protectLegacyWindowState: true });
      const loaded = await loadRuntimeExportDirectory(x);
      const { packageId, modelDisplayName } = loaded.payload.summary;
      const { modelId } = await registry.register({
        directoryPath: loaded.directoryPath, packageId, modelName: modelDisplayName
      });
      const selected = await stage.resolve(modelId);
      await assertStageModelMatches(selected, loaded);
      expect(selected.transform).toEqual(createResetRuntimePlayerStageViewTransform());
      const saving = stage.commitSelection(selected);
      if (kind === "selection") await expect(saving).rejects.toThrow();
      else await saving;
      return { stage, modelId, original, repair: () => writeFile(target, previous) };
    }

    it.each([null, view(2.6), createResetRuntimePlayerStageViewTransform()])(
      "restores the repaired view unless the user explicitly changed it (%j)",
      async adjustment => {
        const { stage, modelId, original, repair } = await openDuringRepair();
        if (adjustment) stage.updateTransform(modelId, adjustment);
        if (kind === "selection") await expect(stage.flush()).rejects.toThrow();
        else await stage.flush();
        await repair();
        expect(await stage.retry()).toMatchObject({ selectedModelId: modelId, warningMessage: null });
        expect((await stage.resolve(modelId)).transform).toEqual(adjustment ?? original);
        const reopened = createStageSelection(slot());
        expect((await reopened.initialize()).selectedModelId).toBe(modelId);
        expect((await reopened.resolve(modelId)).transform).toEqual(adjustment ?? original);
      }
    );

    it.each(kind === "selection" ? [null] : [null, createResetRuntimePlayerStageViewTransform()])(
      "distinguishes an untouched view from a reset after restarting before repair (%j)",
      async adjustment => {
        const { stage, modelId, original, repair } = await openDuringRepair();
        if (adjustment) {
          stage.updateTransform(modelId, adjustment);
          await stage.flush();
        }
        const reopened = createStageSelection(slot());
        expect((await reopened.initialize()).warningMessage).toBeTruthy();
        await repair();
        expect(await reopened.retry()).toMatchObject({ selectedModelId: modelId, warningMessage: null });
        expect((await reopened.resolve(modelId)).transform).toEqual(adjustment ?? original);
      }
    );

    it("retains X's repaired view and the new selection after opening X then Y", async () => {
      const { stage, modelId, original, repair } = await openDuringRepair();
      const y = await stage.resolve((await registerY()).modelId);
      const saving = stage.commitSelection(y);
      if (kind === "selection") await expect(saving).rejects.toThrow();
      else await saving;
      await repair();
      expect(await stage.retry()).toMatchObject({ selectedModelId: y.modelId, warningMessage: null });
      const reopened = createStageSelection(slot());
      expect((await reopened.initialize()).selectedModelId).toBe(y.modelId);
      expect((await reopened.resolve(modelId)).transform).toEqual(original);
      expect((await reopened.resolve(y.modelId)).transform).toEqual(createResetRuntimePlayerStageViewTransform());
    });
  });

  it.each([true, false])("detects an unfinished copy even after a marker is present (reported failure %s)", async failed => {
    const options = slot("tracking-default");
    await legacy(root, 2);
    await writeExport();
    await mkdir(path.join(options.slotUserDataPath, "startup-state"), { recursive: true });
    await adoptRuntimePlayerLegacyDefaults(options);
    const stage = createStageSelection({ ...options, legacyAdoptionFailed: failed });
    expect(await stage.initialize()).toMatchObject({ protectLegacyWindowState: true, warningMessage: expect.any(String) });
    const { selectedModelId } = await stage.retry();
    expect((await stage.resolve(selectedModelId!)).transform).toEqual(view(2));
  });

  it("does not combine an incomplete copy with a changed slot view", async () => {
    const options = slot("tracking-default");
    await legacy(root, 2);
    await writeExport();
    await new RuntimePlayerWindowStateStore({ userDataPath: options.slotUserDataPath }).saveDocument({
      ...createEmptyRuntimePlayerWindowStateDocument(), stageView: { transform: view(6) }
    });
    const stage = createStageSelection(options);
    await stage.initialize();
    expect(await stage.retry()).toMatchObject({ selectedModelId: null, protectLegacyWindowState: true });
    expect((await registry.read()).models).toHaveLength(0);
  });

  it.each([
    "{", '{"schemaVersion":2}',
    '{"schemaVersion":"runtime-player-stage-selection-v1","migration":{"state":"complete"},"selectedModelId":"a","framing":{"a":{}}}',
    '{"schemaVersion":"runtime-player-stage-selection-v1","migration":{"state":"complete"},"selectedModelId":"a","framing":{},"provisionalView":true}',
    '{"schemaVersion":"runtime-player-stage-selection-v1","migration":{"state":"unread"},"selectedModelId":"a","framing":{}}'
  ])(
    "never overwrites invalid slot data (%s)", async raw => {
      await mkdir(path.dirname(file()), { recursive: true });
      await writeFile(file(), raw);
      const stage = createStageSelection(slot());
      expect((await stage.initialize()).warningMessage).toBeTruthy();
      const y = await stage.resolve((await registerY()).modelId);
      await expect(stage.commitSelection(y)).rejects.toThrow();
      expect((await stage.retry()).warningMessage).toBeTruthy();
      expect(await readFile(file(), "utf8")).toBe(raw);
      await rename(file(), file() + ".backup");
      expect(await stage.retry()).toMatchObject({ selectedModelId: y.modelId, warningMessage: null });
    }
  );

  it("reports background save errors, keeps edits for retry and cleans temporary files", async () => {
    const stage = createStageSelection({ ...slot(), debounceMs: 1 });
    await stage.initialize();
    const y = await stage.resolve((await registerY()).modelId);
    await stage.commitSelection(y);
    const previous = await readFile(file(), "utf8");
    await writeFile(file(), "{");
    const listener = vi.fn();
    const unsubscribe = stage.subscribe(listener);
    stage.updateTransform(y.modelId, view(8));
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    unsubscribe();
    expect(stage.getStatus().warningMessage).toBeTruthy();
    await expect(stage.flush()).rejects.toThrow("changed on disk");
    expect(await readFile(file(), "utf8")).toBe("{");
    expect(await readdir(path.dirname(file()))).toEqual(["runtime-player.json"]);
    await writeFile(file(), previous);
    expect((await stage.retry()).warningMessage).toBeNull();
    const reopened = createStageSelection(slot());
    await reopened.initialize();
    expect((await reopened.resolve(y.modelId)).transform).toEqual(view(8));
  });
});
