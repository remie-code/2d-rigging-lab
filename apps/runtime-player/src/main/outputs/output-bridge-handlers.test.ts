import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserWindow } from "electron";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { defaultStageFrame } from "../../shared/stage-frame";
import { outputBridgeChannels as channels } from "../../preload/output-bridge-channels";
import { createOutputBridge } from "../../preload/output-bridge";
import { registerOutputBridgeHandlers } from "./output-bridge-handlers";
import { createOutputManager } from "./output-manager";
import { bindSettingsWindow } from "../window-management/control-ipc";

type Handler = (event: unknown, ...args: unknown[]) => unknown;
const { main, renderer, invoke } = vi.hoisted(() => ({
  main: new Map<string, Handler>(),
  renderer: new Map<string, Handler>(),
  invoke: vi.fn()
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => main.set(channel, handler),
    removeHandler: (channel: string) => main.delete(channel)
  },
  ipcRenderer: {
    invoke,
    on: (channel: string, handler: Handler) => renderer.set(channel, handler),
    removeListener: (channel: string, handler: Handler) => {
      if (renderer.get(channel) === handler) renderer.delete(channel);
    }
  }
}));

describe("output control bridge", () => {
  it("accepts only the live Control main frame and typed actions, removing IPC and event subscriptions", async () => {
    const senderFrame = {};
    let destroyed = false;
    const sender = {
      isDestroyed: () => destroyed,
      mainFrame: senderFrame,
      send: vi.fn((channel: string, payload: unknown) => renderer.get(channel)?.({}, payload))
    };
    const controlWindow = { isDestroyed: () => false, webContents: sender } as unknown as BrowserWindow;
    const settings = { ...sender, mainFrame: {}, send: vi.fn() };
    bindSettingsWindow(controlWindow, { isDestroyed: () => false, webContents: settings } as unknown as BrowserWindow);
    const start = vi.fn(async () => {}).mockRejectedValueOnce(new Error("busy"));
    const slotUserDataPath = await mkdtemp(path.join(tmpdir(), "output-bridge-"));
    onTestFinished(() => rm(slotUserDataPath, { recursive: true, force: true }));
    const manager = createOutputManager({
      slotUserDataPath,
      settings: { load: async () => false, save: async () => {} },
      browser: { start: async () => {}, stop: async () => {} },
      spout2: { senderName: "stage-1", start, stop: async () => {} },
      connectOutput: () => () => {}
    });
    const registration = registerOutputBridgeHandlers({ manager, controlWindow });
    const event = { sender: settings, senderFrame: settings.mainFrame };
    const fromMain = { sender, senderFrame };
    for (const key of ["setFrame", "retryFrame", "setEnabled"] as const) {
      expect(() => main.get(channels[key])!(fromMain)).toThrow("ウィンドウ");
    }
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => main.get(channel)!(event, ...args));
    const api = createOutputBridge();
    const listener = vi.fn();
    const unsubscribe = api.onStatusChanged(listener);
    for (const handler of main.values()) {
      for (const invalid of [{ sender: {}, senderFrame }, { sender, senderFrame: {} }, { sender }]) {
        expect(() => handler(invalid, "browser", true)).toThrow("ウィンドウ");
      }
    }
    expect(() => main.get(channels.setEnabled)!(event, "spout2", 1)).toThrow("設定");
    expect(() => main.get(channels.setEnabled)!(event, "__proto__", true)).toThrow("出力先");
    expect(() => main.get(channels.retry)!(event, "../browser")).toThrow("出力先");
    await manager.restore();
    expect(main.get(channels.getStatus)!({ sender: settings, senderFrame: settings.mainFrame })).toEqual(manager.getStatus());
    expect(settings.send).toHaveBeenCalledWith(channels.statusChanged, manager.getStatus());
    expect(await api.getStatus()).toEqual(manager.getStatus());
    const frame = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };
    expect((await api.setFrame({ ...frame, pixelHeight: 1279 })).frameError).toBeTruthy();
    expect(manager.getFrame()).toEqual(defaultStageFrame);
    expect(await api.setFrame(frame)).toMatchObject({ frame, frameError: null });
    expect(listener).toHaveBeenLastCalledWith(manager.getStatus());
    expect(await api.retryFrame()).toMatchObject({ frame, frameError: null });
    expect(invoke).toHaveBeenCalledWith(channels.setFrame, frame);
    expect(invoke).toHaveBeenCalledWith(channels.retryFrame);
    expect((await api.setEnabled("spout2", true)).spout2.error).toBe("busy");
    expect(await main.get(channels.retry)!(fromMain, "spout2")).toMatchObject({ spout2: { state: "running" } });
    expect(listener).toHaveBeenLastCalledWith(manager.getStatus());
    await api.setEnabled("spout2", false);
    const secret = "http://127.0.0.1:23456/stage?token=private-test";
    start.mockRejectedValueOnce(new Error(secret));
    const reply = await api.setEnabled("spout2", true);
    expect(reply.spout2.state).toBe("error");
    expect(JSON.stringify([reply, await api.getStatus(), listener.mock.calls, settings.send.mock.calls])).not.toContain("private-test");
    vi.spyOn(manager, "retry").mockRejectedValueOnce(new Error(secret));
    await expect(api.retry("spout2")).rejects.toThrow("状態を再取得");
    unsubscribe();
    expect(renderer.size).toBe(0);
    destroyed = true;
    await expect(api.getStatus()).rejects.toThrow("ウィンドウ");
    sender.send.mockClear();
    await manager.setEnabled("spout2", false);
    expect(sender.send).not.toHaveBeenCalled();
    registration.dispose();
    expect(main.size).toBe(0);
    destroyed = false;
    await manager.setEnabled("browser", true);
    expect(sender.send).not.toHaveBeenCalled();
    await manager.dispose();
  });
});
