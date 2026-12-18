import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { spout2Channels as channels, spout2FrameBytes, spout2Size } from "../../../preload/spout2-contract";
import type { RuntimeExportLoadedPayload } from "../../../preload/runtime-export-bridge-contract";
import { defaultStageFrame } from "../../../shared/stage-frame";
import type { StageOutputSink } from "../../stage/stage-output";
import { createSpout2Output } from "./spout2-output";
import type { inspectSpout2Sender } from "./spout2-inspect";

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), BrowserWindow: vi.fn(), inspect: vi.fn<typeof inspectSpout2Sender>() }));
vi.mock("./spout2-inspect", () => ({ inspectSpout2Sender: mocks.inspect }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("electron", () => ({ BrowserWindow: mocks.BrowserWindow }));

const options = { slotName: "test-a", helperPath: "sender.exe", preloadPath: "spout2.cjs" };
const pixels = new Uint8Array(spout2FrameBytes);
const wide = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };
const present = { state: "present", name: "RiggingLab-Stage-test-a", ...spout2Size, dxgiFormat: 28 } as const;

function harness(output = createSpout2Output(options), frame = defaultStageFrame) {
  const ipc = Object.assign(new EventEmitter(), { handle: vi.fn(), removeHandler: vi.fn() });
  const contents = Object.assign(new EventEmitter(), {
    ipc, mainFrame: {}, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), send: vi.fn()
  });
  const window = Object.assign(new EventEmitter(), {
    webContents: contents, isDestroyed: (): boolean => window.destroy.mock.calls.length > 0,
    destroy: vi.fn(() => window.emit("closed")), loadURL: vi.fn(async () => {})
  });
  mocks.BrowserWindow.mockImplementation(function () { return window; });
  const stdin = Object.assign(new EventEmitter(), {
    write: vi.fn((_bytes: Uint8Array, _done: () => void) => false),
    destroy: vi.fn(), end: vi.fn()
  });
  const child = Object.assign(new EventEmitter(), {
    stdin, stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn()
  });
  const close = () => { child.emit("close", 0); };
  stdin.end.mockImplementation(close);
  child.kill.mockImplementation(close);
  mocks.spawn.mockReturnValue(child);
  const size = { width: frame.pixelWidth, height: frame.pixelHeight };
  let registered = false;
  child.on("close", () => { registered = false; });
  mocks.inspect.mockImplementation(async () => registered
    ? { ...present, ...size }
    : { state: "absent", name: output.senderName });
  const disconnect = vi.fn();
  const error = vi.fn();
  const event = { sender: contents, senderFrame: contents.mainFrame };
  let sink!: StageOutputSink;
  const connect = vi.fn((target: StageOutputSink) => {
    sink = target;
    target.clearRuntimeExport();
    target.publishStageDisplayState({ stageWindow: { bounds: null }, stageView: { transform: null }, frame });
    return disconnect;
  });
  const start = () => output.start(connect, error);
  const ready = () => ipc.emit(channels.ready, event);
  const publish = (version = 1, frame = pixels, source = event) =>
    ipc.handle.mock.calls[0]![1](source, version, frame) as Promise<void> | undefined;
  const acknowledge = (name = output.senderName) => {
    registered = true;
    child.stdout.write(JSON.stringify({ name, ...size }) + "\n");
  };
  async function run() {
    const started = start();
    await Promise.resolve();
    ready();
    const sent = publish(1, frame === defaultStageFrame ? pixels : new Uint8Array(size.width * size.height * 4));
    await Promise.resolve();
    stdin.write.mock.calls[0]![1]();
    await sent;
    acknowledge();
    await started;
  }
  return {
    output, start, ready, publish, acknowledge, run, event, ipc, child, stdin, contents,
    window, connect, disconnect, error, get sink() { return sink; }
  };
}

describe("Spout2 output", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("opens an isolated renderer on demand and replays once before accepting sender readiness", async () => {
    const h = harness();
    expect(h.output.senderName).toBe("RiggingLab-Stage-test-a");
    expect(mocks.spawn).not.toHaveBeenCalled();
    const start = h.start();
    expect(mocks.inspect).toHaveBeenCalledWith(options.helperPath, h.output.senderName);
    expect(mocks.spawn).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(mocks.BrowserWindow).toHaveBeenCalledWith({
      show: false,
      webPreferences: {
        preload: options.preloadPath, sandbox: true, offscreen: true, backgroundThrottling: false,
        nodeIntegration: false, contextIsolation: true
      }
    });
    expect(mocks.spawn).toHaveBeenCalledWith(options.helperPath,
      ["send", h.output.senderName, "1080", "1920"], { windowsHide: true });
    h.ipc.emit(channels.ready, { ...h.event, senderFrame: {} });
    expect(h.connect).not.toHaveBeenCalled();
    h.ready();
    h.ready();
    expect(h.connect).toHaveBeenCalledOnce();
    expect(h.contents.send).toHaveBeenCalledWith(channels.update, {
      generation: 1, frame: defaultStageFrame, commands: [{ kind: "clear" }, { kind: "display", transform: null }]
    });
    await h.publish(1, pixels, { ...h.event, senderFrame: {} });
    expect(h.stdin.write).not.toHaveBeenCalled();
    const sent = h.publish();
    await Promise.resolve();
    h.stdin.write.mock.calls[0]![1]();
    await sent;
    h.acknowledge();
    await start;
    await Promise.all([h.output.stop(), h.output.stop()]);
    expect(h.disconnect).toHaveBeenCalledOnce();
    expect(h.ipc.removeHandler).toHaveBeenCalledWith(channels.pixels);
    expect(h.ipc.listenerCount(channels.ready)).toBe(0);
    expect(h.window.destroy).toHaveBeenCalledOnce();
    expect(h.stdin.end).toHaveBeenCalledOnce();
    expect(mocks.inspect).toHaveBeenCalledTimes(3);
    expect(h.error).not.toHaveBeenCalled();
  });

  it("takes a fresh frame on restart, supplies it on replay only and rejects old-sized pixels", async () => {
    let frame = defaultStageFrame;
    const output = createSpout2Output({ ...options, getFrame: () => frame });
    const old = harness(output);
    await old.run();
    await old.output.stop();
    frame = wide;
    const h = harness(output, frame);
    await h.run();
    expect(mocks.spawn).toHaveBeenLastCalledWith(options.helperPath,
      ["send", output.senderName, "1080", "1280"], { windowsHide: true });
    expect(h.contents.send.mock.calls[0]![1].frame).toEqual(wide);
    expect(h.stdin.write.mock.calls[0]![0].byteLength).toBe(1080 * 1280 * 4);
    h.sink.clearRuntimeExport();
    expect(h.contents.send).toHaveBeenLastCalledWith(channels.update, { generation: 2, commands: [{ kind: "clear" }] });
    await old.publish();
    await h.publish(1, pixels);
    expect(h.error).not.toHaveBeenCalled();
    await h.publish(2, pixels);
    expect(h.error).toHaveBeenCalledWith("Invalid Spout2 frame");
    expect(h.stdin.write).toHaveBeenCalledOnce();
    await output.stop();
  });

  it.each(["occupied", "probe failed"])("never starts a sender when preflight reports %s", async (reason) => {
    const h = harness();
    if (reason === "occupied") mocks.inspect.mockResolvedValueOnce(present);
    else mocks.inspect.mockRejectedValueOnce(new Error(reason));
    await expect(h.start()).rejects.toThrow(/already in use|probe failed/);
    await h.output.stop();
    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(mocks.inspect).toHaveBeenCalledOnce();
  });

  it.each([{ state: "absent", name: present.name } as const, { ...present, width: 999 },
    { ...present, dxgiFormat: 87 }, { ...present, name: "other" }])(
    "rejects a sender whose actual texture disagrees with its acknowledgement (%o)", async (inspection) => {
      const h = harness();
      mocks.inspect.mockResolvedValueOnce({ state: "absent", name: present.name })
        .mockResolvedValueOnce(inspection);
      await expect(h.run()).rejects.toThrow(/mismatch/);
      await h.output.stop();
      expect(h.stdin.end).toHaveBeenCalledOnce();
      expect(h.disconnect).toHaveBeenCalledOnce();
    }
  );

  it("does not reassign the name until a retry confirms release after child close", async () => {
    const h = harness();
    await h.run();
    mocks.inspect.mockResolvedValueOnce(present);
    await expect(h.output.stop()).rejects.toThrow(/still present/);
    await expect(h.start()).rejects.toThrow(/already active/);
    expect(mocks.spawn).toHaveBeenCalledOnce();
    await h.output.stop();
    const next = harness(h.output);
    await next.run();
    await next.output.stop();
  });

  it("waits for pipe writes, then checks generation again before writing queued pixels", async () => {
    const h = harness();
    await h.run();
    const first = h.publish();
    const queued = h.publish();
    await Promise.resolve();
    expect(h.stdin.write).toHaveBeenCalledTimes(2);
    h.sink.publishRuntimeExportLoaded({} as RuntimeExportLoadedPayload);
    h.stdin.write.mock.calls[1]![1]();
    await Promise.all([first, queued, h.publish(1)]);
    expect(h.stdin.write).toHaveBeenCalledTimes(2);
    h.sink.clearRuntimeExport();
    await h.publish(2);
    const clear = h.publish(3);
    await Promise.resolve();
    expect(h.stdin.write).toHaveBeenCalledTimes(3);
    h.stdin.write.mock.calls[2]![1]();
    await clear;
    await h.output.stop();
  });

  it("rejects SDK renaming and permits a clean restart under the same name", async () => {
    const h = harness();
    const start = h.start();
    await Promise.resolve();
    h.ready();
    const sent = h.publish();
    await Promise.resolve();
    h.acknowledge(h.output.senderName + "_1");
    await expect(start).rejects.toThrow(/mismatch/);
    await h.output.stop();
    await sent;
    expect(h.disconnect).toHaveBeenCalledOnce();
    const next = harness(h.output);
    await next.run();
    h.contents.emit("render-process-gone", {}, { reason: "old" });
    expect(next.error).not.toHaveBeenCalled();
    await next.output.stop();
  });

  it("cancels before preload readiness and kills an unresponsive helper after EOF", async () => {
    const h = harness();
    h.stdin.end.mockImplementation(() => {});
    const started = expect(h.start()).rejects.toThrow(/cancelled/);
    await Promise.resolve();
    const stopped = h.output.stop();
    h.ready();
    await started;
    expect(h.connect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await stopped;
    expect(h.child.kill).toHaveBeenCalledOnce();
    expect(h.error).not.toHaveBeenCalled();
  });

  it("bounds startup time even when the preload never answers", async () => {
    const h = harness();
    const started = expect(h.start()).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(15000);
    await started;
    await h.output.stop();
    expect(h.window.destroy).toHaveBeenCalledOnce();
  });

  it("surfaces the helper diagnostic when another sender already owns this name", async () => {
    const h = harness();
    const started = h.start();
    await Promise.resolve();
    h.ready();
    h.child.stderr.write("Sender name already in use\n");
    h.child.emit("close", 1);
    await expect(started).rejects.toThrow(/already in use/);
    await h.output.stop();
    expect(h.disconnect).toHaveBeenCalledOnce();
  });

  it("fails a startup replay error and returns without waiting for a missing close event", async () => {
    const h = harness();
    h.stdin.end.mockImplementation(() => {});
    h.child.kill.mockImplementation(() => {});
    h.connect.mockImplementation(() => { throw new Error("replay failed"); });
    const started = h.start();
    await Promise.resolve();
    h.ready();
    await expect(started).rejects.toThrow(/replay failed/);
    const stopped = expect(h.output.stop()).rejects.toThrow(/did not exit/);
    await vi.advanceTimersByTimeAsync(2500);
    await stopped;
    expect(h.window.destroy).toHaveBeenCalledOnce();
    expect(h.child.kill).toHaveBeenCalledOnce();
    h.child.emit("close", 0);
    await h.output.stop();
    expect(h.window.destroy).toHaveBeenCalledOnce();
    expect(h.stdin.end).toHaveBeenCalledOnce();
    const next = harness(h.output);
    await next.run();
    await next.output.stop();
  });

  it.each(["pipe", "renderer", "scheduled draw", "native", "invalid image", "stalled write"])(
    "reports %s failure once and releases both resources", async (mode) => {
      const h = harness();
      await h.run();
      if (mode === "pipe") h.stdin.emit("error", new Error("pipe"));
      if (mode === "renderer") h.contents.emit("render-process-gone", {}, { reason: "crash" });
      if (mode === "scheduled draw") {
        h.ipc.emit(channels.failure, h.event, "pose evaluation failed");
        expect(h.error).toHaveBeenCalledWith("pose evaluation failed");
        await h.publish();
        expect(h.stdin.write).toHaveBeenCalledOnce();
      }
      if (mode === "native") h.child.emit("close", 1);
      if (mode === "invalid image") await h.publish(1, new Uint8Array());
      if (mode === "stalled write") {
        const sent = h.publish();
        await vi.advanceTimersByTimeAsync(5000);
        await sent;
      }
      expect(h.error).toHaveBeenCalledOnce();
      h.child.emit("error", new Error("late"));
      await h.output.stop();
      expect(h.error).toHaveBeenCalledOnce();
      expect(h.disconnect).toHaveBeenCalledOnce();
      expect(h.window.destroy).toHaveBeenCalledOnce();
      expect(h.stdin.end).toHaveBeenCalledOnce();
    }
  );
});
