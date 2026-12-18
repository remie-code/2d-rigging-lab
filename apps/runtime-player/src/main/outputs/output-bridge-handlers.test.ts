import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";
import { outputBridgeChannels as channels } from "../../preload/output-bridge-channels";
import { createOutputBridge } from "../../preload/output-bridge";
import { registerOutputBridgeHandlers } from "./output-bridge-handlers";
import { createOutputManager } from "./output-manager";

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
    const start = vi.fn(async () => {}).mockRejectedValueOnce(new Error("busy"));
    const manager = createOutputManager({
      slotUserDataPath: "unused",
      settings: { load: async () => false, save: async () => {} },
      browser: { start: async () => {}, stop: async () => {} },
      spout2: { senderName: "stage-1", start, stop: async () => {} },
      connectOutput: () => () => {}
    });
    const registration = registerOutputBridgeHandlers({ manager, controlWindow });
    const event = { sender, senderFrame };
    invoke.mockImplementation(async (channel: string, ...args: unknown[]) => main.get(channel)!(event, ...args));
    const api = createOutputBridge();
    const listener = vi.fn();
    const unsubscribe = api.onStatusChanged(listener);
    for (const handler of main.values()) {
      for (const invalid of [{ sender: {}, senderFrame }, { sender, senderFrame: {} }, { sender }]) {
        expect(() => handler(invalid, "browser", true)).toThrow("Control");
      }
    }
    expect(() => main.get(channels.setEnabled)!(event, "spout2", 1)).toThrow("設定");
    expect(() => main.get(channels.setEnabled)!(event, "__proto__", true)).toThrow("出力先");
    expect(() => main.get(channels.retry)!(event, "../browser")).toThrow("出力先");
    await manager.restore();
    expect(await api.getStatus()).toEqual(manager.getStatus());
    expect((await api.setEnabled("spout2", true)).spout2.error).toBe("busy");
    expect((await api.retry("spout2")).spout2.state).toBe("running");
    expect(listener).toHaveBeenLastCalledWith(manager.getStatus());
    unsubscribe();
    expect(renderer.size).toBe(0);
    destroyed = true;
    await expect(api.getStatus()).rejects.toThrow("Control");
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
