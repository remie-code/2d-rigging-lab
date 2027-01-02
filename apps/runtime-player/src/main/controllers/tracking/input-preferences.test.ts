import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ipcMain, type BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inputBridgeChannels as input } from "../../../preload/input-bridge-channels";
import { inputPreferencesBridgeChannels as prefs } from "../../../preload/input-preferences-bridge-channels";
import { bindSettingsWindow } from "../../window-management/control-ipc";
import { registerInputBridgeHandlers, type RuntimePlayerInputReceiverFactory } from "./input-bridge-handlers";
import { registerInputPreferences } from "./input-preferences";
import { RuntimePlayerInputSessionState } from "./input-session-state";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));
let root: string;
let path: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "tracking-preferences-"));
  path = join(root, "input-preferences.json");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function windowStub() {
  return {
    isDestroyed: vi.fn(() => false),
    webContents: { mainFrame: {}, send: vi.fn(), isDestroyed: () => false }
  };
}
const defaults = { autoReceive: true, motionMirror: true, trackedStance: true, receivePort: 49983, iphoneHost: "" };
const saved = { ...defaults, version: 1, receivePort: 52034, iphoneHost: "127.0.0.1", motionMirror: false };

function setup() {
  const control = windowStub();
  const settings = windowStub();
  const controlWindow = control as unknown as BrowserWindow;
  const bind = (target: typeof control) => bindSettingsWindow(controlWindow, target as unknown as BrowserWindow);
  bind(settings);
  const onMirrorChanged = vi.fn();
  vi.mocked(ipcMain.handle).mockClear();
  const onThreeDMotionChanged = vi.fn();
  const preferences = registerInputPreferences({ controlWindow, userDataPath: root, onMirrorChanged, onThreeDMotionChanged });
  const stop = vi.fn(async () => {});
  const createReceiver = vi.fn<RuntimePlayerInputReceiverFactory>(({ handlers }) => ({
    start: async () => handlers.onListening(), stop
  }));
  const bridge = registerInputBridgeHandlers({
    windows: { controlWindow } as never, createReceiver, getPreferences: preferences.getStatus,
    state: new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] })
  });
  function invoke(channel: string, request?: unknown, sender = settings.webContents, senderFrame = sender.mainFrame) {
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([key]) => key === channel)![1];
    return handler({ sender, senderFrame } as never, request);
  }
  return { ...bridge, control, settings, preferences, createReceiver, stop, invoke, bind, onMirrorChanged, onThreeDMotionChanged };
}

describe("tracking preferences and receiver lifecycle", () => {
  it("defaults legacy settings to linked stance and restores OFF without resetting mirror or hands", async () => {
    const { trackedStance, ...legacy } = saved;
    await writeFile(path, JSON.stringify(legacy));
    const h = setup();
    expect((await h.preferences.getStatus()).preferences.trackedStance).toBe(true);
    h.onThreeDMotionChanged.mockClear();
    h.onMirrorChanged.mockClear();
    await h.invoke(prefs.update, { trackedStance: false });
    expect(h.onThreeDMotionChanged).toHaveBeenCalledOnce();
    expect(h.onMirrorChanged).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ ...saved, trackedStance: false });
    await h.preferences.close();
    const reopened = setup();
    await reopened.preferences.getStatus();
    expect(reopened.preferences.getTrackedStance()).toBe(false);
    await reopened.invoke(prefs.update, { trackedStance });
    expect(reopened.preferences.getTrackedStance()).toBe(true);
  });

  it.each([true, false])("shares a pending start across windows and autoReceive=%s", async autoReceive => {
    await writeFile(path, JSON.stringify({ ...saved, autoReceive }));
    const h = setup();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    h.createReceiver.mockImplementationOnce(({ handlers }) => ({
      start: async () => { await gate; handlers.onListening(); }, stop: h.stop
    }));
    const automatic = h.startAutoReceive();
    const controlStart = h.invoke(input.connect, undefined, h.control.webContents);
    await vi.waitFor(() => expect(h.createReceiver).toHaveBeenCalledOnce());
    const settingsStart = h.invoke(input.connect);
    release();
    await Promise.all([automatic, controlStart, settingsStart]);
    await h.invoke(input.connect);
    expect(h.state.getStatus().connectionState).toBe("listening");
    h.createReceiver.mock.calls[0]![0].handlers.onMessage("=head#1,2,3,0,0,0|", { address: "127.0.0.1", port: 52035 });
    await h.invoke(input.connect);
    expect(h.state.getStatus().packetCount).toBe(1);
    expect(h.createReceiver).toHaveBeenCalledOnce();
    expect(h.stop).not.toHaveBeenCalled();
    expect(() => h.invoke(input.connect, { receivePort: 52036 }, h.control.webContents)).toThrow();
    expect(() => h.invoke(input.connect, {}, h.control.webContents)).toThrow();
    await h.invoke(input.connect, { receivePort: 52036 });
    expect(h.createReceiver).toHaveBeenCalledTimes(2);
    expect(h.stop).toHaveBeenCalledOnce();
    await h.disconnect();
  });

  it("allows control to re-read repaired settings without a write or automatic restart", async () => {
    await writeFile(path, "{");
    const h = setup();
    await h.startAutoReceive();
    const control = h.control.webContents;
    expect(await h.invoke(prefs.getStatus, undefined, control)).toMatchObject({ saveState: "read-error" });
    expect(() => h.invoke(prefs.reload, undefined, control)).toThrow();
    expect(await readFile(path, "utf8")).toBe("{");
    await writeFile(path, JSON.stringify(saved));
    expect(await h.invoke(prefs.getStatus, undefined, control)).toMatchObject({ saveState: "saved", preferences: { receivePort: 52034 } });
    expect(h.createReceiver).not.toHaveBeenCalled();
    await h.invoke(input.connect, undefined, control);
    expect(h.state.getStatus().receivePort).toBe(52034);
    await h.disconnect();
  });

  it("starts only once, uses new settings on explicit retry and never reopens with a window", async () => {
    const h = setup();
    expect(h.createReceiver).not.toHaveBeenCalled();
    await Promise.all([h.startAutoReceive(), h.startAutoReceive()]);
    expect(h.createReceiver).toHaveBeenCalledOnce();
    expect(h.state.getStatus()).toMatchObject({ receivePort: 49983, connectionState: "listening" });
    expect(await h.invoke(prefs.getStatus, undefined, h.control.webContents)).toMatchObject({ preferences: defaults });
    await h.invoke(prefs.update, { receivePort: 52034, iphoneHost: " 127.0.0.1 ", motionMirror: false });
    expect(h.state.getStatus().receivePort).toBe(49983);
    expect(h.onMirrorChanged).toHaveBeenCalledOnce();
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(saved);
    await h.invoke(input.disconnect, undefined, h.control.webContents);
    h.settings.isDestroyed.mockReturnValue(true);
    const replacement = windowStub();
    h.bind(replacement);
    await h.startAutoReceive();
    expect(h.createReceiver).toHaveBeenCalledOnce();
    expect(() => h.invoke(input.connect)).toThrow();
    await h.invoke(input.connect, undefined, replacement.webContents);
    expect(h.state.getStatus()).toMatchObject({ connectionState: "listening", receivePort: 52034, iphoneHost: "127.0.0.1" });
    expect(h.control.webContents.send.mock.calls.at(-1)).toEqual(replacement.webContents.send.mock.calls.at(-2));
    expect(replacement.webContents.send.mock.calls.at(-1)?.[0]).toBe(input.diagnosticsChanged);
    expect(h.control.webContents.send.mock.calls.some(([key]) => key === input.diagnosticsChanged)).toBe(false);
    for (const channel of [input.copyDiagnostics, input.getDiagnostics]) {
      expect(() => h.invoke(channel, undefined, h.control.webContents)).toThrow();
      expect(h.invoke(channel, undefined, replacement.webContents)).toBeDefined();
    }
    await h.disconnect();
    expect(h.stop).toHaveBeenCalledTimes(2);
    await h.invoke(input.connect, undefined, replacement.webContents);
    expect(h.createReceiver).toHaveBeenCalledTimes(2);
  });

  it("restores opt-out and mirror independently, preserving manual start", async () => {
    await writeFile(path, JSON.stringify({ ...saved, autoReceive: false }));
    const h = setup();
    await h.startAutoReceive();
    expect(h.preferences.getMotionMirror()).toBe(false);
    expect(h.createReceiver).not.toHaveBeenCalled();
    await h.invoke(input.connect);
    expect(h.state.getStatus()).toMatchObject({ receivePort: 52034, connectionState: "listening" });
    await h.disconnect();
  });

  it("blocks automatic start and replacement on read error until explicit recovery", async () => {
    await writeFile(path, "{");
    const h = setup();
    await h.startAutoReceive();
    expect(h.createReceiver).not.toHaveBeenCalled();
    expect(await h.invoke(prefs.update, { motionMirror: false })).toMatchObject({ saveState: "read-error" });
    await h.invoke(prefs.retrySave);
    expect(await readFile(path, "utf8")).toBe("{");
    await writeFile(path, JSON.stringify(saved));
    expect(await h.invoke(prefs.reload)).toMatchObject({ saveState: "saved", preferences: { motionMirror: false } });
    await h.startAutoReceive();
    expect(h.createReceiver).not.toHaveBeenCalled();
    await h.invoke(input.connect);
    expect(h.state.getStatus().receivePort).toBe(52034);
    await h.disconnect();
  });

  it("retains applied edits after save failure, retries and drains ordered writes on shutdown", async () => {
    const h = setup();
    await h.invoke(prefs.getStatus);
    await mkdir(path);
    expect(await h.invoke(prefs.update, { motionMirror: false })).toMatchObject({ saveState: "save-error" });
    expect(h.preferences.getMotionMirror()).toBe(false);
    await rmdir(path);
    expect(await h.invoke(prefs.retrySave)).toMatchObject({ saveState: "saved" });
    const writes = [h.invoke(prefs.update, { receivePort: 52030 }), h.invoke(prefs.update, { receivePort: 52034 }),
      h.invoke(prefs.update, { iphoneHost: "127.0.0.1" })];
    await vi.waitFor(() => expect(h.settings.webContents.send.mock.calls.filter(
      ([key, value]) => key === prefs.statusChanged && value.saveState === "saving")).toHaveLength(5));
    await h.preferences.close();
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(saved);
    await Promise.all(writes);
  });

  it("rejects forged senders, subframes, control updates and malformed patches", async () => {
    const h = setup();
    for (const [, handler] of vi.mocked(ipcMain.handle).mock.calls) {
      await expect(Promise.resolve().then(() => handler({} as never))).rejects.toThrow();
    }
    expect(() => h.invoke(input.disconnect, undefined, windowStub().webContents)).toThrow();
    expect(() => h.invoke(input.disconnect, undefined, h.settings.webContents, {})).toThrow();
    await expect(h.invoke(prefs.update, { autoReceive: false }, h.control.webContents)).rejects.toThrow();
    for (const bad of [{ receivePort: 0 }, { iphoneHost: "bad host" }, { autoReceive: 1 }, { trackedStance: "automatic" }, { trackedStance: null }, { version: 2 }, []]) {
      await expect(h.invoke(prefs.update, bad)).rejects.toThrow();
    }
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
    expect(h.createReceiver).not.toHaveBeenCalled();
  });

  it("honors stop during the initial read and ignores late bind failure after manual retry", async () => {
    const h = setup();
    const initial = h.startAutoReceive();
    await h.invoke(input.disconnect);
    await initial;
    expect(h.createReceiver).not.toHaveBeenCalled();
    let fail!: (reason: Error) => void;
    const bind = new Promise<void>((_, reject) => { fail = reject; });
    h.createReceiver.mockReturnValueOnce({ start: () => bind, stop: h.stop });
    const delayed = h.invoke(input.connect);
    await vi.waitFor(() => expect(h.createReceiver).toHaveBeenCalledOnce());
    await h.invoke(input.disconnect);
    await h.invoke(input.connect);
    fail(new Error("late bind"));
    await delayed;
    expect(h.state.getStatus().connectionState).toBe("listening");
    await h.disconnect();
  });

  it("reports a bind failure with its actual port and accepts an explicit retry", async () => {
    await writeFile(path, JSON.stringify(saved));
    const h = setup();
    h.createReceiver.mockReturnValueOnce({ start: async () => { throw new Error("busy"); }, stop: h.stop });
    await h.startAutoReceive();
    expect(h.state.getStatus()).toMatchObject({ connectionState: "error", receivePort: 52034, errorMessage: "busy" });
    await h.invoke(input.connect);
    expect(h.state.getStatus().connectionState).toBe("listening");
    await h.disconnect();
  });
});
