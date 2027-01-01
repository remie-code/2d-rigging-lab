import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { browserSourceBridgeChannels } from "../preload/browser-source-bridge-channels";
import { characterBridgeChannels as characters } from "../preload/character-bridge-channels";
import type { CharacterApi } from "../preload/character-bridge-contract";
import { channelBridgeChannels } from "../preload/channel-bridge-channels";
import { dynamicsTuningBridgeChannels as tuningIpc } from "../preload/dynamics-tuning-bridge-channels";
import { inputBridgeChannels } from "../preload/input-bridge-channels";
import { inputPreferencesBridgeChannels } from "../preload/input-preferences-bridge-channels";
import { liveParameterBridgeChannels as liveIpc } from "../preload/live-parameter-bridge-channels";
import { outputBridgeChannels as outputs } from "../preload/output-bridge-channels";
import { placeholderBridgeChannels } from "../preload/placeholder-bridge-channels";
import { runtimeExportBridgeChannels as exportsIpc } from "../preload/runtime-export-bridge-channels";
import { runtimeVariantBridgeChannels } from "../preload/runtime-variant-bridge-channels";
import { stageViewBridgeChannels } from "../preload/stage-view-bridge-channels";
import { windowBridgeChannels as windowIpc } from "../preload/window-bridge-channels";
import { RuntimePlayerBrowserSourceServer } from "./broadcast-source/browser-source-server";
import { RuntimePlayerBrowserSourceSession } from "./broadcast-source/browser-source-session";
import { RuntimePlayerBrowserSourceConfigStore } from "./broadcast-source/browser-source-config-store";
import type { ChannelBody } from "./controllers/autonomous/control-channel/channel-body";
import type { RuntimePlayerControlChannelServerOptions, RuntimePlayerControlChannelServerState } from "./controllers/autonomous/control-channel/channel-server";
import { RuntimePlayerControlChannelDiagnosticLog } from "./controllers/autonomous/control-channel/fire-diagnostics";
import type { IFacialMocapUdpReceiverOptions } from "./controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-udp-receiver";
import * as dynamics from "./dynamics-tuning-bridge-handlers";
import { DynamicsTuningProfileStore } from "./dynamics-tuning-profiles/dynamics-tuning-profile-store";
import {
  createModelMappingProfileTestParameter,
  createModelMappingProfileTestPayload
} from "./models/two-d/mapping/profiles/model-mapping-profile-test-fixtures.test-support";
import type { ConnectOutput } from "./outputs/output-endpoint";
import * as outputManagement from "./outputs/output-manager";
import * as outputSettings from "./outputs/output-settings";
import * as spout2 from "./outputs/spout2/spout2-output";
import * as physiology from "./physiology-bridge-handlers";
import * as legacy from "./profile-slots/legacy-adoption";
import { defaultSlotNameForRole, type RuntimePlayerHostRole } from "./profile-slots/host-role";
import { acquireRuntimePlayerSlotLock, runtimePlayerSlotLockFileName } from "./profile-slots/slot-lock";
import * as composition from "./role-composition/input-subsystem";
import * as loader from "./runtime-export-loader/runtime-export-directory-loader";
import { startRuntimePlayerMain } from "./runtime-player-main";
import { writeStageExport } from "./stage/selection/stage-export.test-support";
import { RuntimePlayerStartupStateStore } from "./startup-state/runtime-player-startup-state-store";
import { RuntimePlayerWindowStateController } from "./window-state/window-state-controller";
import { createEmptyRuntimePlayerWindowStateDocument } from "./window-state/window-state-document";
import { RuntimePlayerWindowStateStore } from "./window-state/window-state-store";
import * as windowManagement from "./window-management/runtime-player-windows";

let userData: string;
let root: string;
let ready: () => Promise<void>;
const app = Object.assign(new EventEmitter(), {
  getPath: () => userData,
  setPath: vi.fn((_key: string, value: string) => { userData = value; }),
  whenReady: () => ({ then: (callback: () => Promise<void>) => { ready = callback; } }),
  quit: vi.fn()
});
const windows: FakeWindow[] = [];
class FakeWindow extends EventEmitter {
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => this.destroyed, mainFrame: {}, send: vi.fn(), setWindowOpenHandler: vi.fn()
  });
  constructor() {
    super();
    windows.push(this);
  }
  getBounds = () => ({ x: 0, y: 0, width: 600, height: 800 });
  isDestroyed = () => this.destroyed;
  minimized = false;
  isMinimized = () => this.minimized;
  minimize = vi.fn(() => { this.minimized = true; });
  restore = vi.fn(() => { this.minimized = false; });
  setIgnoreMouseEvents = vi.fn();
  setAlwaysOnTop = vi.fn();
  setTitle = vi.fn();
  loadFile = vi.fn();
  loadURL = vi.fn();
  show = vi.fn();
  focus = vi.fn();
  close() {
    this.emit("close");
    this.destroyed = true;
    this.emit("closed");
  }
}

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
const showOpenDialog = vi.fn();
const showErrorBox = vi.fn();
const showMessageBox = vi.fn();
const disposeTray = vi.fn();
vi.mock("electron", () => ({
  screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 720 } }) },
  get app() { return app; },
  get BrowserWindow() { return FakeWindow; },
  get dialog() { return { showOpenDialog, showErrorBox, showMessageBox }; },
  get ipcMain() { return { handle: handlers.set.bind(handlers), removeHandler: handlers.delete.bind(handlers) }; }
}));
vi.mock("./window-management/runtime-player-tray-menu", () => ({
  registerRuntimePlayerTrayMenu: () => ({ refresh: vi.fn(), dispose: disposeTray })
}));

// Both input sources can now start before any renderer has loaded.
const startReceiver = vi.fn(async (_port?: number) => {});
const stopReceiver = vi.fn(async () => {});
vi.mock("./controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-udp-receiver", () => ({
  IFacialMocapUdpReceiver: class {
    constructor(readonly options: IFacialMocapUdpReceiverOptions) {}
    async start() {
      await startReceiver(this.options.receivePort);
      this.options.handlers?.onListening?.({
        address: "127.0.0.1", port: this.options.receivePort!, family: "IPv4"
      });
    }
    stop = stopReceiver;
  }
}));

let channelBody: ChannelBody | undefined;
const openChannel = vi.fn(async () => ({ kind: "open", port: 50001 } as const));
const closeChannel = vi.fn(async () => {});
vi.mock("./controllers/autonomous/control-channel/channel-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./controllers/autonomous/control-channel/channel-server")>();
  return {
    RuntimePlayerControlChannelServer: class extends actual.RuntimePlayerControlChannelServer {
      constructor(options: RuntimePlayerControlChannelServerOptions) {
        super(options);
        channelBody = options.body;
      }
      override setBody(body: ChannelBody) {
        super.setBody(body);
        channelBody = body;
      }
      private testState: RuntimePlayerControlChannelServerState = { kind: "closed" };
      override getState() { return this.testState; }
      override async open() { return this.testState = await openChannel(); }
      override async close() {
        await closeChannel();
        this.testState = { kind: "closed" };
      }
    }
  };
});

function invoke(name: string, ...args: unknown[]) {
  return invokeFrom(windows[0]!, name, ...args);
}

function invokeFrom(window: FakeWindow, name: string, ...args: unknown[]) {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`Missing IPC handler: ${name}`);
  const sender = window.webContents;
  return handler({ sender, senderFrame: sender.mainFrame }, ...args);
}

function model(packageId: string) {
  const payload = createModelMappingProfileTestPayload({
    packageId,
    parameters: [createModelMappingProfileTestParameter(packageId, "Face Angle X", "face.angle.x")]
  });
  return {
    ...payload,
    summary: { ...payload.summary, modelDisplayName: packageId },
    artifacts: {
      ...payload.artifacts,
      model: {
        ...payload.artifacts.model,
        dynamicsGroups: [],
        dynamicsSolver: {
          solverVersion: "runtime-dynamics-chain-v1",
          fixedStepMs: 16.6667,
          resetPolicy: "reset-to-default-parameters-v1"
        } as const
      }
    }
  };
}

const startSender = vi.fn(async (connect: ConnectOutput) => {
  connect(new RuntimePlayerBrowserSourceSession({ token: "fake-spout" }));
});
const stopSender = vi.fn(async () => {});

beforeEach(async () => {
  root = userData = await mkdtemp(path.join(os.tmpdir(), "runtime-player-main-"));
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(RuntimePlayerControlChannelDiagnosticLog.prototype, "record").mockImplementation(() => {});
  vi.spyOn(spout2, "createSpout2Output").mockImplementation(({ slotName }) => ({
    senderName: "RiggingLab-Stage-" + slotName, start: startSender, stop: stopSender
  }));
  vi.spyOn(RuntimePlayerBrowserSourceServer.prototype, "start")
    .mockImplementation(async function (this: RuntimePlayerBrowserSourceServer) {
      return this.getStatus();
    });
});

afterEach(async () => {
  app.removeAllListeners();
  handlers.clear();
  windows.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await rm(root, { recursive: true, force: true });
});

function start(...args: string[]) {
  const argv = process.argv;
  try {
    process.argv = ["electron", "main.js", ...args];
    startRuntimePlayerMain();
  } finally {
    process.argv = argv;
  }
}

async function waitForChannelStartup() {
  await vi.waitFor(() => {
    expect(invoke(channelBridgeChannels.getStatus)).toMatchObject({ busy: false });
  }, { interval: 5 });
}

async function launch(role: RuntimePlayerHostRole = "autonomousHost") {
  const createManager = vi.spyOn(outputManagement, "createOutputManager");
  const compose = vi.spyOn(composition, "composeRuntimePlayerInputSubsystem");
  const tune = vi.spyOn(dynamics, "registerDynamicsTuningBridgeHandlers");
  const bio = vi.spyOn(physiology, "registerPhysiologyBridgeHandlers");
  start(`--role=${role}`);
  const slot = path.join(root, "slots", defaultSlotNameForRole(role));
  const lock = path.join(slot, runtimePlayerSlotLockFileName);
  expect(app.setPath).toHaveBeenCalledWith("userData", slot);
  expect(existsSync(lock)).toBe(true);
  expect(windows).toHaveLength(0);
  await ready();
  expect(showErrorBox).not.toHaveBeenCalled();
  await (createManager.mock.results[0]!.value as outputManagement.OutputManager).restore();
  await waitForChannelStartup();
  expect(windows).toHaveLength(2);
  expect(compose).toHaveBeenCalledExactlyOnceWith(role, expect.objectContaining({ userDataPath: slot }));
  return {
    lock,
    live: compose.mock.calls[0]![1].liveParameters,
    input: compose.mock.results[0]!.value as composition.RuntimePlayerInputSubsystem,
    tuning: tune.mock.results[0]!.value as ReturnType<typeof dynamics.registerDynamicsTuningBridgeHandlers>,
    physiology: bio.mock.results[0]!.value as ReturnType<typeof physiology.registerPhysiologyBridgeHandlers>
  };
}

async function openSettings() {
  await invoke(windowIpc.openSettings);
  const settings = windows[2]!;
  expect(invokeFrom(settings, windowIpc.getContext)).toMatchObject({ surface: "settings" });
  return (name: string, ...args: unknown[]) => invokeFrom(settings, name, ...args);
}

async function openTestExport(invokeSettings: typeof invoke) {
  const directory = path.join(root, "portrait");
  await writeStageExport(directory);
  showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [directory] });
  expect(await invokeSettings(exportsIpc.openDirectory)).toMatchObject({ result: "loaded" });
}

async function setAutoStart(role: RuntimePlayerHostRole, enabled: boolean) {
  const slot = path.join(root, "slots", defaultSlotNameForRole(role));
  const tracking = role === "trackingHost";
  const folder = tracking ? slot : path.join(slot, "channel");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, tracking ? "input-preferences.json" : "auto-open.json"),
    JSON.stringify(tracking
      ? { version: 1, autoReceive: enabled, motionMirror: true, receivePort: 51027, iphoneHost: "" }
      : { version: 1, enabled }));
}

async function shutdown() {
  const quitCalls = app.quit.mock.calls.length;
  const preventDefault = vi.fn();
  app.emit("before-quit", { preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledTimes(quitCalls + 1));
  app.emit("will-quit");
  expect(existsSync(path.join(userData, runtimePlayerSlotLockFileName))).toBe(false);
}

describe("Runtime Player main lifecycle", () => {
  it("asks for a role without claiming a slot or creating a Stage", async () => {
    showMessageBox.mockResolvedValueOnce({ response: 2 });
    start();
    await ready();
    expect(showMessageBox).toHaveBeenCalledOnce();
    expect(app.setPath).not.toHaveBeenCalled();
    expect(existsSync(path.join(root, "slots"))).toBe(false);
    expect(windows).toHaveLength(0);
    expect(app.quit).toHaveBeenCalledOnce();
  });

  it.each([
    ["trackingHost", "Tracking Host", true],
    ["autonomousHost", "Autonomous Host", false]
  ] as const)("composes %s once and exposes only its own input and Channel capabilities", async (role, label, tracking) => {
    const { input } = await launch(role);
    expect(invoke(placeholderBridgeChannels.getStartupStatus)).toMatchObject({ role: { id: role, label } });
    expect(input.usesTrackingInput).toBe(tracking);
    expect(handlers.has(inputBridgeChannels.connect)).toBe(tracking);
    expect(invoke(channelBridgeChannels.getStatus)).toMatchObject({
      available: !tracking,
      connection: { kind: tracking ? "closed" : "open" }
    });
    expect(invoke(windowIpc.getContext)).toEqual({
      surface: "control", capabilities: { tracking, channel: !tracking }
    });
    if (tracking) await vi.waitFor(() => expect(startReceiver).toHaveBeenCalledOnce());
    expect(startReceiver).toHaveBeenCalledTimes(Number(tracking));
    expect(openChannel).toHaveBeenCalledTimes(Number(!tracking));
    app.emit("activate");
    expect(windows[0]!.focus).toHaveBeenCalledOnce();
    await shutdown();
  });

  it.each(["trackingHost", "autonomousHost"] as const)("honours disabled auto-start on %s", async role => {
    await setAutoStart(role, false);
    await launch(role);
    if (role === "trackingHost") {
      expect(await invoke(inputPreferencesBridgeChannels.getStatus)).toMatchObject({ preferences: { autoReceive: false } });
    } else {
      expect(invoke(channelBridgeChannels.getStatus)).toMatchObject({ autoOpen: false });
    }
    await shutdown();
    expect(startReceiver).not.toHaveBeenCalled();
    expect(openChannel).not.toHaveBeenCalled();
  });

  it.each(["trackingHost", "autonomousHost"] as const)("allows retry after %s startup failed and keeps manual stop across reopen", async role => {
    const tracking = role === "trackingHost";
    const start = tracking ? startReceiver : openChannel;
    start.mockRejectedValueOnce(new Error("unavailable"));
    await setAutoStart(role, true);
    await launch(role);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    if (tracking) {
      expect(startReceiver).toHaveBeenCalledWith(51027);
      expect(invoke(inputBridgeChannels.getStatus)).toMatchObject({ connectionState: "error" });
      expect(await invoke(inputBridgeChannels.connect)).toMatchObject({ connectionState: "listening" });
      await invoke(inputBridgeChannels.disconnect);
    } else {
      expect(invoke(channelBridgeChannels.getStatus)).toMatchObject({ error: expect.any(String) });
      expect(await invoke(channelBridgeChannels.openChannel)).toMatchObject({ result: "ok" });
      await invoke(channelBridgeChannels.closeChannel);
    }
    await invoke(windowIpc.openSettings);
    windows[2]!.close();
    await invoke(windowIpc.openSettings);
    app.emit("activate");
    expect(start).toHaveBeenCalledTimes(2);
    await shutdown();
  });

  it("limits the new settings entry to one live window and blocks navigation and stale calls", async () => {
    await launch();
    const control = windows[0]!;
    const stage = windows[1]!;
    const open = invoke(windowIpc.openSettings);
    const again = invoke(windowIpc.openSettings);
    await Promise.all([open, again]);
    expect(windows).toHaveLength(3);
    const settings = windows[2]!;
    expect(settings.loadFile).toHaveBeenCalledWith(expect.stringContaining(path.join("settings", "index.html")));
    expect(invokeFrom(settings, windowIpc.getContext)).toMatchObject({ surface: "settings" });
    expect(() => invokeFrom(stage, windowIpc.close)).toThrow();
    expect(() => invokeFrom(stage, placeholderBridgeChannels.getStartupStatus)).toThrow();
    await expect(invokeFrom(settings, windowIpc.openSettings)).rejects.toThrow();
    await expect(invokeFrom(settings, exportsIpc.restoreLastDirectory, { reason: "startup" })).rejects.toThrow();
    for (const window of windows) {
      expect(window.webContents.setWindowOpenHandler.mock.calls[0]![0]()).toEqual({ action: "deny" });
      for (const name of ["will-navigate", "will-frame-navigate", "will-redirect"]) {
        const preventDefault = vi.fn();
        window.webContents.emit(name, { preventDefault });
        expect(preventDefault).toHaveBeenCalledOnce();
      }
    }
    invokeFrom(settings, windowIpc.minimize);
    expect(control.minimize).not.toHaveBeenCalled();
    await invoke(windowIpc.openSettings);
    expect(settings.restore).toHaveBeenCalledOnce();
    invokeFrom(settings, windowIpc.close);
    expect(() => invokeFrom(settings, windowIpc.getContext)).toThrow();
    expect(stage.destroyed).toBe(false);
    expect(app.quit).not.toHaveBeenCalled();
    expect(closeChannel).not.toHaveBeenCalled();
    await invoke(windowIpc.openSettings);
    expect(windows).toHaveLength(4);
    expect(openChannel).toHaveBeenCalledOnce();
    invoke(windowIpc.close);
    expect(windows[3]!.destroyed).toBe(true);
    expect(app.quit).toHaveBeenCalledOnce();
    await shutdown();
    expect(handlers.has(windowIpc.openSettings)).toBe(false);
  });

  it("keeps settings operations and private snapshots out of the compact window", async () => {
    await setAutoStart("trackingHost", false);
    await launch("trackingHost");
    const invokeSettings = await openSettings();
    for (const request of [
      () => invoke(outputs.setEnabled, "browser", false),
      () => invoke(placeholderBridgeChannels.resetStagePosition),
      () => invoke(stageViewBridgeChannels.centerModel),
      () => invoke(stageViewBridgeChannels.retryWindowSave),
      () => invoke(exportsIpc.openDirectory),
      () => invoke(exportsIpc.getLoadedPayload),
      () => invoke(exportsIpc.getStatus),
      () => invoke(runtimeVariantBridgeChannels.getStatus),
      () => invoke(inputBridgeChannels.connect, { receivePort: 51027 }),
      () => invoke(inputBridgeChannels.getDiagnostics)
    ]) {
      await expect(Promise.resolve().then(request)).rejects.toThrow("このウィンドウでは操作できません");
    }
    expect(startReceiver).not.toHaveBeenCalled();
    expect(showOpenDialog).not.toHaveBeenCalled();
    expect(invokeSettings(exportsIpc.getStatus)).toBeDefined();
    expect(invokeSettings(runtimeVariantBridgeChannels.getStatus)).toBeDefined();
    expect(invokeSettings(placeholderBridgeChannels.resetStagePosition)).toMatchObject({ handled: true });
    expect(windows[1]!.webContents.send).toHaveBeenCalledWith(stageViewBridgeChannels.resetRequested);
    await shutdown();
  });

  it("shares input preference revisions, limits writes to settings and rehydrates a replacement", async () => {
    await setAutoStart("trackingHost", false);
    await launch("trackingHost");
    const control = windows[0]!;
    const ipc = inputPreferencesBridgeChannels;
    await invoke(windowIpc.openSettings);
    const settings = windows[2]!;
    await expect(invoke(ipc.update, { motionMirror: false })).rejects.toThrow();
    const saved = await invokeFrom(settings, ipc.update, { motionMirror: false });
    expect(saved).toMatchObject({ saveState: "saved", preferences: { motionMirror: false } });
    for (const window of [control, settings]) {
      expect(window.webContents.send).toHaveBeenCalledWith(ipc.statusChanged, saved);
    }
    settings.close();
    await invoke(windowIpc.openSettings);
    expect(await invokeFrom(windows[3]!, ipc.getStatus)).toEqual(saved);
    expect(startReceiver).not.toHaveBeenCalled();
    await shutdown();
  });

  it("never shows a settings window whose load completes after shutdown", async () => {
    await launch();
    let finish!: () => void;
    vi.spyOn(windowManagement, "loadRendererEntry").mockReturnValueOnce(
      new Promise<void>(resolve => { finish = resolve; })
    );
    const opening = invoke(windowIpc.openSettings);
    const settings = windows[2]!;
    await shutdown();
    finish();
    await opening;
    expect(settings.destroyed).toBe(true);
    expect(settings.show).not.toHaveBeenCalled();
    expect(settings.focus).not.toHaveBeenCalled();
  });

  it("retries failed settings loads without waiting for the old window's closed event", async () => {
    await launch();
    vi.spyOn(windowManagement, "loadRendererEntry").mockRejectedValueOnce(new Error("load failed"));
    const opening = invoke(windowIpc.openSettings);
    const rejected = windows[2]!;
    vi.spyOn(rejected, "close").mockImplementationOnce(() => {});
    await expect(opening).rejects.toThrow("load failed");
    expect(() => invokeFrom(rejected, windowIpc.getContext)).toThrow();
    await invoke(windowIpc.openSettings);
    const replacement = windows[3]!;
    rejected.close();
    expect(invokeFrom(replacement, windowIpc.getContext)).toMatchObject({ surface: "settings" });
    await invoke(windowIpc.openSettings);
    expect(windows).toHaveLength(4);
    await shutdown();
    expect(replacement.destroyed).toBe(true);
  });

  it("waits for Channel disposal before releasing the Stage lock", async () => {
    const { lock } = await launch();
    let finish!: () => void;
    closeChannel.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    app.emit("before-quit", { preventDefault: vi.fn() });
    await vi.waitFor(() => expect(closeChannel).toHaveBeenCalledOnce());
    expect(app.quit).not.toHaveBeenCalled();
    expect(existsSync(lock)).toBe(true);
    finish();
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce());
    app.emit("will-quit");
    expect(closeChannel).toHaveBeenCalledOnce();
    expect(existsSync(lock)).toBe(false);
  });

  it.each([
    [false, false], [false, true], [true, false], [true, true]
  ])("switches and restores Browser %s and Spout2 %s for the same Stage", async (browser, sender) => {
    const credentials = vi.spyOn(RuntimePlayerBrowserSourceConfigStore.prototype, "getOrCreateConfig");
    await launch();
    expect(invoke(outputs.getStatus)).toMatchObject({
      browser: { state: "running" }, spout2: { state: "stopped" }
    });
    expect(startSender).not.toHaveBeenCalled();
    const invokeSettings = await openSettings();
    await invokeSettings(outputs.setEnabled, "browser", browser);
    await invokeSettings(outputs.setEnabled, "spout2", sender);
    expect(invoke(outputs.getStatus)).toMatchObject({ spout2: { enabled: sender, state: "stopped" } });
    expect(startSender).not.toHaveBeenCalled();
    await openTestExport(invokeSettings);
    const expected = {
      browser: { enabled: browser, state: browser ? "running" : "stopped" },
      spout2: { enabled: sender, state: sender ? "running" : "stopped" },
      senderName: "RiggingLab-Stage-autonomous-default"
    };
    expect(invoke(outputs.getStatus)).toMatchObject(expected);
    await shutdown();
    expect(handlers.has(outputs.getStatus)).toBe(false);
    expect(stopSender).toHaveBeenCalledTimes(Number(sender));

    app.removeAllListeners();
    handlers.clear();
    windows.length = 0;
    vi.clearAllMocks();
    userData = root;
    await launch();
    expect(invoke(outputs.getStatus)).toMatchObject({ spout2: { enabled: sender, state: "stopped" } });
    expect(startSender).not.toHaveBeenCalled();
    expect(await invoke(exportsIpc.restoreLastDirectory, { reason: "startup" })).toMatchObject({ result: "loaded" });
    expect(invoke(outputs.getStatus)).toMatchObject(expected);
    expect(credentials).toHaveBeenCalledTimes(Number(browser));
    expect(RuntimePlayerBrowserSourceServer.prototype.start).toHaveBeenCalledTimes(Number(browser));
    expect(startSender).toHaveBeenCalledTimes(Number(sender));
    const paths = vi.mocked(spout2.createSpout2Output).mock.calls[0]![0];
    expect(path.isAbsolute(paths.helperPath)).toBe(true);
    expect(path.isAbsolute(paths.preloadPath)).toBe(true);
    await shutdown();
  });

  it("keeps the other output and Control available after either endpoint fails", async () => {
    vi.mocked(RuntimePlayerBrowserSourceServer.prototype.start)
      .mockRejectedValueOnce(new Error("Browser failed"));
    await launch();
    const invokeSettings = await openSettings();
    await openTestExport(invokeSettings);
    await invokeSettings(outputs.setEnabled, "spout2", true);
    expect(invoke(outputs.getStatus)).toMatchObject({
      browser: { state: "error", error: "Browser failed" }, spout2: { state: "running" }
    });
    await invoke(outputs.retry, "browser");
    expect(startSender).toHaveBeenCalledOnce();
    await invokeSettings(outputs.setEnabled, "spout2", false);
    startSender.mockRejectedValueOnce(new Error("Sender unavailable"));
    await invokeSettings(outputs.setEnabled, "spout2", true);
    expect(invoke(outputs.getStatus)).toMatchObject({
      browser: { state: "running" }, spout2: { state: "error", error: "Sender unavailable" }
    });
    expect(invoke(placeholderBridgeChannels.getStartupStatus)).toMatchObject({ role: { id: "autonomousHost" } });
    await shutdown();
  });

  it("replays only the current model and frame to newly enabled outputs", async () => {
    const browser = RuntimePlayerBrowserSourceServer.prototype;
    const browserFrame = vi.spyOn(browser, "publishLiveParameterFrame");
    const sender = new RuntimePlayerBrowserSourceSession({ token: "isolated-sender" });
    const senderFrame = vi.spyOn(sender, "publishLiveParameterFrame");
    startSender.mockImplementationOnce(async (connect) => { connect(sender); });
    const directoryPath = path.join(root, "current");
    const payload = model("current");
    await mkdir(directoryPath);
    vi.spyOn(loader, "loadRuntimeExportDirectory").mockResolvedValueOnce({ directoryPath, payload });
    const { live } = await launch("trackingHost");
    const invokeSettings = await openSettings();
    await invokeSettings(outputs.setEnabled, "browser", false);
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [directoryPath] });
    expect(await invokeSettings(exportsIpc.openDirectory)).toMatchObject({ result: "loaded" });
    const frame = {
      schemaVersion: "runtime-player-live-parameter-frame-v1" as const,
      runtimeExport: { packageId: "current", packageRevision: 1, loadedAtIso: payload.loadedAtIso },
      sequence: 1, producedAtIso: payload.loadedAtIso, sourceFrameTimestampMs: 0,
      parameterValues: { current: 7 }
    };
    live.publishFrame(frame);
    await invokeSettings(outputs.setEnabled, "spout2", true);
    expect(sender.getStatus().runtimeExport).toMatchObject({ state: "loaded" });
    expect(senderFrame).toHaveBeenCalledExactlyOnceWith(frame);
    live.publishFrame({ ...frame, sequence: 2 });
    expect(browserFrame).not.toHaveBeenCalled();
    await invokeSettings(outputs.setEnabled, "browser", true);
    expect(browserFrame).toHaveBeenCalledExactlyOnceWith({ ...frame, sequence: 2 });
    live.publishFrame({ ...frame, sequence: 3 });
    await invokeSettings(outputs.setEnabled, "spout2", false);
    live.publishFrame({ ...frame, sequence: 4 });
    expect(senderFrame.mock.calls.map(([value]) => value.sequence)).toEqual([1, 2, 3]);
    expect(browserFrame.mock.calls.map(([value]) => value.sequence)).toEqual([2, 3, 4]);
    await shutdown();
  });

  it("keeps sending frames to Browser while the preview is closed or suspended and replays after two seconds", async () => {
    const server = RuntimePlayerBrowserSourceServer.prototype;
    const subscribe = vi.spyOn(server, "onStatusChanged");
    const publish = vi.spyOn(server, "publishLiveParameterFrame");
    const flush = vi.spyOn(RuntimePlayerWindowStateController.prototype, "flush");
    const directoryPath = path.join(root, "face");
    await mkdir(directoryPath);
    vi.spyOn(loader, "loadRuntimeExportDirectory")
      .mockResolvedValueOnce({ directoryPath, payload: model("face") });
    const { live } = await launch("trackingHost");
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [directoryPath] });
    const invokeSettings = await openSettings();
    expect(await invokeSettings(exportsIpc.openDirectory)).toMatchObject({ result: "loaded" });

    const setClients = (connectedClientCount: number) => {
      const status = invoke(browserSourceBridgeChannels.getStatus) as ReturnType<typeof server.getStatus>;
      for (const [notify] of subscribe.mock.calls) notify({ ...status, connectedClientCount });
    };
    const frame = {
      schemaVersion: "runtime-player-live-parameter-frame-v1" as const,
      runtimeExport: { packageId: "face", packageRevision: 1, loadedAtIso: model("face").loadedAtIso },
      sequence: 1,
      producedAtIso: "2026-01-01T00:00:00Z",
      sourceFrameTimestampMs: 0,
      parameterValues: { face: 5 }
    };
    live.publishFrame(frame);
    const first = windows[1]!;
    expect(invokeFrom(first, liveIpc.getLatestFrame)).toEqual(frame);
    first.webContents.send.mockClear();
    setClients(1);
    expect(invokeFrom(first, liveIpc.getLatestFrame)).toBeNull();
    expect(first.webContents.send).toHaveBeenCalledWith(liveIpc.cleared);
    expect(first.webContents.send).toHaveBeenCalledWith(stageViewBridgeChannels.applyDisplayViewTransformRequested, null);
    first.close();
    await flush.mock.results[0]!.value;
    live.publishFrame({ ...frame, sequence: 2 });
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ sequence: 2 }));
    await invoke(stageViewBridgeChannels.focusStage);
    const reopened = windows[3]!;
    expect(reopened.setTitle).toHaveBeenCalledWith(expect.stringContaining("Tracking Host — face"));
    expect(reopened.webContents.send).toHaveBeenCalledWith(runtimeVariantBridgeChannels.statusChanged, expect.anything());
    expect(reopened.webContents.send).not.toHaveBeenCalledWith(liveIpc.frame, expect.anything());

    const latest = { ...frame, sequence: 3 };
    live.publishFrame(latest);
    expect(publish).toHaveBeenLastCalledWith(latest);
    setClients(0);
    await vi.advanceTimersByTimeAsync(1999);
    expect(invokeFrom(reopened, liveIpc.getLatestFrame)).toBeNull();
    expect(reopened.webContents.send).not.toHaveBeenCalledWith(liveIpc.frame, expect.anything());
    await vi.advanceTimersByTimeAsync(1);
    expect(invokeFrom(reopened, liveIpc.getLatestFrame)).toEqual(latest);
    expect(reopened.webContents.send).toHaveBeenCalledWith(liveIpc.frame, latest);
    expect(reopened.webContents.send).toHaveBeenCalledWith(stageViewBridgeChannels.applyDisplayViewTransformRequested, null);

    reopened.close();
    await flush.mock.results[1]!.value;
    await invoke(stageViewBridgeChannels.focusStage);
    expect(windows[4]!.webContents.send).toHaveBeenCalledWith(liveIpc.frame, latest);
    await shutdown();
  });

  it("releases the claimed slot if Electron fails to redirect userData", async () => {
    app.setPath.mockImplementationOnce(() => { throw new Error("path unavailable"); });
    start("--role=trackingHost");
    await ready();
    expect(showErrorBox).toHaveBeenCalledWith("Runtime Player", expect.stringContaining("path unavailable"));
    expect(existsSync(path.join(root, "slots", "tracking-default", runtimePlayerSlotLockFileName))).toBe(false);
    expect(windows).toHaveLength(0);
    expect(app.quit).toHaveBeenCalledOnce();
  });

  it("leaves another running process's slot untouched", async () => {
    const claim = acquireRuntimePlayerSlotLock({
      slotUserDataPath: path.join(root, "slots", "shared"),
      pid: process.ppid
    });
    if (!claim.ok) throw new Error("Could not create test slot");
    start("--role=autonomousHost", "--profile=shared");
    await ready();
    expect(showErrorBox).toHaveBeenCalledWith("Runtime Player", expect.stringContaining("already in use"));
    expect(app.setPath).not.toHaveBeenCalled();
    expect(windows).toHaveLength(0);
    app.emit("will-quit");
    expect(existsSync(claim.lock.lockFilePath)).toBe(true);
    claim.lock.release();
  });

  it("does not construct a Stage after an early quit before ready", async () => {
    start("--role=autonomousHost");
    const lock = path.join(userData, runtimePlayerSlotLockFileName);
    expect(existsSync(lock)).toBe(true);
    app.emit("before-quit", { preventDefault: vi.fn() });
    await setImmediate();
    app.emit("will-quit");
    await ready();
    expect(windows).toHaveLength(0);
    expect(existsSync(lock)).toBe(false);
    expect(showErrorBox).not.toHaveBeenCalled();
    expect(RuntimePlayerBrowserSourceServer.prototype.start).not.toHaveBeenCalled();
  });

  it("protects the previous framing after a failed legacy copy, including during quit", async () => {
    const slot = path.join(root, "slots", "tracking-default");
    const store = new RuntimePlayerWindowStateStore({ userDataPath: slot });
    await store.saveDocument(createEmptyRuntimePlayerWindowStateDocument());
    const original = await readFile(store.getWindowStateFilePath(), "utf8");
    vi.spyOn(legacy, "adoptRuntimePlayerLegacyDefaults").mockRejectedValueOnce(new Error("copy failed"));
    await launch("trackingHost");
    expect(await invoke(characters.read)).toMatchObject({
      status: { warningMessage: expect.stringContaining("migrate") }
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(invoke(stageViewBridgeChannels.getState)).toMatchObject({
      persistence: { status: "save-failed", warningMessages: [expect.stringContaining("previous framing")] }
    });
    await shutdown();
    expect(await readFile(store.getWindowStateFilePath(), "utf8")).toBe(original);
  });

  it("keeps repaired bounds through close and applies recovered settings without a previous model", async () => {
    const slot = path.join(root, "slots", "autonomous-default");
    const store = new RuntimePlayerWindowStateStore({ userDataPath: slot });
    const original = createEmptyRuntimePlayerWindowStateDocument();
    const stage = { bounds: { x: 4, y: 8, width: 480, height: 720 } };
    const control = { bounds: { x: 90, y: 80, width: 980, height: 760 } };
    const moved = { ...control.bounds, x: 128 };
    await mkdir(path.dirname(store.getWindowStateFilePath()), { recursive: true });
    await writeFile(store.getWindowStateFilePath(), "{");
    await launch();
    windows[1]!.emit("resize");
    windows[0]!.getBounds = () => moved;
    windows[0]!.emit("move");
    await store.saveDocument({
      ...original,
      windows: { stage, control },
      stageEnvironment: { alwaysOnTop: true },
      stageMotion: { settings: { ...original.stageMotion.settings, enabled: true } }
    });
    expect(await invoke(characters.retry)).toMatchObject({
      selectedModelId: null, displayedModelId: null, savedModelId: null, warningMessage: null
    });
    expect(windows[1]!.setAlwaysOnTop).toHaveBeenLastCalledWith(true);
    expect(invoke(stageViewBridgeChannels.getState)).toMatchObject({
      stageMotion: { settings: { enabled: true } }
    });
    windows[1]!.close();
    await shutdown();
    const saved = await new RuntimePlayerWindowStateStore({ userDataPath: slot }).getSnapshot();
    expect(saved.document).toMatchObject({
      windows: { stage, control: { bounds: moved } },
      stageEnvironment: { alwaysOnTop: true },
      stageMotion: { settings: { enabled: true } }
    });
  });

  it("finishes a pending retry of an incomplete window copy before the final window save", async () => {
    const slot = path.join(root, "slots", "tracking-default");
    await mkdir(path.join(slot, "window-state"), { recursive: true });
    const original = new RuntimePlayerWindowStateStore({ userDataPath: root });
    const repaired = {
      ...createEmptyRuntimePlayerWindowStateDocument(),
      windows: { stage: { bounds: { x: 73, y: 90, width: 567, height: 890 } } },
      stageEnvironment: { alwaysOnTop: true }
    };
    await original.saveDocument(repaired);
    await launch("trackingHost");
    expect(await invoke(characters.read)).toMatchObject({
      status: { warningMessage: expect.stringContaining("migrate") }
    });
    const retry = invoke(characters.retry);
    await shutdown();
    expect(await retry).toMatchObject({ warningMessage: null });
    const saved = await new RuntimePlayerWindowStateStore({ userDataPath: slot }).getSnapshot();
    expect(saved.document.windows).toEqual(repaired.windows);
    expect(saved.document.stageEnvironment).toEqual(repaired.stageEnvironment);
  });

  it("waits for migration writes on early quit and never constructs windows afterwards", async () => {
    const folder = path.join(root, "previous");
    await mkdir(folder);
    const slot = path.join(root, "slots", "autonomous-default");
    const store = new RuntimePlayerStartupStateStore({ userDataPath: slot });
    await store.saveLastRuntimeExportDirectory(folder);
    let finish!: () => void;
    let began!: () => void;
    const loading = new Promise<void>((resolve) => { began = resolve; });
    vi.spyOn(loader, "loadRuntimeExportDirectory").mockImplementationOnce(async () => {
      began();
      await new Promise<void>((resolve) => { finish = resolve; });
      return { directoryPath: folder, payload: model("previous") };
    });
    start("--role=autonomousHost");
    const initializing = ready();
    await loading;
    app.emit("before-quit", { preventDefault: vi.fn() });
    await setImmediate();
    expect(app.quit).not.toHaveBeenCalled();
    expect(existsSync(path.join(slot, runtimePlayerSlotLockFileName))).toBe(true);
    finish();
    await initializing;
    await setImmediate();
    expect(app.quit).toHaveBeenCalledOnce();
    expect(windows).toHaveLength(0);
    expect(showErrorBox).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(path.join(slot, "stage-selection", "runtime-player.json"), "utf8")))
      .toMatchObject({ selectedModelId: expect.any(String), migration: { state: "complete" } });
    app.emit("will-quit");
    expect(existsSync(path.join(slot, runtimePlayerSlotLockFileName))).toBe(false);
  });

  it("drains a pending output settings write and stops the sender before final quit", async () => {
    const settings = outputSettings.createOutputSettings(path.join(root, "slots", "autonomous-default"));
    vi.spyOn(outputSettings, "createOutputSettings").mockReturnValueOnce(settings);
    let finish!: () => void;
    const write = settings.save;
    const save = vi.spyOn(settings, "save").mockImplementation(async (kind, enabled) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      await write(kind, enabled);
    });
    const { lock } = await launch();
    const invokeSettings = await openSettings();
    await openTestExport(invokeSettings);
    const enabling = invokeSettings(outputs.setEnabled, "spout2", true);
    await setImmediate();
    expect(save).toHaveBeenCalledWith("spout2", true);
    const flush = vi.spyOn(RuntimePlayerWindowStateController.prototype, "flush");
    app.emit("before-quit", { preventDefault: vi.fn() });
    await flush.mock.results[0]!.value;
    expect(stopSender).toHaveBeenCalledOnce();
    expect(app.quit).not.toHaveBeenCalled();
    expect(existsSync(lock)).toBe(true);
    finish();
    await enabling;
    await setImmediate();
    expect(app.quit).toHaveBeenCalledOnce();
    expect(await settings.load("spout2")).toBe(true);
    app.emit("will-quit");
    expect(existsSync(lock)).toBe(false);
  });

  it("starts Control independently and waits for Browser shutdown before releasing the slot", async () => {
    const server = RuntimePlayerBrowserSourceServer.prototype;
    let finishStop!: () => void;
    const stop = vi.spyOn(server, "stop").mockReturnValueOnce(
      new Promise<void>((resolve) => { finishStop = resolve; })
    );
    const flush = vi.spyOn(RuntimePlayerWindowStateController.prototype, "flush");
    const compose = vi.spyOn(composition, "composeRuntimePlayerInputSubsystem");
    let finishStart!: () => void;
    const starting = new Promise<void>((resolve) => {
      vi.mocked(server.start).mockImplementationOnce(function (this: RuntimePlayerBrowserSourceServer) {
        resolve();
        return new Promise((finish) => { finishStart = () => finish(this.getStatus()); });
      });
    });
    start("--role=autonomousHost");
    await ready();
    await starting;
    expect(compose).toHaveBeenCalledOnce();
    expect(app.listenerCount("activate")).toBe(1);
    app.emit("before-quit", { preventDefault: vi.fn() });
    await flush.mock.results[0]!.value;
    await setImmediate();
    finishStart();
    await setImmediate();
    expect(stop).toHaveBeenCalledOnce();
    expect(handlers.has(outputs.getStatus)).toBe(false);
    expect(app.quit).not.toHaveBeenCalled();
    expect(existsSync(path.join(userData, runtimePlayerSlotLockFileName))).toBe(true);
    finishStop();
    await setImmediate();
    expect(app.quit).toHaveBeenCalledOnce();
    app.emit("will-quit");
    expect(existsSync(path.join(userData, runtimePlayerSlotLockFileName))).toBe(false);
    expect(showErrorBox).not.toHaveBeenCalled();
  });

  it("shuts down partially started services and releases the slot when renderer startup fails", async () => {
    const createManager = vi.spyOn(outputManagement, "createOutputManager");
    vi.spyOn(windowManagement, "loadRuntimePlayerWindows").mockImplementationOnce(async () => {
      const manager = createManager.mock.results[0]!.value as outputManagement.OutputManager;
      await manager.restore();
      await waitForChannelStartup();
      throw new Error("renderer unavailable");
    });
    const stop = vi.spyOn(RuntimePlayerBrowserSourceServer.prototype, "stop");
    const flush = vi.spyOn(RuntimePlayerWindowStateController.prototype, "flush");
    start("--role=autonomousHost");
    const lock = path.join(userData, runtimePlayerSlotLockFileName);
    await ready();
    expect(showErrorBox).toHaveBeenCalledWith("Runtime Player", expect.stringContaining("renderer unavailable"));
    expect(app.quit).toHaveBeenCalledOnce();
    app.emit("before-quit", { preventDefault: vi.fn() });
    await flush.mock.results[0]!.value;
    await setImmediate();
    expect(app.quit).toHaveBeenCalledTimes(2);
    expect(existsSync(lock)).toBe(true);
    app.emit("will-quit");
    expect(stop).toHaveBeenCalledOnce();
    expect(closeChannel).toHaveBeenCalledOnce();
    expect(disposeTray).toHaveBeenCalledOnce();
    expect(existsSync(lock)).toBe(false);
  });

  it("keeps an uncommitted autonomous model's frames and tuning out of both renderers", async () => {
    const old = model("old");
    const fresh = model("fresh");
    vi.spyOn(loader, "loadRuntimeExportDirectory")
      .mockResolvedValueOnce({ directoryPath: "old", payload: old })
      .mockResolvedValueOnce({ directoryPath: "fresh", payload: fresh });
    let started!: () => void;
    const loading = new Promise<void>((resolve) => { started = resolve; });
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => { finish = resolve; });
    const read = DynamicsTuningProfileStore.prototype.loadProfile;
    vi.spyOn(DynamicsTuningProfileStore.prototype, "loadProfile")
      .mockImplementationOnce(async function (this: DynamicsTuningProfileStore, payload) {
        started();
        await waiting;
        return read.call(this, payload);
      });
    const server = RuntimePlayerBrowserSourceServer.prototype;
    const publish = vi.spyOn(server, "publishRuntimeExportLoaded");
    const frame = vi.spyOn(server, "publishLiveParameterFrame");
    const tuning = vi.spyOn(server, "publishDynamicsTuningProfile");
    const motion = vi.spyOn(server, "publishStageDisplayState");
    await launch();
    const send = windows[1]!.webContents.send;
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ["old"] });
    const invokeSettings = await openSettings();
    const first = invokeSettings(exportsIpc.openDirectory);
    await loading;
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ["fresh"] });
    const second = invokeSettings(exportsIpc.openDirectory);
    await setImmediate();
    motion.mockClear();
    await vi.advanceTimersByTimeAsync(55);
    expect(invokeFrom(windows[1]!, liveIpc.getLatestFrame)).toBeNull();
    expect(invokeFrom(windows[1]!, tuningIpc.getEffectiveProfile)).toBeNull();
    expect(frame).not.toHaveBeenCalled();
    expect(motion).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalledWith(liveIpc.frame, expect.anything());
    expect(send).not.toHaveBeenCalledWith(stageViewBridgeChannels.applyDisplayViewTransformRequested, expect.anything());
    finish();
    expect(await first).toEqual({ result: "superseded" });
    expect(await second).toMatchObject({ result: "loaded" });
    await vi.advanceTimersByTimeAsync(55);
    expect(publish.mock.calls.map(([payload]) => payload.summary.packageId)).toEqual(["fresh"]);
    const previewFrames = send.mock.calls.filter(([channel]) => channel === liveIpc.frame);
    const previewProfiles = send.mock.calls.filter(([channel, profile]) =>
      channel === tuningIpc.effectiveProfileChanged && profile !== null
    );
    expect(frame.mock.calls.length).toBeGreaterThan(0);
    expect(frame.mock.calls.map(([value]) => value.runtimeExport.packageId))
      .toEqual(Array(frame.mock.calls.length).fill("fresh"));
    expect(previewFrames.map(([, value]) => value)).toEqual(frame.mock.calls.map(([value]) => value));
    // The browser reattaches with a single snapshot including the effective profile.
    expect(publish.mock.calls.map(([, , profile]) => profile?.exportIdentity.packageId)).toEqual(["fresh"]);
    expect(tuning.mock.calls.some(([profile]) => profile?.exportIdentity.packageId === "old")).toBe(false);
    expect(previewProfiles.map(([, profile]) => profile.exportIdentity.packageId)).toEqual(["fresh"]);
    await shutdown();
  });

  it("restores the slot, detaches the old model before loading and leaves no targets on failure", async () => {
    const first = path.join(root, "first");
    const second = path.join(root, "second");
    await mkdir(first);
    await mkdir(second);
    const slot = path.join(root, "slots", "autonomous-default");
    const store = new RuntimePlayerStartupStateStore({ userDataPath: slot });
    await store.saveLastRuntimeExportDirectory(first);
    const load = vi.spyOn(loader, "loadRuntimeExportDirectory")
      .mockResolvedValueOnce({ directoryPath: first, payload: model("first") })
      .mockResolvedValueOnce({ directoryPath: first, payload: model("first") })
      .mockImplementationOnce(async (directoryPath) => {
        // The new export may take time to read. Neither write path may still
        // address the first model during that gap.
        expect(channelBody).toBeNull();
        expect(invokeFrom(windows[1]!, exportsIpc.getLoadedPayload)).toBeNull();
        expect(invoke(browserSourceBridgeChannels.getStatus)).toMatchObject({
          latestFrame: null, runtimeExport: { state: "empty" }
        });
        return { directoryPath, payload: model("second") };
      })
      .mockRejectedValueOnce(new Error("Missing export"));
    const browser = RuntimePlayerBrowserSourceServer.prototype;
    const clearExport = vi.spyOn(browser, "clearRuntimeExport");
    const publish = vi.spyOn(browser, "publishRuntimeExportLoaded");
    const clearFrame = vi.spyOn(browser, "clearLatestFrame");
    const { input } = await launch();
    const clearInput = vi.spyOn(input, "clearRuntimeExport");

    const restored = await invoke(exportsIpc.restoreLastDirectory, { reason: "startup" });
    expect(restored)
      .toMatchObject({ result: "loaded", runtimeExport: { operation: "startup-restore" } });
    expect(load).toHaveBeenCalledWith(first);
    expect(channelBody).toMatchObject({ kind: "2d", parameters: [{ parameterId: "first" }] });
    expect(channelBody?.kind === "2d" && channelBody.slots.length).toBeGreaterThan(0);
    expect(showOpenDialog).not.toHaveBeenCalled();

    vi.clearAllMocks();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [second] });
    const invokeSettings = await openSettings();
    const opened = await invokeSettings(exportsIpc.openDirectory);
    expect(opened, JSON.stringify(opened)).toMatchObject({ result: "loaded" });
    expect(load).toHaveBeenCalledWith(second);
    expect(clearInput).toHaveBeenCalledBefore(load);
    // Clear the payload and live frame atomically, without showing a neutral pose first.
    expect(clearFrame).not.toHaveBeenCalledBefore(clearExport);
    expect(clearExport).toHaveBeenCalledBefore(load);
    expect(load).toHaveBeenCalledBefore(publish);
    expect(channelBody).toMatchObject({ kind: "2d", parameters: [{ parameterId: "second" }] });
    expect(windows[1]!.webContents.send).toHaveBeenCalledWith(exportsIpc.loadedPayload, model("second"));

    vi.clearAllMocks();
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [path.join(root, "missing")] });
    expect(await invokeSettings(exportsIpc.openDirectory)).toMatchObject({ result: "error" });
    expect(clearExport).toHaveBeenCalledExactlyOnceWith();
    expect(invoke(browserSourceBridgeChannels.getStatus)).toMatchObject({
      latestFrame: null, runtimeExport: { state: "empty" }
    });
    expect(publish).not.toHaveBeenCalled();
    expect(invokeFrom(windows[1]!, exportsIpc.getLoadedPayload)).toBeNull();
    expect(channelBody).toBeNull();
    const saved = await new RuntimePlayerStartupStateStore({ userDataPath: userData }).getSnapshot();
    expect(saved.document.lastRuntimeExportDirectory).toBe(first);
    const { list, status } = await invoke(characters.read) as Awaited<ReturnType<CharacterApi["read"]>>;
    expect(list?.models.find(entry => entry.modelId === status.selectedModelId)?.name).toBe("second");
    await shutdown();
  });

  it("reopens a closed preview, but Control close drains input and saves before will-quit releases the slot", async () => {
    const { lock, input, tuning, physiology } = await launch();
    const stop = vi.spyOn(RuntimePlayerBrowserSourceServer.prototype, "stop");
    const disconnect = vi.spyOn(input, "disconnect");
    const flushInput = vi.spyOn(input, "flushPendingProfileSave");
    const flushTuning = vi.spyOn(tuning, "flushPendingProfileSave");
    const flushPhysiology = vi.spyOn(physiology, "flushPendingProfileSave");
    const flushWindow = vi.spyOn(RuntimePlayerWindowStateController.prototype, "flush");
    windows[1]!.close();
    expect(app.quit).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    await invoke(stageViewBridgeChannels.focusStage);
    expect(windows[2]!.focus).toHaveBeenCalledOnce();

    windows[0]!.close();
    expect(windows[2]!.destroyed).toBe(true);
    expect(app.quit).toHaveBeenCalledOnce();
    await Promise.all(flushWindow.mock.results.map((result) => result.value));
    flushWindow.mockClear();
    let finishSave!: () => void;
    flushPhysiology.mockReturnValueOnce(new Promise<void>((resolve) => { finishSave = resolve; }));
    const preventDefault = vi.fn();
    app.emit("before-quit", { preventDefault });
    expect(flushWindow).toHaveBeenCalledOnce();
    await flushWindow.mock.results[0]!.value;
    await setImmediate();
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(flushInput).toHaveBeenCalledBefore(flushTuning);
    expect(flushTuning).toHaveBeenCalledBefore(flushPhysiology);
    expect(app.quit).toHaveBeenCalledOnce();
    finishSave();
    await setImmediate();
    expect(app.quit).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledOnce();
    expect(existsSync(lock)).toBe(true);
    app.emit("will-quit");
    expect(disposeTray).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    expect(closeChannel).toHaveBeenCalledOnce();
    expect(existsSync(lock)).toBe(false);
  });
});
