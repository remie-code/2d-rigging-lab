import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  RuntimePlayerStageViewTransform,
  RuntimePlayerWindowBounds
} from "../../preload/runtime-player-bridge-contract";
import { RuntimePlayerWindowStateController } from "./window-state-controller";
import {
  createEmptyRuntimePlayerWindowStateDocument,
  type RuntimePlayerWindowStateDocument
} from "./window-state-document";
import { runtimePlayerDefaultStageMotionSettings } from "./window-state-stage-motion-settings";
import {
  RuntimePlayerWindowStateStore,
  type RuntimePlayerWindowStateStoreSnapshot
} from "./window-state-store";

describe("RuntimePlayerWindowStateController", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps unreadable settings intact until manual retry, merging only user changes into a fresh read", async () => {
    const invalid = {
      document: createEmptyRuntimePlayerWindowStateDocument(),
      state: "read-failed", warningMessages: ["read error"]
    } as const;
    const store = new RuntimePlayerWindowStateStore({ windowStateFilePath: "fixture.json" });
    const save = vi.spyOn(store, "saveDocument").mockResolvedValue(repairedSnapshot());
    const reload = vi.spyOn(RuntimePlayerWindowStateStore.prototype, "getSnapshot")
      .mockResolvedValueOnce(invalid).mockResolvedValueOnce(repairedSnapshot());
    const controller = new RuntimePlayerWindowStateController({ store, snapshot: invalid, debounceMs: 0 });
    expect(controller.getPersistenceSnapshot()).toMatchObject({ readFailed: true, status: "save-failed" });
    controller.updateWindowBounds("stage", { x: 0, y: 0, width: 640, height: 480 }, "initial");
    controller.updateStageMotionSettings({ reaction: 4 });
    await controller.flush();
    expect(reload).not.toHaveBeenCalled();
    await controller.retrySave();
    expect(save).not.toHaveBeenCalled();
    expect(controller.getPersistenceSnapshot()).toMatchObject({ readFailed: true, status: "save-failed" });
    const retry = controller.retrySave();
    controller.updateStageAlwaysOnTop(false);
    await controller.finish();
    await retry;
    expect(reload).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      ...repairedSnapshot().document, updatedAtIso: expect.any(String),
      stageEnvironment: { alwaysOnTop: false },
      stageMotion: { settings: { ...repairedSnapshot().document.stageMotion.settings, reaction: 4 } }
    });
    expect(controller.getPersistenceSnapshot()).toMatchObject({ status: "saved", warningMessages: [] });
  });

  it("does not use window retry to bypass the protected legacy import or overwrite the file at shutdown", async () => {
    const store = new RuntimePlayerWindowStateStore({ windowStateFilePath: "fixture.json" });
    const save = vi.spyOn(store, "saveDocument").mockResolvedValue(repairedSnapshot());
    const reload = vi.spyOn(RuntimePlayerWindowStateStore.prototype, "getSnapshot").mockResolvedValue(repairedSnapshot());
    const controller = new RuntimePlayerWindowStateController({
      store, snapshot: { ...repairedSnapshot(), state: "read-failed" }, protectLegacyWindowState: () => true
    });
    await controller.retrySave();
    await controller.finish();
    expect(reload).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each([true, false])("an older write (success %s) cannot finish a newer pending edit", async success => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const save = vi.fn().mockImplementationOnce(async () => {
      await gate;
      if (!success) throw new Error("stale write");
    }).mockRejectedValueOnce(new Error("disk full")).mockResolvedValueOnce(undefined);
    const { controller } = createController({ saveDocument: save });
    const first = controller.flush();
    await Promise.resolve();
    controller.updateStageAlwaysOnTop(true);
    release();
    await first;
    expect(controller.getPersistenceSnapshot()).toMatchObject({ status: "saving", warningMessages: [] });
    await controller.flush();
    expect(controller.getPersistenceSnapshot().status).toBe("save-failed");
    await controller.retrySave();
    expect(controller.getPersistenceSnapshot()).toMatchObject({ status: "saved", warningMessages: [] });
    expect(save).toHaveBeenLastCalledWith(controller.getDocument());
  });

  it("collapses repeated updates into one debounced save with the latest state", async () => {
    vi.useFakeTimers();
    const { controller, saveDocument } = createController({
      debounceMs: 100,
      nowIso: createSequentialNowIso([
        "2026-06-23T00:00:01.000Z",
        "2026-06-23T00:00:02.000Z",
        "2026-06-23T00:00:03.000Z"
      ])
    });
    const latestTransform = createTransform({
      zoomScale: 1.5,
      pan: { x: -40, y: 72 }
    });

    controller.updateWindowBounds("control", {
      x: 10.2,
      y: 20.6,
      width: 1040.4,
      height: 760.7
    });
    controller.updateWindowBounds("stage", {
      x: 1200,
      y: 80,
      width: 720,
      height: 900
    });
    controller.updateStageViewTransform(latestTransform);

    await vi.advanceTimersByTimeAsync(99);
    expect(saveDocument).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);

    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(saveDocument.mock.calls[0]?.[0]).toMatchObject({
      updatedAtIso: "2026-06-23T00:00:03.000Z",
      windows: {
        control: {
          bounds: {
            x: 10,
            y: 21,
            width: 1040,
            height: 761
          }
        },
        stage: {
          bounds: {
            x: 1200,
            y: 80,
            width: 720,
            height: 900
          }
        }
      },
      stageView: {
        transform: latestTransform
      },
      stageEnvironment: {
        alwaysOnTop: false
      }
    });
    expect(controller.getPersistenceSnapshot()).toMatchObject({
      status: "saved",
      warningMessages: []
    });
  });

  it("flush cancels a pending debounce and writes the latest state immediately", async () => {
    vi.useFakeTimers();
    const { controller, saveDocument } = createController({
      debounceMs: 500,
      nowIso: createSequentialNowIso([
        "2026-06-23T00:01:01.000Z",
        "2026-06-23T00:01:02.000Z"
      ])
    });
    const latestBounds: RuntimePlayerWindowBounds = {
      x: 60,
      y: 70,
      width: 1080,
      height: 780
    };
    const latestTransform = createTransform({
      zoomScale: 2,
      pan: { x: 12, y: -18 }
    });

    controller.updateWindowBounds("control", latestBounds);
    controller.updateStageViewTransform(latestTransform);

    await controller.flush();

    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(saveDocument.mock.calls[0]?.[0]).toMatchObject({
      updatedAtIso: "2026-06-23T00:01:02.000Z",
      windows: {
        control: {
          bounds: latestBounds
        }
      },
      stageView: {
        transform: latestTransform
      }
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(saveDocument).toHaveBeenCalledTimes(1);
  });

  it("protects legacy framing from bounds, framing and explicit saves until migration succeeds", async () => {
    vi.useFakeTimers();
    let protect = true;
    const { controller, saveDocument } = createController({
      protectLegacyWindowState: () => protect
    });
    controller.updateWindowBounds("stage", { x: 5, y: 6, width: 800, height: 600 });
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getPersistenceSnapshot()).toMatchObject({
      status: "save-failed",
      warningMessages: [expect.stringContaining("previous framing")]
    });
    controller.updateStageViewTransform(createTransform({ zoomScale: 2, pan: { x: 1, y: 2 } }));
    await controller.flush();
    expect(saveDocument).not.toHaveBeenCalled();
    protect = false;
    await controller.flush();
    expect(saveDocument).toHaveBeenCalledExactlyOnceWith(controller.getDocument());
    expect(controller.getPersistenceSnapshot()).toMatchObject({ status: "saved", warningMessages: [] });
  });

  it("restores repaired settings over automatic bounds without persisting an older queued snapshot", async () => {
    vi.useFakeTimers();
    let protect = true;
    const { controller, saveDocument } = createController({
      protectLegacyWindowState: () => protect
    });
    controller.updateWindowBounds("stage", { x: 0, y: 0, width: 600, height: 800 }, "initial");
    const pending = controller.flush();
    const snapshot = repairedSnapshot();
    controller.recoverLegacyWindowState(snapshot);
    protect = false;
    await pending;
    expect(saveDocument).not.toHaveBeenCalled();
    await controller.finish();
    expect(saveDocument).toHaveBeenCalledExactlyOnceWith({
      ...snapshot.document, updatedAtIso: expect.any(String)
    });
  });

  it("preserves manual bounds, the displayed view, explicit resets and individual motion fields across repair", async () => {
    vi.useFakeTimers();
    let protect = true;
    const { controller, saveDocument } = createController({
      protectLegacyWindowState: () => protect
    });
    const changed = { x: 2, y: 3, width: 640, height: 850 };
    controller.updateWindowBounds("stage", changed);
    const adjusted = controller.updateStageViewTransform(createTransform({ zoomScale: 1, pan: { x: 0, y: 0 } }));
    controller.updateStageAlwaysOnTop(false);
    controller.updateStageMotionSettings({ horizontal: { invert: false }, reaction: 12 });
    controller.updateStageMotionSettings({ scale: { limit: 0.7 } });
    const snapshot = repairedSnapshot();
    controller.recoverLegacyWindowState(snapshot);
    expect(controller.getStageViewTransform()).toBe(adjusted);
    protect = false;
    await controller.finish();
    const motion = snapshot.document.stageMotion.settings;
    expect(saveDocument).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      windows: { control: snapshot.document.windows.control, stage: { bounds: changed } },
      stageView: { transform: adjusted },
      stageEnvironment: { alwaysOnTop: false },
      stageMotion: { settings: {
        ...motion,
        horizontal: { ...motion.horizontal, invert: false },
        scale: { ...motion.scale, limit: 0.7 },
        reaction: 12
      } }
    }));
  });

  it("drains earlier writes before the final save and ignores later close events", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    const { controller, saveDocument } = createController();
    saveDocument.mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
    void controller.flush();
    await Promise.resolve();
    controller.updateStageAlwaysOnTop(true);
    const pending = controller.finish();
    await Promise.resolve();
    expect(saveDocument).toHaveBeenCalledOnce();
    release();
    await pending;
    expect(saveDocument).toHaveBeenLastCalledWith(controller.getDocument());
    controller.updateWindowBounds("stage", { x: 5, y: 6, width: 800, height: 600 });
    await controller.flush();
    await vi.advanceTimersByTimeAsync(500);
    expect(saveDocument).toHaveBeenCalledTimes(2);
  });

  it("reports save failures through persistence snapshot warnings and listeners", async () => {
    vi.useFakeTimers();
    const saveDocument = vi.fn(async () => {
      throw new Error("disk full");
    });
    const { controller } = createController({
      debounceMs: 50,
      saveDocument
    });
    const observedStatuses: string[] = [];
    const observedWarnings: (readonly string[])[] = [];

    controller.subscribe(() => {
      const snapshot = controller.getPersistenceSnapshot();
      observedStatuses.push(snapshot.status);
      observedWarnings.push(snapshot.warningMessages);
    });

    controller.updateWindowBounds("stage", {
      x: 1,
      y: 2,
      width: 300,
      height: 400
    });

    await vi.advanceTimersByTimeAsync(50);

    expect(saveDocument).toHaveBeenCalledTimes(1);
    expect(controller.getPersistenceSnapshot()).toMatchObject({
      status: "save-failed",
      statusLabel: "Save failed",
      warningMessages: [
        "Window state file could not be saved: disk full"
      ]
    });
    expect(observedStatuses).toContain("saving");
    expect(observedStatuses.at(-1)).toBe("save-failed");
    expect(observedWarnings.at(-1)?.[0]).toContain("disk full");
  });

  it("updates Stage always-on-top as persisted window environment state", async () => {
    vi.useFakeTimers();
    const { controller, saveDocument } = createController({
      debounceMs: 25,
      nowIso: createSequentialNowIso([
        "2026-06-23T00:02:01.000Z"
      ])
    });

    expect(controller.getStageAlwaysOnTop()).toBe(false);
    expect(controller.updateStageAlwaysOnTop(true)).toBe(true);
    expect(controller.getStageAlwaysOnTop()).toBe(true);

    await vi.advanceTimersByTimeAsync(25);

    expect(saveDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        updatedAtIso: "2026-06-23T00:02:01.000Z",
        stageEnvironment: {
          alwaysOnTop: true
        }
      })
    );
  });

  it("updates Stage Motion settings as persisted window state only", async () => {
    vi.useFakeTimers();
    const { controller, saveDocument } = createController({
      debounceMs: 25,
      nowIso: createSequentialNowIso([
        "2026-06-23T00:03:01.000Z"
      ])
    });

    expect(controller.getStageMotionSettings()).toEqual(
      runtimePlayerDefaultStageMotionSettings
    );

    const settings = controller.updateStageMotionSettings({
      enabled: true,
      horizontal: {
        strengthPx: 96
      },
      scale: {
        invert: true
      }
    });

    expect(settings).toEqual({
      ...runtimePlayerDefaultStageMotionSettings,
      enabled: true,
      horizontal: {
        ...runtimePlayerDefaultStageMotionSettings.horizontal,
        strengthPx: 96
      },
      scale: {
        ...runtimePlayerDefaultStageMotionSettings.scale,
        invert: true
      }
    });

    await vi.advanceTimersByTimeAsync(25);

    expect(saveDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        updatedAtIso: "2026-06-23T00:03:01.000Z",
        stageMotion: {
          settings
        }
      })
    );
    expect(saveDocument.mock.calls[0]?.[0]).not.toHaveProperty(
      "stageMotion.liveOffset"
    );
  });
});

function repairedSnapshot(): RuntimePlayerWindowStateStoreSnapshot {
  return {
    state: "loaded",
    warningMessages: [],
    document: {
      ...createEmptyRuntimePlayerWindowStateDocument(),
      windows: {
        control: { bounds: { x: 12, y: 24, width: 900, height: 660 } },
        stage: { bounds: { x: 9, y: 7, width: 480, height: 720 } }
      },
      stageView: { transform: createTransform({ zoomScale: 1.8, pan: { x: 1, y: 2 } }) },
      stageEnvironment: { alwaysOnTop: true },
      stageMotion: { settings: {
        enabled: true,
        horizontal: { strengthPx: 192, limitPx: 320, invert: true },
        scale: { strength: 0.23, limit: 0.33, invert: true },
        deadZone: 0.05,
        reaction: 9
      } }
    }
  };
}

function createController(options: {
  readonly protectLegacyWindowState?: () => boolean;
  readonly debounceMs?: number;
  readonly initialDocument?: RuntimePlayerWindowStateDocument;
  readonly nowIso?: () => string;
  readonly saveDocument?: ReturnType<typeof vi.fn>;
} = {}): {
  readonly controller: RuntimePlayerWindowStateController;
  readonly saveDocument: ReturnType<typeof vi.fn>;
} {
  const initialDocument =
    options.initialDocument ??
    createEmptyRuntimePlayerWindowStateDocument(
      "2026-06-23T00:00:00.000Z"
    );
  const snapshot: RuntimePlayerWindowStateStoreSnapshot = {
    document: initialDocument,
    state: "loaded",
    warningMessages: []
  };
  const saveDocument =
    options.saveDocument ??
    vi.fn(async (document: RuntimePlayerWindowStateDocument) => ({
      document,
      state: "loaded" as const,
      warningMessages: []
    }));
  const store = {
    saveDocument
  } as unknown as RuntimePlayerWindowStateStore;

  const controllerOptions = {
    store,
    snapshot,
    ...(options.protectLegacyWindowState && { protectLegacyWindowState: options.protectLegacyWindowState }),
    ...(options.debounceMs !== undefined
      ? { debounceMs: options.debounceMs }
      : {}),
    ...(options.nowIso !== undefined ? { nowIso: options.nowIso } : {})
  };

  return {
    controller: new RuntimePlayerWindowStateController(controllerOptions),
    saveDocument
  };
}

function createSequentialNowIso(values: readonly string[]): () => string {
  let index = 0;

  return () => {
    const value = values[Math.min(index, values.length - 1)] ??
      "2026-06-23T00:00:00.000Z";
    index += 1;
    return value;
  };
}

function createTransform(input: {
  readonly zoomScale: number;
  readonly pan: RuntimePlayerStageViewTransform["pan"];
}): RuntimePlayerStageViewTransform {
  return {
    zoomScale: input.zoomScale,
    pan: input.pan,
    coordinateSpace: "stage-frame-center-v2"
  };
}
