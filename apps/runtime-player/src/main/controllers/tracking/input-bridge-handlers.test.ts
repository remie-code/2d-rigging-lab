import { ipcMain } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inputBridgeChannels } from "../../../preload/input-bridge-channels";
import { bindSettingsWindow } from "../../window-management/control-ipc";
import type { RuntimePlayerInputStatus } from "../../../preload/input-bridge-contract";
import { registerInputBridgeHandlers, type RuntimePlayerInputReceiverFactory } from "./input-bridge-handlers";
import { RuntimePlayerInputSessionState } from "./input-session-state";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

type Handlers = Parameters<RuntimePlayerInputReceiverFactory>[0]["handlers"];

function setup() {
  const updates: RuntimePlayerInputStatus[] = [];
  const controlWindow = {
    isDestroyed: () => false,
    webContents: {
      mainFrame: {},
      isDestroyed: () => false,
      send: (channel: string, status: RuntimePlayerInputStatus) => {
        if (channel === inputBridgeChannels.statusChanged) updates.push(status);
      }
    }
  };
  const settings = { ...controlWindow, webContents: { ...controlWindow.webContents, mainFrame: {}, send: vi.fn() } };
  bindSettingsWindow(controlWindow as never, settings as never);
  let current!: Handlers;
  const registration = registerInputBridgeHandlers({
    windows: { controlWindow } as never,
    state: new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] }),
    createReceiver: ({ handlers }) => {
      current = handlers;
      return { start: async () => handlers.onListening(), stop: async () => {} };
    }
  });
  async function connect() {
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === inputBridgeChannels.connect)!;
    const sender = settings.webContents;
    await handler[1]({ sender, senderFrame: sender.mainFrame } as never, { receivePort: 52123 });
    return current;
  }
  return { ...registration, connect, updates };
}

function packet(receiver: Handlers) {
  receiver.onMessage("jawOpen-42|=head#1,2,3,0,0,0|", { address: "127.0.0.1", port: 52124 });
}

describe("tracking receiver status", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(ipcMain.handle).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("publishes stale exactly once after the latest packet and resumes on new input", async () => {
    const { connect, updates, disconnect } = setup();
    const receiver = await connect();
    packet(receiver);
    vi.advanceTimersByTime(100);
    packet(receiver);
    expect(updates.at(-1)).toMatchObject({ connectionState: "receiving", estimatedFps: 10, lastPacketAgeMs: 0 });
    vi.advanceTimersByTime(1000);
    expect(updates.at(-1)?.connectionState).toBe("receiving");
    vi.advanceTimersByTime(1);
    expect(updates.at(-1)?.connectionState).toBe("stale");
    expect(updates.at(-1)?.estimatedFps).toBeUndefined();
    expect(updates.at(-1)?.lastPacketAgeMs).toBeUndefined();
    vi.advanceTimersByTime(4000);
    expect(updates.filter(update => update.connectionState === "stale")).toHaveLength(1);
    packet(receiver);
    expect(updates.at(-1)).toMatchObject({ connectionState: "receiving", packetCount: 3, lastPacketAgeMs: 0 });
    vi.advanceTimersByTime(1001);
    expect(updates.filter(update => update.connectionState === "stale")).toHaveLength(2);
    await disconnect();
  });

  it("cancels pending diagnostics and stale notifications on disconnect and reconnect", async () => {
    const { connect, updates, disconnect, state } = setup();
    const first = await connect();
    packet(first);
    vi.advanceTimersByTime(20);
    packet(first);
    const next = await connect();
    expect(updates.at(-1)).toMatchObject({ connectionState: "listening", packetCount: 0 });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(500);
    packet(next);
    vi.advanceTimersByTime(20);
    packet(next);
    await disconnect();
    const idle = updates.at(-1)!;
    expect(idle.connectionState).toBe("idle");
    expect(idle.estimatedFps).toBeUndefined();
    expect(idle.lastPacketAgeMs).toBeUndefined();
    expect(idle.diagnostics.trackingFrame).toBeUndefined();
    expect(state.getDiagnostics().trackingFrame).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    const count = updates.length;
    vi.advanceTimersByTime(5000);
    expect(updates).toHaveLength(count);
  });

  it("does not overwrite the error state with the former receiving rate or stale timer", async () => {
    const { connect, updates, disconnect } = setup();
    const receiver = await connect();
    packet(receiver);
    vi.advanceTimersByTime(100);
    packet(receiver);
    receiver.onError(new Error("test receiver stopped"));
    const status = updates.at(-1)!;
    expect(status.connectionState).toBe("error");
    expect(status.estimatedFps).toBeUndefined();
    expect(status.lastPacketAgeMs).toBeUndefined();
    vi.advanceTimersByTime(2000);
    expect(updates.at(-1)).toBe(status);
    await disconnect();
  });

  it("ignores callbacks retained by a replaced or disconnected receiver", async () => {
    const { connect, updates, disconnect, state } = setup();
    const first = await connect();
    packet(first);
    const second = await connect();
    const fresh = updates.length;
    first.onListening();
    packet(first);
    first.onError(new Error("late"));
    first.onStartRequestChanged({ attempted: true, result: "sent" });
    expect(updates).toHaveLength(fresh);
    expect(state.getStatus()).toMatchObject({ connectionState: "listening", packetCount: 0 });
    expect(vi.getTimerCount()).toBe(0);
    packet(second);
    await disconnect();
    const count = updates.length;
    packet(second);
    second.onError(new Error("late"));
    expect(updates).toHaveLength(count);
    expect(state.getStatus().connectionState).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });
});
