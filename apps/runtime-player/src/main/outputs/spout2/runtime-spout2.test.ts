import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultStageFrame } from "../../../shared/stage-frame";
import type { OutputRuntime } from "../output-manager";
import { createRuntimeSpout2 } from "./runtime-spout2";
import { inspectLiveSpout2Sender, inspectSpout2Sender, type Spout2SenderInspection } from "./spout2-inspect";

vi.mock("./spout2-inspect", () => ({ inspectSpout2Sender: vi.fn(), inspectLiveSpout2Sender: vi.fn() }));
const inspect = vi.mocked(inspectSpout2Sender);
const live = vi.mocked(inspectLiveSpout2Sender);
const close = vi.fn(async (_recover: boolean) => {});
const name = "RiggingLab-Stage-test-runtime";
const absent = { name, state: "absent" } as const;
const texture = { name, state: "present", width: 1080, height: 1280, dxgiFormat: 28 } as const;
const frame = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };

function fixture(helperPath = "probe.exe") {
  const runtime = { setOutput: vi.fn(async (_enabled: boolean) => {}), setFrame: vi.fn(async () => {}) };
  const spout2 = { senderName: name, start: vi.fn(async () => {}), stop: vi.fn(async () => {}) };
  let current: OutputRuntime | null = { kind: "3d", runtime };
  const endpoint = createRuntimeSpout2({
    spout2, helperPath, getFrame: () => frame, getRuntime: () => current
  });
  const connect = vi.fn(() => () => {});
  const error = vi.fn();
  return {
    runtime, spout2, connect, error, endpoint,
    select(next: OutputRuntime | null) { current = next; },
    start: () => endpoint.start(connect, error)
  };
}

describe("runtime Spout2 ownership", () => {
  beforeEach(() => {
    inspect.mockReset().mockResolvedValue(absent);
    close.mockReset();
    live.mockReset().mockImplementation(() => ({ ready: Promise.resolve(texture), close }));
  });

  it("does not grant a sender without a helper or a selected runtime", async () => {
    const h = fixture("");
    await expect(h.start()).rejects.toThrow(/helper/);
    h.select(null);
    await expect(h.start()).rejects.toThrow(/runtime/);
    expect(inspect).not.toHaveBeenCalled();
    expect(h.runtime.setOutput).not.toHaveBeenCalled();
    expect(h.spout2.start).not.toHaveBeenCalled();
  });

  it("keeps 2D in charge of its own startup and teardown even after changing selection", async () => {
    const h = fixture();
    h.select({ kind: "2d" });
    await h.start();
    expect(h.spout2.start).toHaveBeenCalledWith(h.connect, h.error);
    h.select({ kind: "3d", runtime: h.runtime });
    await h.endpoint.stop();
    expect(h.spout2.stop).toHaveBeenCalledOnce();
    expect(h.runtime.setOutput).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });

  it("probes before and after the Unity grant and verifies release after the matching OFF", async () => {
    const h = fixture();
    await h.start();
    expect(close).not.toHaveBeenCalled();
    h.select(null);
    await Promise.all([h.endpoint.stop(), h.endpoint.stop()]);
    expect(h.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(inspect.mock.calls).toEqual(Array(2).fill(["probe.exe", name]));
    expect(live).toHaveBeenCalledExactlyOnceWith("probe.exe", name, expect.any(Function));
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
    const [before, after] = inspect.mock.invocationCallOrder;
    const [on, off] = h.runtime.setOutput.mock.invocationCallOrder;
    const order = [before!, on!, live.mock.invocationCallOrder[0]!, off!, close.mock.invocationCallOrder[0]!, after!];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(h.connect).not.toHaveBeenCalled();
    expect(h.spout2.start).not.toHaveBeenCalled();
  });

  it.each(["busy", "unknown"])("does not stop another sender when preflight is %s", async (mode) => {
    const h = fixture();
    if (mode === "busy") inspect.mockResolvedValueOnce(texture);
    else inspect.mockRejectedValueOnce(new Error("probe timeout"));
    await expect(h.start()).rejects.toThrow();
    await h.endpoint.stop();
    expect(h.runtime.setOutput).not.toHaveBeenCalled();
    expect(h.spout2.stop).not.toHaveBeenCalled();
    expect(live).not.toHaveBeenCalled();
  });

  it.each([absent, { ...texture, name: name + "_1" }, { ...texture, width: 1620 },
    { ...texture, height: 1920 }, { ...texture, dxgiFormat: 87 }])(
    "revokes its own grant when the actual texture fails verification (%o)", async (observed) => {
      const h = fixture();
      live.mockReturnValueOnce({ ready: Promise.resolve(observed), close });
      await expect(h.start()).rejects.toThrow();
      await h.endpoint.stop();
      expect(h.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
      expect(close).toHaveBeenCalledExactlyOnceWith(false);
      expect(inspect).toHaveBeenCalledTimes(2);
    }
  );

  it("ignores a delayed availability response after cancellation", async () => {
    const h = fixture();
    let release!: (value: Spout2SenderInspection) => void;
    inspect.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const starting = h.start();
    await Promise.resolve();
    expect(inspect).toHaveBeenCalledOnce();
    const stopping = h.endpoint.stop();
    release(absent);
    await expect(starting).rejects.toThrow(/cancel/);
    await stopping;
    expect(h.runtime.setOutput).not.toHaveBeenCalled();
    expect(h.spout2.start).not.toHaveBeenCalled();
  });

  it("releases a late ON grant instead of publishing readiness after cancellation", async () => {
    const h = fixture();
    let issued!: () => void;
    const granting = new Promise<void>(resolve => { issued = resolve; });
    let finish!: () => void;
    h.runtime.setOutput.mockImplementationOnce(() => {
      issued();
      return new Promise(resolve => { finish = resolve; });
    });
    const starting = h.start();
    await granting;
    expect(h.runtime.setOutput).toHaveBeenCalledWith(true);
    const stopping = h.endpoint.stop();
    finish();
    await expect(starting).rejects.toThrow(/cancel/);
    await stopping;
    expect(h.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("rejects a delayed texture match after process exit and checks only for release", async () => {
    const h = fixture();
    let respond!: (value: Spout2SenderInspection) => void;
    let started!: () => void;
    const checking = new Promise<void>(resolve => { started = resolve; });
    live.mockImplementationOnce(() => {
      started();
      return { ready: new Promise(resolve => { respond = resolve; }), close };
    });
    const starting = h.start();
    await checking;
    h.endpoint.confirmRuntimeExit(h.runtime);
    respond(texture);
    await expect(starting).rejects.toThrow(/cancel/);
    await h.endpoint.stop();
    expect(h.runtime.setOutput.mock.calls).toEqual([[true]]);
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("does not claim the competing sender after Unity rejects its own grant", async () => {
    const h = fixture();
    h.runtime.setOutput.mockRejectedValueOnce(new Error("OUTPUT_CONFLICT"));
    await expect(h.start()).rejects.toThrow(/OUTPUT_CONFLICT/);
    await h.endpoint.stop();
    expect(h.runtime.setOutput.mock.calls).toEqual([[true]]);
    expect(inspect).toHaveBeenCalledOnce();
    expect(live).not.toHaveBeenCalled();
  });

  it("retries only inspection if OFF succeeded but the name is still present", async () => {
    const h = fixture();
    inspect.mockResolvedValueOnce(absent).mockResolvedValueOnce(texture);
    await h.start();
    await expect(h.endpoint.stop()).rejects.toThrow();
    h.select({ kind: "2d" });
    await expect(h.start()).rejects.toThrow();
    expect(h.spout2.start).not.toHaveBeenCalled();
    await h.endpoint.stop();
    expect(h.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("skips a failed OFF only after this exact runtime exits and still requires absence", async () => {
    const h = fixture();
    await h.start();
    h.runtime.setOutput.mockRejectedValue(new Error("child lost"));
    await expect(h.endpoint.stop()).rejects.toThrow();
    h.endpoint.confirmRuntimeExit(fixture().runtime);
    await expect(h.endpoint.stop()).rejects.toThrow();
    expect(close).not.toHaveBeenCalled();
    h.endpoint.confirmRuntimeExit(h.runtime);
    inspect.mockRejectedValueOnce(new Error("unknown owner"));
    await h.endpoint.stop();
    expect(close).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.runtime.setOutput.mock.calls).toEqual([[true], [false], [false]]);
    h.select({ kind: "2d" });
    inspect.mockResolvedValueOnce(texture);
    await expect(h.start()).rejects.toThrow();
    expect(h.spout2.start).not.toHaveBeenCalled();
    await h.endpoint.stop();
    await h.start();
    expect(h.spout2.start).toHaveBeenCalledOnce();
    expect(inspect).toHaveBeenCalledTimes(4);
  });

  it("uses recovery only for a verified grant without OFF when the matching child exits", async () => {
    const h = fixture();
    await h.start();
    h.endpoint.confirmRuntimeExit(h.runtime);
    await Promise.all([h.endpoint.stop(), h.endpoint.stop()]);
    expect(close).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.runtime.setOutput.mock.calls).toEqual([[true]]);
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(inspect.mock.invocationCallOrder[1]!);
  });

  it("never requests recovery when OFF completed normally even if exit races with its reply", async () => {
    const h = fixture();
    await h.start();
    h.runtime.setOutput.mockImplementationOnce(async () => { h.endpoint.confirmRuntimeExit(h.runtime); });
    await h.endpoint.stop();
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("does not recover by name after losing a verified probe and then the child", async () => {
    const h = fixture();
    await h.start();
    live.mock.calls[0]![2]("lost mapping");
    expect(h.error).toHaveBeenCalledExactlyOnceWith("lost mapping");
    h.endpoint.confirmRuntimeExit(h.runtime);
    close.mockRejectedValueOnce(new Error("helper exited"));
    await h.endpoint.stop();
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
    expect(live).toHaveBeenCalledOnce();
    const next = fixture().runtime;
    h.select({ kind: "3d", runtime: next });
    inspect.mockResolvedValueOnce(texture);
    await expect(h.start()).rejects.toThrow(/Retry Spout2/);
    expect(next.setOutput).not.toHaveBeenCalled();
    await h.endpoint.stop();
    await h.start();
    expect(next.setOutput).toHaveBeenCalledWith(true);
    await h.endpoint.stop();
    expect(close.mock.calls).toEqual([[false], [false]]);
  });
});
