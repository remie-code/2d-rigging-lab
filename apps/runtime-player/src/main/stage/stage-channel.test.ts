import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { channelBridgeChannels as ipc } from "../../preload/channel-bridge-channels";
import type { RuntimePlayerControlChannelActionResult, RuntimePlayerControlChannelStatus } from "../../preload/channel-bridge-contract";
import { RuntimePlayerControlChannelOverlayStore } from "../controllers/autonomous/control-channel/control-channel-overlay-store";
import { RuntimePlayerControlChannelConfigStore } from "../controllers/autonomous/control-channel/channel-config-store";
import { RuntimePlayerControlChannelDiagnosticLog } from "../controllers/autonomous/control-channel/fire-diagnostics";
import { bindSettingsWindow } from "../window-management/control-ipc";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { createStageChannel } from "./stage-channel";

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
vi.mock("electron", () => ({
  get ipcMain() { return { handle: handlers.set.bind(handlers), removeHandler: handlers.delete.bind(handlers) }; }
}));

// Exercise the real Channel and its loopback fallback without opening sockets.
const http = vi.hoisted(() => ({ createServer: vi.fn() }));
vi.mock("node:http", () => http);
const choosePort = vi.hoisted(() => vi.fn(async () => 49200));
vi.mock("../profile-slots/slot-preferred-port", () => ({ findFreeLoopbackPort: choosePort }));
const beforeWrite = vi.hoisted(() => vi.fn(async (_file: unknown) => {}));
vi.mock("node:fs/promises", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    async writeFile(...args: Parameters<typeof actual.writeFile>) {
      await beforeWrite(args[0]);
      return actual.writeFile(...args);
    }
  };
});

function mockServer() {
  const events = new EventEmitter();
  const listen = vi.fn(({ port }: { port: number }) => {
    events.emit("listening");
  });
  return Object.assign(events, {
    listen,
    address: () => ({ port: listen.mock.calls.at(-1)?.[0].port || 51000 }),
    close: vi.fn((done: () => void) => done())
  });
}

function fakeWindow() {
  return {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, mainFrame: {}, send: vi.fn() }
  } as unknown as RuntimePlayerWindowSet["controlWindow"];
}

const control = fakeWindow();
const settings = fakeWindow();
const stage = fakeWindow();
const token = "fixture_channel_token_123456789123";
const credentials = JSON.stringify({
  schemaVersion: "runtime-player-control-channel-config-v1", updatedAtIso: "2026-01-01T12:00:00Z",
  token, preferredPort: 48123
});
let slot: string;
let config: string;
let preference: string;
let current: Awaited<ReturnType<typeof createStageChannel>> | undefined;
let server: ReturnType<typeof mockServer>;
let lifetime: AbortController;
let overlayStore: RuntimePlayerControlChannelOverlayStore;

function invoke(channel: string, sender = control, ...args: unknown[]) {
  return handlers.get(channel)!({ sender: sender.webContents, senderFrame: sender.webContents.mainFrame }, ...args);
}
const status = (sender = control) => invoke(ipc.getStatus, sender) as RuntimePlayerControlChannelStatus;
const action = (channel: string, sender = control, ...args: unknown[]) =>
  invoke(channel, sender, ...args) as Promise<RuntimePlayerControlChannelActionResult>;

async function start({ tracking = false, custom = false, pending = false } = {}) {
  current = await createStageChannel({
    windows: { controlWindow: control, stageWindow: stage },
    userDataPath: slot, signal: lifetime.signal,
    preferredPort: custom ? { mode: "auto-assign" } : { mode: "fixed", port: 17309 },
    overlayStore: tracking ? null : overlayStore
  });
  if (!pending) await vi.waitFor(() => expect(status().busy).toBe(false), { interval: 5 });
  return current;
}

beforeEach(async () => {
  slot = await mkdtemp(path.join(os.tmpdir(), "player-stage-channel-"));
  await mkdir(path.join(slot, "channel"));
  config = path.join(slot, "channel", "channel-config.json");
  preference = path.join(slot, "channel", "auto-open.json");
  server = mockServer();
  http.createServer.mockReturnValue(server);
  lifetime = new AbortController();
  overlayStore = new RuntimePlayerControlChannelOverlayStore();
  vi.spyOn(RuntimePlayerControlChannelDiagnosticLog.prototype, "record").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  bindSettingsWindow(control, settings);
});

afterEach(async () => {
  vi.useRealTimers();
  beforeWrite.mockReset();
  await current?.dispose();
  current = undefined;
  handlers.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await rm(slot, { recursive: true, force: true });
});

describe("Channel lifetime per Stage", () => {
  it("keeps the endpoint out of every main-window IPC path, including the open reply", async () => {
    await writeFile(config, credentials);
    await start();
    expect(status(settings).endpointUrl).toContain(token);
    expect(status().endpointUrl).toBeNull();
    const closed = await action(ipc.closeChannel);
    const opened = await action(ipc.openChannel);
    expect(opened.status.connection.kind).toBe("open");
    expect(JSON.stringify([status(), closed, opened, vi.mocked(control.webContents.send).mock.calls])).not.toContain(token);
    expect(JSON.stringify(vi.mocked(settings.webContents.send).mock.calls)).toContain(token);
  });

  it("opens once, preserves credentials and applies the preference only on the next launch", async () => {
    await writeFile(config, credentials);
    const first = await start();
    await vi.waitFor(() => expect(status().busy).toBe(false));
    expect(status()).toMatchObject({ autoOpen: true, connection: { kind: "open" }, temporaryPort: false });
    expect(server.listen).toHaveBeenCalledWith({ host: "127.0.0.1", port: 48123 });
    expect((await action(ipc.setAutoOpen, settings, false)).status).toMatchObject({
      autoOpen: false, connection: { kind: "open" }, settingsError: null
    });
    await first.dispose();
    await start();
    expect(status()).toMatchObject({ autoOpen: false, connection: { kind: "closed" } });
    await action(ipc.setAutoOpen, settings, true);
    expect(server.listen).toHaveBeenCalledOnce();
    await action(ipc.openChannel);
    await action(ipc.closeChannel, settings);
    current!.setChannelModel(null);
    const reopened = fakeWindow();
    bindSettingsWindow(control, reopened);
    expect(status(reopened)).toMatchObject({ autoOpen: true, connection: { kind: "closed" } });
    expect(server.listen).toHaveBeenCalledTimes(2);
    expect(await readFile(config, "utf8")).toBe(credentials);
  });

  it("rejects other senders and child frames and synchronizes the two valid windows", async () => {
    await start();
    for (const name of [ipc.openChannel, ipc.closeChannel, ipc.getStatus, ipc.setAutoOpen]) {
      expect(() => invoke(name, stage)).toThrow();
      expect(() => handlers.get(name)!({ sender: settings.webContents, senderFrame: {} })).toThrow();
    }
    expect(() => invoke(ipc.setAutoOpen, control, false)).toThrow();
    expect(() => invoke(ipc.setAutoOpen, settings, 1)).toThrow();
    const result = await action(ipc.closeChannel, settings);
    const last = vi.mocked(control.webContents.send).mock.calls.at(-1);
    expect(last).toEqual(vi.mocked(settings.webContents.send).mock.calls.at(-1));
    expect(last).toMatchObject([ipc.statusChanged, { busy: false, connection: { kind: "closed" } }]);
    expect(result.status.revision).toBeGreaterThan((last![1] as RuntimePlayerControlChannelStatus).revision);
    bindSettingsWindow(control, fakeWindow());
    expect(() => invoke(ipc.getStatus, settings)).toThrow();
  });

  it("never creates or opens a Channel for tracking", async () => {
    await start({ tracking: true });
    expect(status()).toMatchObject({ available: false, autoOpen: null, endpointUrl: null });
    expect((await action(ipc.openChannel)).result).toBe("unavailable");
    expect((await action(ipc.setAutoOpen, settings, true)).result).toBe("unavailable");
    expect(http.createServer).not.toHaveBeenCalled();
    await expect(readFile(config)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports an actual bind failure without secrets and recovers via the temporary port", async () => {
    server.listen.mockImplementationOnce(() => {
      server.emit("error", Object.assign(new Error(token), { code: "EACCES" }));
    }).mockImplementationOnce(() => { server.emit("error", { code: "EADDRINUSE" }); });
    await writeFile(config, credentials);
    await start();
    await vi.waitFor(() => expect(status().busy).toBe(false));
    expect(status()).toMatchObject({ error: expect.any(String), connection: { kind: "closed" } });
    expect(JSON.stringify(status())).not.toContain(token);
    const retry = await action(ipc.openChannel, settings);
    expect(retry.status).toMatchObject({
      temporaryPort: true, error: null, connection: { kind: "open" },
      endpointUrl: expect.stringContaining(":51000/")
    });
    expect(await readFile(config, "utf8")).toBe(credentials);
  });

  it.each(["credentials", "port", "preference"])("protects invalid %s until repaired and reloaded", async kind => {
    const file = kind === "preference" ? preference : config;
    const invalid = kind === "port" ? credentials.replace("48123", "99999") : "{";
    await writeFile(file, invalid);
    await start();
    expect(http.createServer).not.toHaveBeenCalled();
    expect((await action(ipc.openChannel)).result).toBe("error");
    if (file === preference) {
      expect(status().autoOpen).toBeNull();
      expect((await action(ipc.setAutoOpen, settings, false)).result).toBe("error");
    }
    expect(await readFile(file, "utf8")).toBe(invalid);
    await writeFile(file, file === config ? credentials : JSON.stringify({ version: 1, enabled: false }));
    expect((await action(ipc.openChannel)).status).toMatchObject({
      connection: { kind: "open" }, settingsError: null, error: null
    });
    expect(server.listen).toHaveBeenCalledOnce();
  });

  it("keeps the last saved value when an edit fails and supports a subsequent save", async () => {
    await start();
    await writeFile(preference, "broken");
    const failed = await action(ipc.setAutoOpen, settings, false);
    expect(failed.status).toMatchObject({ autoOpen: true, settingsError: expect.any(String), error: null });
    expect(await readFile(preference, "utf8")).toBe("broken");
    await writeFile(preference, JSON.stringify({ version: 1, enabled: true }));
    expect((await action(ipc.setAutoOpen, settings, false)).status).toMatchObject({
      autoOpen: false, settingsError: null, connection: { kind: "open" }
    });
  });

  it("releases each connected client independently and returns to listening on the final disconnect", async () => {
    await start();
    await vi.waitFor(() => expect(status().busy).toBe(false));
    const release = vi.spyOn(overlayStore, "releaseAll");
    const connect = () => {
      const socket = Object.assign(new EventEmitter(), { write: vi.fn() });
      server.emit("upgrade", { url: status(settings).endpointUrl, headers: { "sec-websocket-key": "key" } }, socket);
      return socket;
    };
    const first = connect(), second = connect();
    first.emit("end");
    expect(release).toHaveBeenCalledWith(expect.any(Number), 1);
    expect(status().connection.kind).toBe("connected");
    second.emit("close");
    expect(release).toHaveBeenCalledWith(expect.any(Number), 2);
    expect(status().connection.kind).toBe("open");
    expect(status().recentEvents.map(e => e.kind)).toEqual(["disconnected", "disconnected", "connected", "connected"]);
  });

  it("aborts before initialization without opening a port", async () => {
    lifetime.abort();
    await expect(start()).rejects.toThrow();
    expect(http.createServer).not.toHaveBeenCalled();
  });

  it.each(["disabled", "unreadable"])("skips initial credentials and port selection when %s", async reason => {
    await writeFile(preference, reason === "disabled" ? JSON.stringify({ version: 1, enabled: false }) : "{");
    await start({ custom: true });
    expect(choosePort).not.toHaveBeenCalled();
    expect(http.createServer).not.toHaveBeenCalled();
    await expect(readFile(config)).rejects.toMatchObject({ code: "ENOENT" });
    if (reason === "disabled") {
      expect((await action(ipc.openChannel)).result).toBe("ok");
      expect(choosePort).toHaveBeenCalledOnce();
    }
  });

  it("waits for an in-flight first credential write but cancels the delayed bind", async () => {
    let finish!: () => void;
    beforeWrite.mockImplementation(async file => {
      if (file === config) await new Promise<void>(done => { finish = done; });
    });
    const channel = await start({ pending: true });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    lifetime.abort();
    const released = vi.fn();
    const disposing = channel.dispose().then(released);
    await new Promise<void>(done => setImmediate(done));
    expect(released).not.toHaveBeenCalled();
    finish();
    await disposing;
    expect(JSON.parse(await readFile(config, "utf8")).preferredPort).toBe(17310);
    expect(http.createServer).not.toHaveBeenCalled();
  });

  it("allows graceful close, refuses late upgrades and destroys unresponsive peers after a grace period", async () => {
    const channel = await start();
    const request = { url: status(settings).endpointUrl, headers: { "sec-websocket-key": "key" } };
    const socket = Object.assign(new EventEmitter(), { write: vi.fn(), end: vi.fn(), destroy: vi.fn() });
    server.emit("connection", socket);
    server.emit("upgrade", request, socket);
    expect(status().connection.kind).toBe("connected");
    server.close.mockImplementationOnce(done => { socket.destroy.mockImplementation(done); });
    vi.useFakeTimers();
    const disposing = channel.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.end).toHaveBeenCalledOnce();
    const late = { destroy: vi.fn() };
    server.emit("upgrade", request, late);
    expect(late.destroy).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(999);
    expect(socket.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await disposing;
    expect(socket.destroy).toHaveBeenCalledOnce();
  });

  it("does not write credentials when the slot is released during first port selection", async () => {
    const store = new RuntimePlayerControlChannelConfigStore({
      userDataPath: slot,
      createPreferredPort: async () => { lifetime.abort(); return 48123; }
    });
    await expect(store.getOrCreateConfig(lifetime.signal)).rejects.toThrow();
    await expect(readFile(config)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("discards a queued reopen when quitting and waits for the existing port to be released", async () => {
    await start();
    await vi.waitFor(() => expect(status().busy).toBe(false));
    let finish!: () => void;
    server.close.mockImplementationOnce(done => { finish = done; });
    const stopping = action(ipc.closeChannel);
    const queued = action(ipc.openChannel);
    await vi.waitFor(() => expect(server.close).toHaveBeenCalledOnce());
    lifetime.abort();
    const disposing = current!.dispose();
    finish();
    await disposing;
    expect((await stopping).result).toBe("ok");
    expect((await queued).result).toBe("error");
    expect(server.listen).toHaveBeenCalledOnce();
    expect(server.close).toHaveBeenCalledOnce();
  });

  it.each(["stop", "shutdown"])("drains an in-flight listen on %s", async (operation) => {
    server.listen.mockImplementationOnce(() => {});
    const channel = await start({ pending: true });
    await vi.waitFor(() => expect(server.listen).toHaveBeenCalledOnce());
    expect(status().busy).toBe(true);
    const stop = operation === "stop" ? action(ipc.closeChannel) : undefined;
    if (!stop) lifetime.abort();
    const finished = stop ?? channel.dispose();
    if (!stop) expect(channel.dispose()).toBe(finished);
    expect(server.close).not.toHaveBeenCalled();
    server.emit("listening");
    await finished;
    expect(server.close).toHaveBeenCalledOnce();
    if (stop) expect(status().connection.kind).toBe("closed");
    else expect(handlers.size).toBe(0);
  });

  it("drains accepted preference writes in order even when shutdown begins immediately", async () => {
    const channel = await start();
    const first = action(ipc.setAutoOpen, settings, true);
    const last = action(ipc.setAutoOpen, settings, false);
    lifetime.abort();
    await channel.dispose();
    expect((await first).result).toBe("ok");
    expect((await last).result).toBe("ok");
    expect(JSON.parse(await readFile(preference, "utf8"))).toEqual({ version: 1, enabled: false });
    expect(server.close).toHaveBeenCalledOnce();
  });
});
