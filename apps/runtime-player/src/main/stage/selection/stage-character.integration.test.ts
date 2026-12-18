import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { characterBridgeChannels } from "../../../preload/character-bridge-channels";
import { runtimeExportBridgeChannels } from "../../../preload/runtime-export-bridge-channels";
import { stageViewBridgeChannels } from "../../../preload/stage-view-bridge-channels";
import { RuntimePlayerBrowserSourceConfigStore } from "../../broadcast-source/browser-source-config-store";
import { createTemporaryDefaultInputProfile } from "../../controllers/tracking/input-profiles/input-profile-defaults";
import { InputProfileStore } from "../../controllers/tracking/input-profiles/input-profile-store";
import { PhysiologyProfileStore } from "../../physiology-profiles/physiology-profile-store";
import { RuntimePlayerStartupStateStore } from "../../startup-state/runtime-player-startup-state-store";
import {
  createEmptyRuntimePlayerWindowStateDocument,
  createResetRuntimePlayerStageViewTransform
} from "../../window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "../../window-state/window-state-store";
import { createStageFramingStore } from "../framing/stage-framing-store";
import { closeStages, isolateStages, launchStage } from "./stage-character.test-support";
import { writeStageExport } from "./stage-export.test-support";

let root: string;
let x: string;
let y: string;
let tracking: string;
const reset = createResetRuntimePlayerStageViewTransform();
const view = (zoomScale: number) => ({ ...reset, zoomScale, pan: { x: 12, y: -9 } });
const applyView = stageViewBridgeChannels.applyViewTransformRequested;
const controlBounds = { x: 38, y: 57, width: 890, height: 645 };
const stageBounds = { x: 9, y: 7, width: 480, height: 720 };
const motion = { ...createEmptyRuntimePlayerWindowStateDocument().stageMotion.settings, enabled: true, reaction: 11 };

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "stage-character-"));
  x = path.join(root, "X");
  y = path.join(root, "Y");
  tracking = path.join(root, "slots", "tracking-default");
  isolateStages();
});

afterEach(async () => {
  await closeStages();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function writeLegacy(userDataPath: string, directory: string | null = x) {
  const startup = new RuntimePlayerStartupStateStore({ userDataPath });
  const window = new RuntimePlayerWindowStateStore({ userDataPath });
  if (directory !== null) await startup.saveLastRuntimeExportDirectory(directory);
  await window.saveDocument({
    ...createEmptyRuntimePlayerWindowStateDocument(),
    windows: { control: { bounds: controlBounds }, stage: { bounds: stageBounds } },
    stageEnvironment: { alwaysOnTop: true },
    stageMotion: { settings: motion },
    stageView: { transform: view(1.8) }
  });
  return { startup: startup.getStartupStateFilePath(), window: window.getWindowStateFilePath() };
}

async function expectWindowRestored() {
  const saved = await new RuntimePlayerWindowStateStore({ userDataPath: tracking }).getSnapshot();
  expect(saved.document).toMatchObject({
    windows: { control: { bounds: controlBounds }, stage: { bounds: stageBounds } },
    stageEnvironment: { alwaysOnTop: true },
    stageMotion: { settings: motion }
  });
  const restarted = await launchStage(root);
  expect(restarted.previewBounds()).toEqual(stageBounds);
  expect(await restarted.state()).toMatchObject({
    capture: { alwaysOnTopEnabled: true }, stageMotion: { settings: motion }
  });
}

describe("Stage character lifecycle through Control and preview IPC", () => {
  it("retains the pending edit across a failed profile flush and rejects writes during the exchange", async () => {
    await writeStageExport(x);
    await writeStageExport(y, "pkg_y");
    const stage = await launchStage(root, "autonomousHost");
    const first = await stage.register(x, "X");
    const second = await stage.register(y, "Y");
    await stage.select(first);
    const { runtimeExport } = await stage.physiology();
    expect(await stage.gaze(0.9, runtimeExport)).toMatchObject({ result: "ok" });
    let failure: unknown;
    const save = vi.spyOn(PhysiologyProfileStore.prototype, "saveProfile").mockImplementationOnce(async () => {
      try { await stage.gaze(0.1, runtimeExport); } catch (error) { failure = error; }
      throw new Error("read-only");
    });
    expect(await stage.select(second)).toMatchObject({ result: "error", message: expect.stringContaining("保存") });
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("切替中");
    expect((await stage.read()).status.displayedModelId).toBe(first);
    expect((await stage.physiology()).sections.find(s => s.section === "gaze")?.tones.dwell).toBe(0.9);
    expect((await stage.retry()).displayedModelId).toBe(second);
    expect(save).toHaveBeenCalledTimes(2);
    await stage.select(first);
    const restored = await stage.physiology();
    expect(restored.sections.find(s => s.section === "gaze")?.tones.dwell).toBe(0.9);
    expect(await stage.gaze(0.1, restored.runtimeExport)).toMatchObject({ result: "ok" });
  });

  it("keeps saved selection and recent history for retry when registry publication fails after stop", async () => {
    await writeStageExport(x);
    const stage = await launchStage(root);
    const modelId = await stage.register(x, "X");
    await stage.select(modelId);
    await stage.adjust(view(2));
    const blocked = path.join(root, "character-registry.json.tmp");
    await mkdir(blocked);
    expect(await stage.edit({ action: "removeModel", modelId, stopModelId: modelId, expectedRevision: 1 }))
      .toMatchObject({ result: "error" });
    expect(await stage.read()).toMatchObject({
      list: { models: [{ modelId }] }, status: { savedModelId: modelId, recent: [{ modelId }] }
    });
    await rmdir(blocked);
    expect((await stage.retry()).displayedModelId).toBe(modelId);
    expect(await stage.view()).toEqual(view(2));
  });
  it("retains the registration when saving the slot fails during explicit removal", async () => {
    await writeStageExport(x);
    const stage = await launchStage(root);
    const modelId = await stage.register(x, "X");
    await stage.select(modelId);
    const file = path.join(stage.slot, "stage-selection", "runtime-player.json");
    const original = await readFile(file);
    await writeFile(file, "{");
    const request = { action: "removeModel" as const, expectedRevision: 1, modelId, stopModelId: modelId };
    expect(await stage.edit(request)).toMatchObject({ result: "error" });
    expect(await stage.read()).toMatchObject({
      list: { models: [{ modelId }] }, status: { warningMessage: expect.any(String) }
    });
    expect(await readFile(file, "utf8")).toBe("{");
    await writeFile(file, original);
    expect((await stage.retry()).displayedModelId).toBe(modelId);
    expect(await stage.edit(request)).toEqual({ result: "saved", id: modelId });
  });
  it("checks both Stages before stopping the last displayed character and never resurrects it", async () => {
    await writeStageExport(x);
    await writeLegacy(root);
    const a = await launchStage(root);
    await a.restore();
    const b = await launchStage(root, "autonomousHost");
    const list = (await a.read()).list!;
    const { characterId, modelId } = list.models[0]!;
    expect(await b.select(modelId)).toEqual({ result: "loaded" });
    const remove = { action: "removeCharacter" as const, characterId, expectedRevision: list.revision! };
    expect(await a.edit({ ...remove, stopModelId: modelId })).toMatchObject({ result: "error" });
    expect((await a.read()).status.displayedModelId).toBe(modelId);
    expect((await b.read()).status.displayedModelId).toBe(modelId);
    await b.quit();
    expect(await a.edit(remove)).toMatchObject({ result: "error" });
    expect(await a.edit({ ...remove, stopModelId: modelId })).toEqual({ result: "saved", id: characterId });
    expect(await a.payload()).toBeNull();
    expect((await a.read()).status).toMatchObject({ displayedModelId: null, savedModelId: null, recent: [] });
    await a.quit();
    for (const role of ["trackingHost", "autonomousHost"] as const) {
      const next = await launchStage(root, role);
      await next.restore();
      await next.retry();
      expect(await next.read()).toMatchObject({
        list: { characters: [], models: [] }, status: { selectedModelId: null, displayedModelId: null }
      });
      await next.quit();
    }
    const explicit = await launchStage(root);
    expect(await explicit.register(x, "Reopened")).not.toBe(modelId);
  });

  it("repairs a missing reference while keeping the registration and its framing", async () => {
    await writeStageExport(x);
    const stage = await launchStage(root);
    const modelId = await stage.register(x, "X");
    await stage.select(modelId);
    await stage.adjust(view(2));
    await stage.quit();
    await rm(x, { recursive: true });
    await writeStageExport(y, "different");
    const next = await launchStage(root);
    await next.restore();
    const request = { action: "relocate" as const, expectedRevision: 1, modelId };
    expect(await next.edit(request, y)).toMatchObject({ result: "error" });
    await writeStageExport(y);
    expect(await next.edit(request, y)).toEqual({ result: "saved", id: modelId });
    expect((await next.retry()).displayedModelId).toBe(modelId);
    expect(await next.view()).toEqual(view(2));
  });
  it("adopts the old profile, exchanges models, drains the last view on quit and restores by ID", async () => {
    await writeStageExport(x);
    await writeStageExport(y, "pkg_y");
    const { startup, window } = await writeLegacy(root);
    const input = new InputProfileStore({ userDataPath: root });
    await input.saveProfile({
      ...createTemporaryDefaultInputProfile(), profileId: "profile_desk", displayName: "Desk"
    });
    const browser = new RuntimePlayerBrowserSourceConfigStore({
      userDataPath: root, createPreferredPort: () => 39127, createToken: () => "synthetic-browser-token-12345"
    });
    await browser.getOrCreateConfig();
    const originals = new Map<string, string>();
    for (const file of [startup, window, input.getProfileFilePath(), browser.getConfigFilePath()]) {
      originals.set(file, await readFile(file, "utf8"));
    }

    const stage = await launchStage(root);
    expect(await stage.restore()).toMatchObject({ result: "loaded" });
    expect(await stage.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
    expect(await stage.view()).toEqual(view(1.8));
    const xId = (await stage.read()).status.selectedModelId!;
    expect(xId).toEqual(expect.any(String));
    const yId = await stage.register(y, "Y");
    expect((await stage.read()).status.selectedModelId).toBe(xId);
    await stage.adjust(view(2));
    stage.previewSend.mockClear();
    expect(await stage.select(yId)).toEqual({ result: "loaded" });
    expect(await stage.view()).toEqual(reset);
    expect(stage.previewSend).toHaveBeenCalledWith(applyView, reset);
    await stage.adjust(view(3));
    stage.previewSend.mockClear();
    expect(await stage.open(x)).toMatchObject({ result: "loaded" });
    expect(stage.previewSend).toHaveBeenCalledWith(applyView, view(2));
    expect(await stage.view()).toEqual(view(2));
    expect((await stage.read()).list?.models).toHaveLength(2);
    expect(await stage.select(yId)).toEqual({ result: "loaded" });
    expect(await stage.view()).toEqual(view(3));
    await stage.adjust(view(4));
    await stage.quit();

    const saved = await createStageFramingStore(tracking).read();
    expect(saved.selectedModelId).toBe(yId);
    expect(saved.framing.get(xId)).toEqual(view(2));
    expect(saved.framing.get(yId)).toEqual(view(4));
    const next = await launchStage(root);
    expect(await next.restore()).toMatchObject({ result: "loaded" });
    expect(await next.payload()).toMatchObject({ summary: { packageId: "pkg_y" } });
    expect(await next.view()).toEqual(view(4));
    expect((await next.read()).status).toMatchObject({ selectedModelId: yId, warningMessage: null });
    await next.quit();
    for (const [file, bytes] of originals) {
      expect(await readFile(file, "utf8")).toBe(bytes);
      if (file !== window) {
        expect(await readFile(path.join(tracking, path.relative(root, file)), "utf8")).toBe(bytes);
      }
    }
  });

  it("shares concurrent registrations but restores independent selections and views for both roles", async () => {
    await Promise.all([writeStageExport(x), writeStageExport(y, "pkg_y")]);
    const [a, b] = await Promise.all([launchStage(root), launchStage(root, "autonomousHost")]);
    const [xId, yId] = await Promise.all([a.register(x, "X"), b.register(y, "Y")]);
    expect(xId).not.toBe(yId);
    const list = (await a.read()).list;
    expect(list?.models).toHaveLength(2);
    expect((await b.read()).list).toEqual(list);
    expect(await Promise.all([a.select(xId), b.select(xId)])).toEqual([{ result: "loaded" }, { result: "loaded" }]);
    await Promise.all([a.adjust(view(2)), b.adjust(view(3))]);
    expect(await a.select(yId)).toEqual({ result: "loaded" });
    await a.adjust(view(4));
    await a.quit();
    expect((await b.read()).status.selectedModelId).toBe(xId);
    expect(await b.view()).toEqual(view(3));
    await b.quit();

    const [first, second] = await Promise.all([launchStage(root), launchStage(root, "autonomousHost")]);
    await Promise.all([first.restore(), second.restore()]);
    expect(await first.payload()).toMatchObject({ summary: { packageId: "pkg_y" } });
    expect(await first.view()).toEqual(view(4));
    expect(await second.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
    expect(await second.view()).toEqual(view(3));
    expect(await first.select(xId)).toEqual({ result: "loaded" });
    expect(await first.view()).toEqual(view(2));
    expect(await second.view()).toEqual(view(3));
  });

  it("keeps the displayed model on a failed slot write, warns Control and retries without disturbing its peer", async () => {
    await writeStageExport(x);
    const a = await launchStage(root);
    const b = await launchStage(root, "autonomousHost");
    const id = await a.register(x, "X");
    const file = path.join(a.slot, "stage-selection", "runtime-player.json");
    const previous = await readFile(file, "utf8");
    await writeFile(file, "{"); // Another writer damaged only the tracking slot.
    expect(await a.select(id)).toEqual({ result: "loaded" });
    expect(await a.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
    const warning = { selectedModelId: id, warningMessage: expect.any(String) };
    expect((await a.read()).status).toMatchObject(warning);
    expect(a.controlSend).toHaveBeenCalledWith(characterBridgeChannels.statusChanged, expect.objectContaining(warning));
    await a.adjust(view(2));
    expect(await b.select(id)).toEqual({ result: "loaded" });
    expect((await b.read()).status).toMatchObject({ selectedModelId: id, warningMessage: null });
    await b.adjust(view(3));
    await b.quit();
    expect((await createStageFramingStore(b.slot).read()).framing.get(id)).toEqual(view(3));
    expect(await a.retry()).toMatchObject(warning);
    expect(await readFile(file, "utf8")).toBe("{");

    await writeFile(file, previous);
    expect(await a.retry()).toMatchObject({ selectedModelId: id, warningMessage: null });
    expect((await createStageFramingStore(a.slot).read()).framing.get(id)).toEqual(view(2));
    expect((await a.read()).list?.models).toHaveLength(1);
    await a.quit();
    const next = await launchStage(root);
    expect(await next.restore()).toMatchObject({ result: "loaded" });
    expect(await next.view()).toEqual(view(2));
  });

  it("keeps manual Open usable when registration fails and saves the new view only to the new ID", async () => {
    await writeStageExport(x);
    await writeStageExport(y, "pkg_y");
    const stage = await launchStage(root);
    const xId = await stage.register(x, "X");
    expect(await stage.select(xId)).toEqual({ result: "loaded" });
    await stage.adjust(view(2));
    const blocked = path.join(root, "character-registry.json.tmp");
    await mkdir(blocked);
    expect(await stage.open(y)).toMatchObject({ result: "loaded" });
    expect(await stage.payload()).toMatchObject({ summary: { packageId: "pkg_y" } });
    expect((await stage.read()).status).toMatchObject({ selectedModelId: null, warningMessage: expect.any(String) });
    await stage.adjust(view(3));
    await rmdir(blocked);
    const retry = await stage.retry();
    expect(retry).toMatchObject({ selectedModelId: expect.any(String), warningMessage: null });
    expect(retry.selectedModelId).not.toBe(xId);
    await stage.quit();
    const document = await createStageFramingStore(tracking).read();
    expect(document.framing.get(xId)).toEqual(view(2));
    expect(document.framing.get(retry.selectedModelId!)).toEqual(view(3));
  });

  it("rejects a replacement package before preview delivery but restores a new revision of the original", async () => {
    await writeStageExport(x);
    const stage = await launchStage(root);
    const id = await stage.register(x, "X");
    expect(await stage.select(id)).toEqual({ result: "loaded" });
    await stage.adjust(view(2));
    await stage.quit();
    await writeStageExport(x, "pkg_replacement");
    const next = await launchStage(root);
    expect(await next.restore()).toMatchObject({ result: "error" });
    expect(await next.payload()).toBeNull();
    expect(next.previewSend).not.toHaveBeenCalledWith(runtimeExportBridgeChannels.loadedPayload, expect.anything());
    await writeStageExport(x, "pkg_x", 2);
    expect(await next.retry()).toMatchObject({ selectedModelId: id, warningMessage: null });
    expect(await next.payload()).toMatchObject({ summary: { packageId: "pkg_x", packageRevision: 2 } });
    expect(await next.view()).toEqual(view(2));
  });

  it("retries the failed manual folder without reviving the previously saved character", async () => {
    await writeStageExport(x);
    await writeStageExport(y, "pkg_y");
    const stage = await launchStage(root);
    const xId = await stage.register(x, "X");
    expect(await stage.select(xId)).toEqual({ result: "loaded" });
    await stage.adjust(view(2));
    await writeFile(path.join(y, "runtime-export.json"), "{");
    stage.previewSend.mockClear();
    expect(await stage.open(y)).toMatchObject({ result: "error" });
    expect(await stage.retry()).toMatchObject({
      displayedModelId: null, savedModelId: xId, errorMessage: expect.any(String)
    });
    expect(await stage.payload()).toBeNull();
    expect(stage.previewSend).not.toHaveBeenCalledWith(runtimeExportBridgeChannels.loadedPayload, expect.anything());
    expect((await createStageFramingStore(stage.slot).read()).selectedModelId).toBe(xId);
    await writeStageExport(y, "pkg_y");
    const recovered = await stage.retry();
    expect(recovered).toMatchObject({ displayedModelId: expect.any(String), errorMessage: null });
    expect(recovered.displayedModelId).not.toBe(xId);
    expect(recovered.savedModelId).toBe(recovered.displayedModelId);
    expect(await stage.payload()).toMatchObject({ summary: { packageId: "pkg_y" } });
    expect(await stage.view()).toEqual(reset);
    expect(await stage.select(xId)).toEqual({ result: "loaded" });
    expect(await stage.view()).toEqual(view(2));
  });

  it("recovers a missing export without switching away from a later manual choice", async () => {
    await writeLegacy(root);
    await writeStageExport(y, "pkg_y");
    const stage = await launchStage(root);
    expect(await stage.restore()).toMatchObject({ result: "error" });
    expect(await stage.payload()).toBeNull();
    expect((await stage.read()).status).toMatchObject({ selectedModelId: null, warningMessage: expect.any(String) });
    expect(await stage.open(y)).toMatchObject({ result: "loaded" });
    const yId = (await stage.read()).status.selectedModelId;
    expect(yId).toEqual(expect.any(String));
    expect(await stage.view()).toEqual(reset);
    await stage.adjust(view(3));
    await stage.quit();

    const next = await launchStage(root);
    expect(await next.restore()).toMatchObject({ result: "loaded" });
    await writeStageExport(x);
    next.previewSend.mockClear();
    expect(await next.retry()).toMatchObject({ selectedModelId: yId, warningMessage: null });
    expect(await next.payload()).toMatchObject({ summary: { packageId: "pkg_y" } });
    expect(await next.view()).toEqual(view(3));
    expect(next.previewSend).not.toHaveBeenCalledWith(applyView, expect.anything());
    const models = (await next.read()).list!.models;
    expect(models).toHaveLength(2);
    const xId = models.find(model => model.modelId !== yId)!.modelId;
    expect(await next.select(xId)).toEqual({ result: "loaded" });
    expect(await next.view()).toEqual(view(1.8));
    expect(next.previewSend).toHaveBeenCalledWith(applyView, view(1.8));
  });

  it.each(["startup", "window"] as const)("protects a corrupt legacy %s across quit and retries after repair", async kind => {
    await writeStageExport(x);
    const files = await writeLegacy(tracking);
    const intact = await readFile(files[kind], "utf8");
    await writeFile(files[kind], "{");
    const before = await readFile(files.window, "utf8");
    const stage = await launchStage(root);
    expect(await stage.restore()).toMatchObject({ result: "error" });
    expect((await stage.read()).status.warningMessage).toBeTruthy();
    await stage.adjust(view(4));
    await stage.quit();
    expect(await readFile(files[kind], "utf8")).toBe("{");
    expect(await readFile(files.window, "utf8")).toBe(before);

    const next = await launchStage(root);
    expect(await next.restore()).toMatchObject({ result: "error" });
    await writeFile(files[kind], intact);
    expect(await next.retry()).toMatchObject({ selectedModelId: expect.any(String), warningMessage: null });
    expect(await next.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
    expect(await next.view()).toEqual(view(1.8));
    await next.quit();
    await expectWindowRestored();
  });

  it.each([
    ["startup", false], ["window", false], ["selection", false], ["window", true]
  ] as const)(
    "recovers a manual Open after repairing %s, respecting an explicit reset (%s)",
    async (kind, resetBeforeRetry) => {
      await writeStageExport(x);
      const files = await writeLegacy(tracking);
      if (kind === "selection") {
        const original = await launchStage(root);
        expect(await original.restore()).toMatchObject({ result: "loaded" });
        await original.quit();
      }
      const file = kind === "selection"
        ? path.join(tracking, "stage-selection", "runtime-player.json")
        : files[kind];
      const intact = await readFile(file, "utf8");
      await writeFile(file, "{");
      const stage = await launchStage(root);
      expect(await stage.restore()).toMatchObject({ result: "error" });
      expect(await stage.open(x)).toMatchObject({ result: "loaded" });
      const id = (await stage.read()).status.selectedModelId;
      expect(id).toEqual(expect.any(String));
      expect(await readFile(file, "utf8")).toBe("{");
      expect(await stage.view()).toEqual(reset);
      if (resetBeforeRetry) await stage.resetView();
      stage.previewSend.mockClear();
      await writeFile(file, intact);
      expect(await stage.retry()).toMatchObject({ selectedModelId: id, warningMessage: null });
      const expected = resetBeforeRetry ? reset : view(1.8);
      expect(await stage.view()).toEqual(expected);
      if (resetBeforeRetry) {
        expect(stage.previewSend).not.toHaveBeenCalledWith(applyView, view(1.8));
      } else {
        expect(stage.previewSend).toHaveBeenCalledWith(applyView, expected);
      }
      await stage.quit();
      const next = await launchStage(root);
      expect(await next.restore()).toMatchObject({ result: "loaded" });
      expect(await next.view()).toEqual(expected);
      expect((await next.read()).status.selectedModelId).toBe(id);
    }
  );

  it("restores the repaired window even without an export history", async () => {
    const files = await writeLegacy(tracking, null);
    const intact = await readFile(files.window, "utf8");
    await writeFile(files.window, "{");
    const stage = await launchStage(root);
    expect(await stage.restore()).toMatchObject({ result: "error" });
    await writeFile(files.window, intact);
    expect(await stage.retry()).toMatchObject({ selectedModelId: null, warningMessage: null });
    expect(await stage.payload()).toBeNull();
    await stage.quit();
    await expectWindowRestored();
  });

  it("merges repaired window settings without undoing explicit changes made while waiting for retry", async () => {
    await writeStageExport(x);
    const files = await writeLegacy(tracking);
    const intact = await readFile(files.window, "utf8");
    await writeFile(files.window, "{");
    const stage = await launchStage(root);
    expect(await stage.restore()).toMatchObject({ result: "error" });
    const moved = { ...stageBounds, x: 241 };
    stage.movePreview(moved);
    await stage.alwaysOnTop(true);
    await stage.alwaysOnTop(false);
    await stage.setReaction(18);
    await writeFile(files.window, intact);
    expect((await stage.retry()).warningMessage).toBeNull();
    await stage.quit();
    const saved = await new RuntimePlayerWindowStateStore({ userDataPath: tracking }).getSnapshot();
    expect(saved.document).toMatchObject({
      windows: { control: { bounds: controlBounds }, stage: { bounds: moved } },
      stageEnvironment: { alwaysOnTop: false },
      stageMotion: { settings: { ...motion, reaction: 18 } }
    });
  });

  it.each(["startup-state", "window-state"])("recovers an incomplete %s copy from the original pair on retry", async missing => {
    await writeStageExport(x);
    const original = await writeLegacy(root);
    const originalStartup = await readFile(original.startup, "utf8");
    const originalWindow = await readFile(original.window, "utf8");
    await mkdir(path.join(tracking, missing), { recursive: true });
    const stage = await launchStage(root);
    expect(await stage.restore()).toMatchObject({ result: "error" });
    expect((await stage.read()).status.warningMessage).toBeTruthy();
    await stage.quit();
    const copiedWindow = new RuntimePlayerWindowStateStore({ userDataPath: tracking }).getWindowStateFilePath();
    if (missing === "window-state") {
      await expect(readFile(copiedWindow, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } else {
      expect(await readFile(copiedWindow, "utf8")).toBe(originalWindow);
    }
    const next = await launchStage(root);
    expect(await next.retry()).toMatchObject({ selectedModelId: expect.any(String), warningMessage: null });
    expect(await next.payload()).toMatchObject({ summary: { packageId: "pkg_x" } });
    expect(await next.view()).toEqual(view(1.8));
    await next.quit();
    await expectWindowRestored();
    expect(await readFile(original.startup, "utf8")).toBe(originalStartup);
    expect(await readFile(original.window, "utf8")).toBe(originalWindow);
  });
});
