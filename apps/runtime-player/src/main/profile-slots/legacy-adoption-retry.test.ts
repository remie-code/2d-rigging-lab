import { promises as fs } from "node:fs";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expect, it, onTestFinished, vi } from "vitest";

import { RuntimePlayerStartupStateStore } from "../startup-state/runtime-player-startup-state-store";
import { createEmptyRuntimePlayerWindowStateDocument } from "../window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "../window-state/window-state-store";
import { runtimePlayerLegacyAdoptionSlotName } from "./host-role";
import {
  adoptRuntimePlayerLegacyDefaults,
  readRuntimePlayerLegacyAdoptionMarker
} from "./legacy-adoption";
import { deriveRuntimePlayerSlotUserDataPath } from "./slot-paths";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, cp: vi.fn(actual.cp) };
});

it.each([
  { leaveDirectory: false, outcome: "recopies the absent store" },
  { leaveDirectory: true, outcome: "skips an incomplete store and still marks completion" }
])("on retry after an interrupted legacy copy, $outcome", async ({ leaveDirectory }) => {
  const defaultUserDataPath = await mkdtemp(path.join(os.tmpdir(), "player-adoption-"));
  onTestFinished(() => rm(defaultUserDataPath, { recursive: true, force: true }));
  const slotUserDataPath = deriveRuntimePlayerSlotUserDataPath({
    defaultUserDataPath,
    slotName: runtimePlayerLegacyAdoptionSlotName
  });
  const input = { defaultUserDataPath, slotUserDataPath };
  const legacy = { userDataPath: defaultUserDataPath };
  const slot = { userDataPath: slotUserDataPath };
  const originalView = createEmptyRuntimePlayerWindowStateDocument("2026-07-10T00:00:00.000Z");
  const exportPath = path.join(defaultUserDataPath, "export");
  await new RuntimePlayerWindowStateStore(legacy).saveDocument(originalView);
  await new RuntimePlayerStartupStateStore(legacy).saveLastRuntimeExportDirectory(exportPath);

  // Copy window-state normally, then interrupt startup-state before its file lands.
  vi.mocked(cp)
    .mockImplementationOnce(fs.cp)
    .mockImplementationOnce(async (_, destination) => {
      expect(destination).toBe(path.join(slotUserDataPath, "startup-state"));
      if (leaveDirectory) await mkdir(destination);
      throw new Error("interrupted startup-state copy");
    });
  await expect(adoptRuntimePlayerLegacyDefaults(input)).rejects.toThrow(
    "interrupted startup-state copy"
  );
  expect(await readRuntimePlayerLegacyAdoptionMarker(slotUserDataPath)).toBeNull();
  const copied = new RuntimePlayerWindowStateStore(slot);
  await expect(copied.getSnapshot()).resolves.toMatchObject({
    state: "loaded",
    document: originalView
  });
  const editedView = { ...originalView, stageEnvironment: { alwaysOnTop: true } };
  await copied.saveDocument(editedView);

  const result = await adoptRuntimePlayerLegacyDefaults(input);
  expect(result).toEqual({
    adopted: true,
    copiedEntries: leaveDirectory ? [] : ["startup-state"],
    skippedExistingEntries: leaveDirectory
      ? ["window-state", "startup-state"]
      : ["window-state"]
  });
  expect(await readRuntimePlayerLegacyAdoptionMarker(slotUserDataPath)).not.toBeNull();
  await expect(new RuntimePlayerStartupStateStore(slot).getSnapshot()).resolves.toMatchObject({
    state: leaveDirectory ? "missing" : "loaded",
    document: { lastRuntimeExportDirectory: leaveDirectory ? null : exportPath }
  });
  await expect(new RuntimePlayerWindowStateStore(slot).getSnapshot()).resolves.toMatchObject({
    state: "loaded",
    document: editedView
  });
  await expect(new RuntimePlayerWindowStateStore(legacy).getSnapshot()).resolves.toMatchObject({
    state: "loaded",
    document: originalView
  });
  await expect(new RuntimePlayerStartupStateStore(legacy).getSnapshot()).resolves.toMatchObject({
    state: "loaded", document: { lastRuntimeExportDirectory: exportPath }
  });
});
