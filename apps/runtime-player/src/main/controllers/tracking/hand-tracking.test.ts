import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ipcMain } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handTrackingBridgeChannels as hand } from "../../../preload/hand-tracking-bridge-channels";
import { inputBridgeChannels as face } from "../../../preload/input-bridge-channels";
import { bindSettingsWindow } from "../../window-management/control-ipc";
import { MissingHandModelError, type HandNative, type HandNativeExit } from "./hand-native";
import { registerHandTracking } from "./hand-tracking";
import { registerInputBridgeHandlers } from "./input-bridge-handlers";
import { RuntimePlayerInputSessionState } from "./input-session-state";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

const preferences = { enabled: true, cameraId: "fixture-camera" };
const saved = JSON.stringify({ version: 1, ...preferences });
let root: string;
let path: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "hands-"));
  path = join(root, "hand-tracking.json");
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

function windowStub() {
  return Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), {
      mainFrame: {}, isDestroyed: () => false, send: vi.fn()
    })
  });
}

function setup() {
  vi.mocked(ipcMain.handle).mockClear();
  const control = windowStub(), settings = windowStub();
  bindSettingsWindow(control as never, settings as never);
  function invoke(channel: string, value?: unknown, sender = settings.webContents) {
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([key]) => key === channel)![1];
    return handler({ sender, senderFrame: sender.mainFrame } as never, value);
  }
  const start = vi.fn((options: Parameters<HandNative["start"]>[0]) => {
    let exit!: (reason: HandNativeExit) => void;
    const closed = new Promise<HandNativeExit>(resolve => { exit = resolve; });
    return {
      options, closed, exit, setPreview: vi.fn(),
      stop: vi.fn(async () => { exit("stopped"); await closed; })
    };
  });
  const native = { start, list: vi.fn(async () => [{ id: preferences.cameraId, name: "Synthetic" }]) };
  let mirror = false;
  const hands = registerHandTracking({
    controlWindow: control as never, userDataPath: root, native, getMotionMirror: () => mirror
  });
  const channel = { begin: vi.fn(() => true), stop: vi.fn(() => true), submit: vi.fn(() => true) };
  const current = () => start.mock.results.at(-1)!.value as ReturnType<typeof start>;
  const flip = () => { mirror = !mirror; hands.refreshMotionMirror(); };
  return { hands, invoke, control, settings, channel, native, start, current, flip };
}

it("keeps a disabled slot private, validates patches, restores the selected camera after restart", async () => {
  const h = setup();
  h.hands.bind(h.channel);
  h.hands.connect();
  expect(await h.invoke(hand.getStatus)).toMatchObject({ state: "off", connected: true });
  expect(h.start).not.toHaveBeenCalled();
  expect(h.native.list).not.toHaveBeenCalled();
  for (const patch of [{ cameraId: " " }, { enabled: 1 }, { cameraId: "x\n" }, { version: 2 }]) {
    await expect(h.invoke(hand.update, patch)).rejects.toThrow();
  }
  for (const key of [hand.update, hand.listCameras, hand.setPreview]) {
    await expect(Promise.resolve().then(() => h.invoke(key, true, h.control.webContents))).rejects.toThrow();
  }
  expect(await h.invoke(hand.listCameras)).toHaveLength(1);
  await Promise.all([h.invoke(hand.update, { enabled: true }), h.invoke(hand.update, { cameraId: preferences.cameraId })]);
  expect(h.start).toHaveBeenCalledOnce();
  await h.hands.close();
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(JSON.parse(saved));
  const next = setup();
  next.hands.connect();
  await next.invoke(hand.getStatus);
  next.hands.bind();
  expect(next.start).not.toHaveBeenCalled();
  next.hands.bind(next.channel);
  await Promise.resolve();
  expect(next.current().options.id).toBe(preferences.cameraId);
  await next.hands.close();
});

it("never overwrites unreadable settings or opens the camera on read failure", async () => {
  await writeFile(path, "{");
  const h = setup();
  h.hands.connect();
  h.hands.bind(h.channel);
  expect(await h.invoke(hand.update, preferences)).toMatchObject({ state: "error", saveState: "read-error" });
  expect(await readFile(path, "utf8")).toBe("{");
  expect(h.start).not.toHaveBeenCalled();
  await h.hands.close();
});

it("keeps the applied setting on save failure, retries the same edit and stops during load", async () => {
  const h = setup();
  await h.invoke(hand.getStatus);
  await mkdir(path);
  expect(await h.invoke(hand.update, preferences)).toMatchObject({ saveState: "save-error" });
  await rm(path, { recursive: true });
  expect(await h.invoke(hand.update, preferences)).toMatchObject({ saveState: "saved" });
  await h.hands.close();
  const next = setup();
  next.hands.bind(next.channel);
  next.hands.connect();
  await next.hands.disconnect();
  await next.invoke(hand.getStatus);
  expect(next.start).not.toHaveBeenCalled();
  await next.hands.close();
});

it("keeps face input live when the packaged model is absent and retries on hand re-enable", async () => {
  const h = setup();
  h.hands.bind(h.channel);
  h.start.mockImplementationOnce(() => { throw new MissingHandModelError(root); });
  await h.invoke(hand.update, preferences);
  const stop = vi.fn(async () => {});
  const onTrackingFrame = vi.fn();
  let packet!: () => void;
  const bridge = registerInputBridgeHandlers({
    windows: { controlWindow: h.control } as never,
    state: new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] }),
    createReceiver: ({ handlers }) => {
      packet = () => handlers.onMessage("jawOpen-42|=head#1,2,3,0,0,0|", { address: "127.0.0.1", port: 52124 });
      return { start: async () => handlers.onListening(), stop };
    },
    onTrackingFrame, onConnect: h.hands.connect, onDisconnect: h.hands.disconnect
  });
  try {
    await bridge.startAutoReceive();
    expect(await h.invoke(hand.getStatus)).toMatchObject({
      state: "error", connected: true, message: expect.stringContaining("end2end.onnx")
    });
    packet();
    await h.invoke(hand.update, { enabled: false });
    await h.invoke(hand.update, { enabled: true });
    expect(h.start).toHaveBeenCalledTimes(2);
    expect(stop).not.toHaveBeenCalled();
    packet();
    expect(onTrackingFrame).toHaveBeenCalledTimes(2);
  } finally {
    await bridge.disconnect();
    await h.hands.close();
  }
  expect(stop).toHaveBeenCalledOnce();
  expect(h.current().stop).toHaveBeenCalledOnce();
});

it("survives face bind failure and stops both inputs on common disconnect", async () => {
  const h = setup();
  h.hands.bind(h.channel);
  await h.invoke(hand.update, preferences);
  const stop = vi.fn(async () => {});
  const bridge = registerInputBridgeHandlers({
    windows: { controlWindow: h.control } as never,
    state: new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] }),
    createReceiver: () => ({ start: async () => { throw new Error("face unavailable"); }, stop }),
    onConnect: h.hands.connect, onDisconnect: h.hands.disconnect
  });
  await bridge.startAutoReceive();
  expect(bridge.state.getStatus().connectionState).toBe("error");
  expect(h.start).toHaveBeenCalledOnce();
  await h.invoke(face.connect);
  expect(h.start).toHaveBeenCalledOnce();
  await h.invoke(face.disconnect);
  expect(h.current().stop).toHaveBeenCalledOnce();
  expect(await h.invoke(hand.getStatus)).toMatchObject({ connected: false });
  expect(stop).toHaveBeenCalledTimes(2);
  await h.hands.close();
});

it("waits for camera release across rapid flips, drops stale callbacks and keeps intent in 2D", async () => {
  const h = setup();
  const unbind = h.hands.bind(h.channel);
  await h.invoke(hand.update, preferences);
  h.hands.connect();
  await Promise.resolve();
  const first = h.current();
  first.stop.mockImplementation(async () => { await first.closed; });
  h.flip();
  h.flip();
  h.flip();
  await Promise.resolve();
  expect(h.start).toHaveBeenCalledOnce();
  first.options.onObservation(Buffer.alloc(0), 0, {} as never);
  expect(h.channel.submit).not.toHaveBeenCalled();
  first.exit("camera");
  await vi.waitFor(() => expect(h.start).toHaveBeenCalledTimes(2));
  expect(h.channel.begin).toHaveBeenLastCalledWith(expect.any(Number), true, expect.any(Function));
  expect(h.current().options.generation).toBeGreaterThan(first.options.generation);
  unbind();
  expect(h.current().stop).toHaveBeenCalledOnce();
  expect(await h.invoke(hand.getStatus)).toMatchObject({ connected: true, state: "unavailable" });
  h.hands.bind(h.channel);
  unbind();
  await vi.waitFor(() => expect(h.start).toHaveBeenCalledTimes(3));
  await h.invoke(hand.update, { enabled: false });
  expect(h.current().stop).toHaveBeenCalledOnce();
  expect(await h.invoke(hand.getStatus)).toMatchObject({ connected: true, state: "off" });
  await h.hands.close();
});

it("retries only the same camera, cancels pending retries, and leaves inference errors stopped", async () => {
  const h = setup();
  h.hands.bind(h.channel);
  await h.invoke(hand.update, preferences);
  vi.useFakeTimers();
  h.hands.connect();
  await Promise.resolve();
  h.current().exit("camera");
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.start).toHaveBeenCalledTimes(2);
  expect(h.current().options.id).toBe(preferences.cameraId);
  h.current().exit("stalled");
  await Promise.resolve();
  await h.hands.disconnect();
  await vi.advanceTimersByTimeAsync(15000);
  expect(h.start).toHaveBeenCalledTimes(2);
  h.hands.connect();
  await Promise.resolve();
  h.current().exit("inference");
  await vi.advanceTimersByTimeAsync(15000);
  expect(h.start).toHaveBeenCalledTimes(3);
  expect(await h.invoke(hand.getStatus)).toMatchObject({ state: "error", connected: true });
  await h.hands.close();
});

it("delivers matched preview frames only to the requesting settings window while open", async () => {
  const h = setup();
  h.hands.bind(h.channel);
  await h.invoke(hand.update, preferences);
  h.hands.connect();
  await Promise.resolve();
  const { options, setPreview } = h.current();
  const send = (seq: number) => {
    const side = { arm: [{ x: 1, y: 2, score: 3 }], hand: [null] };
    options.onObservation(Buffer.alloc(0), 0, { seq, width: 10, height: 10, left: side, right: side } as never);
    options.onPreview("jpeg", seq);
  };
  send(1);
  await h.invoke(hand.setPreview, true);
  send(2);
  h.settings.emit("closed");
  send(3);
  expect(setPreview.mock.calls).toEqual([[true], [false]]);
  expect(h.control.webContents.send.mock.calls.some(([key]) => key === hand.preview)).toBe(false);
  const previews = h.settings.webContents.send.mock.calls.filter(([key]) => key === hand.preview);
  expect(previews).toHaveLength(1);
  expect(previews[0]![1].left.arm[0]).toEqual({ x: 1, y: 2 });
  await h.hands.close();
})
