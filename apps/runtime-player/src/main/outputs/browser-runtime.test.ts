import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";

import { defaultStageFrame } from "../../shared/stage-frame";
import { RuntimePlayerBrowserSourceSession } from "../broadcast-source/browser-source-session";
import type { StageOutputSink } from "../stage/stage-output";
import { createBrowserRuntime } from "./browser-runtime";
import { createBrowserSourceOutput } from "./browser-source-output";
import { createOutputManager } from "./output-manager";

const display = {
  frame: defaultStageFrame, stageWindow: { bounds: { x: 123, y: 42, width: 600, height: 300 } },
  stageView: { transform: { coordinateSpace: "stage-frame-center-v2", zoomScale: 2, pan: { x: 10, y: -10 } } }
} as const;
const wide = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 } as const;

it("starts hidden, forwards only changed dimensions and invalidates detached subscriptions", () => {
  const session = new RuntimePlayerBrowserSourceSession({ token: "fixture" });
  const updates = vi.spyOn(session, "publishStageDisplayState");
  const variants = vi.spyOn(session, "publishActiveVariantSelection");
  const tuning = vi.spyOn(session, "publishDynamicsTuningProfile");
  const listeners: StageOutputSink[] = [];
  const release = vi.fn();
  const browser = createBrowserRuntime(sink => {
    listeners.push(sink);
    sink.publishStageDisplayState(display);
    sink.publishActiveVariantSelection({
      schemaVersion: "runtime-player-active-variant-selection-v1", state: "disabled",
      activeSelections: [], updatedAtIso: null
    });
    sink.publishDynamicsTuningProfile(null);
    return release;
  }, false);
  const disconnect = browser.connect(session);
  expect(session.getStageDisplayState()).toMatchObject({
    frame: defaultStageFrame, stageWindow: { bounds: null }, stageView: { transform: null }
  });
  expect(variants).not.toHaveBeenCalled();
  expect(tuning).not.toHaveBeenCalled();
  browser.setVisible(false);
  listeners[0]!.publishStageDisplayState({ ...display, frame: { ...defaultStageFrame } });
  expect(updates).toHaveBeenCalledOnce();
  listeners[0]!.publishStageDisplayState({ ...display, frame: wide }, { notify: "sampled" });
  expect(updates).toHaveBeenLastCalledWith({
    frame: wide, stageWindow: { bounds: null }, stageView: { transform: null }
  }, { notify: "immediate" });
  browser.setVisible(true);
  expect(session.getStageDisplayState()).toMatchObject(display);
  expect(variants).toHaveBeenCalledOnce();
  expect(tuning).toHaveBeenCalledOnce();
  disconnect();
  const stop = browser.connect(session);
  disconnect();
  listeners[1]!.publishStageDisplayState({ ...display, frame: wide });
  expect(session.getStageDisplayState()).toMatchObject(display);
  listeners[2]!.publishStageDisplayState({ ...display, frame: wide });
  expect(session.getStageDisplayState().frame).toEqual(wide);
  stop();
  expect(release).toHaveBeenCalledTimes(3);
});

it("starts the real Browser endpoint transparent before 3D attaches and stays empty after OFF/ON", async () => {
  const root = await mkdtemp(join(tmpdir(), "browser-3d-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const browser = createBrowserSourceOutput({
    getOrCreateConfig: async () => ({ token: "fixture", preferredPort: 0 })
  });
  const runtime = { setFrame: vi.fn(async () => {}), setOutput: vi.fn(async () => {}) };
  const manager = createOutputManager({
    browser, runtime: null, slotUserDataPath: root,
    connectOutput(sink) {
      sink.publishStageDisplayState({ ...display, frame: wide });
      sink.publishLiveParameterFrame({
        schemaVersion: "runtime-player-live-parameter-frame-v1", sequence: 10,
        runtimeExport: { packageId: "obsolete", packageRevision: 1, loadedAtIso: "2026-06-23T01:00:00.000Z" },
        producedAtIso: "2026-06-23T01:00:05.000Z", sourceFrameTimestampMs: 1200, parameterValues: {}
      });
      return vi.fn();
    },
    spout2: { senderName: "fixture", start: vi.fn(), stop: vi.fn() }
  });
  try {
    await manager.restore();
    const url = browser.getStatus().browserSourceUrl;
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/stage\?token=fixture$/);
    const empty = {
      state: "running", browserSourceUrl: url, latestFrame: null, runtimeExport: { loaded: false },
      stageDisplayState: { frame: wide, stageView: { transform: null }, stageWindow: { bounds: null } }
    };
    expect(browser.getStatus()).toMatchObject(empty);
    await manager.setRuntime({ kind: "3d", runtime });
    expect(browser.getStatus()).toMatchObject(empty);
    expect(runtime.setOutput).not.toHaveBeenCalled();
    await manager.setEnabled("browser", false);
    expect(browser.getStatus().port).toBeNull();
    await manager.setEnabled("browser", true);
    expect(browser.getStatus()).toMatchObject({
      ...empty, browserSourceUrl: expect.stringMatching(/stage\?token=fixture$/)
    });
  } finally {
    await manager.dispose();
  }
});

it("never creates credentials, starts a server or subscribes to Stage while Browser is OFF", async () => {
  const root = await mkdtemp(join(tmpdir(), "browser-off-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const getOrCreateConfig = vi.fn(async () => ({ token: "fixture", preferredPort: 0 }));
  const browser = createBrowserSourceOutput({ getOrCreateConfig });
  const connectOutput = vi.fn(() => vi.fn());
  const runtime = { setFrame: vi.fn(async () => {}), setOutput: vi.fn(async () => {}) };
  const manager = createOutputManager({
    browser, connectOutput, runtime: null, slotUserDataPath: root,
    spout2: { senderName: "fixture", start: vi.fn(), stop: vi.fn() },
    settings: { load: async () => false, save: async () => {} }
  });
  try {
    await manager.restore();
    await manager.setRuntime({ kind: "3d", runtime });
    await manager.setRuntime(null);
    await manager.setRuntime({ kind: "2d" });
    expect(browser.getStatus()).toMatchObject({ state: "stopped", port: null, browserSourceUrl: null });
    expect(getOrCreateConfig).not.toHaveBeenCalled();
    expect(connectOutput).not.toHaveBeenCalled();
    expect(runtime.setOutput).not.toHaveBeenCalled();
  } finally {
    await manager.dispose();
  }
});
