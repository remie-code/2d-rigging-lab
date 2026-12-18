import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { assert, expect, it, onTestFinished } from "vitest";

import { RuntimePlayerStartupStateStore } from "../startup-state/runtime-player-startup-state-store";
import { createEmptyRuntimePlayerWindowStateDocument } from "../window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "../window-state/window-state-store";
import { runtimePlayerDefaultSlotNames } from "./host-role";
import { acquireRuntimePlayerSlotLock } from "./slot-lock";
import { deriveRuntimePlayerSlotUserDataPath } from "./slot-paths";

function openStores(userDataPath: string) {
  return {
    startup: new RuntimePlayerStartupStateStore({ userDataPath }),
    window: new RuntimePlayerWindowStateStore({ userDataPath })
  };
}

it("keeps one last Export and one independent view per concurrently held slot", async () => {
  const defaultUserDataPath = await mkdtemp(path.join(os.tmpdir(), "player-slots-"));
  onTestFinished(() => rm(defaultUserDataPath, { recursive: true, force: true }));
  const tracking = deriveRuntimePlayerSlotUserDataPath({
    defaultUserDataPath,
    slotName: runtimePlayerDefaultSlotNames.trackingHost
  });
  const autonomous = deriveRuntimePlayerSlotUserDataPath({
    defaultUserDataPath,
    slotName: runtimePlayerDefaultSlotNames.autonomousHost
  });
  const first = acquireRuntimePlayerSlotLock({
    slotUserDataPath: tracking, pid: 1001, isProcessAlive: () => true
  });
  const second = acquireRuntimePlayerSlotLock({
    slotUserDataPath: autonomous, pid: 1002, isProcessAlive: () => true
  });
  assert(first.ok && second.ok);

  const original = path.join(defaultUserDataPath, "export-a");
  const replacement = path.join(defaultUserDataPath, "export-b");
  const defaultState = createEmptyRuntimePlayerWindowStateDocument();
  const trackingView = {
    transform: { ...defaultState.stageView.transform, zoomScale: 1.2, pan: { x: 8, y: -20 } }
  };
  const autonomousView = {
    transform: { ...defaultState.stageView.transform, zoomScale: 1.6, pan: { x: -4, y: 10 } }
  };
  const a = openStores(tracking);
  const b = openStores(autonomous);
  try {
    await Promise.all([
      a.startup.saveLastRuntimeExportDirectory(original),
      b.startup.saveLastRuntimeExportDirectory(original),
      a.window.saveDocument({ ...defaultState, stageView: trackingView }),
      b.window.saveDocument({ ...defaultState, stageView: autonomousView })
    ]);
    // The current two files have no common model key. Changing only the
    // last Export leaves the slot's previous view in place.
    await a.startup.saveLastRuntimeExportDirectory(replacement);
  } finally {
    first.lock.release();
    second.lock.release();
  }

  const reopenedA = openStores(tracking);
  const reopenedB = openStores(autonomous);
  await expect(reopenedA.startup.getSnapshot()).resolves.toMatchObject({
    state: "loaded", document: { lastRuntimeExportDirectory: replacement }
  });
  await expect(reopenedB.startup.getSnapshot()).resolves.toMatchObject({
    state: "loaded", document: { lastRuntimeExportDirectory: original }
  });
  await expect(reopenedA.window.getSnapshot()).resolves.toMatchObject({
    state: "loaded", document: { stageView: trackingView }
  });
  await expect(reopenedB.window.getSnapshot()).resolves.toMatchObject({
    state: "loaded", document: { stageView: autonomousView }
  });
});
