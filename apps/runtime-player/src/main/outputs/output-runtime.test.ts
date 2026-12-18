import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { defaultStageFrame, type StageFrame } from "../../shared/stage-frame";
import type { ConnectOutput } from "./output-endpoint";
import { createOutputManager } from "./output-manager";
import { inspectLiveSpout2Sender, inspectSpout2Sender, type Spout2SenderInspection } from "./spout2/spout2-inspect";

vi.mock("./spout2/spout2-inspect", () => ({ inspectSpout2Sender: vi.fn(), inspectLiveSpout2Sender: vi.fn() }));
const inspect = vi.mocked(inspectSpout2Sender);
const live = vi.mocked(inspectLiveSpout2Sender);
const name = "RiggingLab-Stage-test-exchange";
const wide = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };
const twoD = { kind: "2d" } as const;

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

async function fixture(enabled = true, senderName = name) {
  const directory = await mkdtemp(path.join(tmpdir(), "output-runtime-"));
  const events: string[] = [];
  const browser = { start: vi.fn(async () => {}), stop: vi.fn(async () => {}) };
  const spout2 = {
    senderName,
    start: vi.fn(async (_connect: ConnectOutput, _onError: (message: string) => void) => { events.push("2D ON"); }),
    stop: vi.fn(async () => { events.push("2D OFF"); })
  };
  let current: StageFrame | null = null;
  function threeD() {
    let frame = defaultStageFrame;
    const runtime = {
      setFrame: vi.fn(async (next: StageFrame) => {
        if (current) throw new Error("cannot resize during transmission");
        events.push("frame " + next.pixelHeight);
        frame = next;
      }),
      setOutput: vi.fn(async (on: boolean) => {
        events.push(on ? "3D ON" : "3D OFF");
        current = on ? frame : null;
      }),
      setPreview: vi.fn(), stop: vi.fn()
    };
    return { kind: "3d", runtime } as const;
  }
  const read = async (): Promise<Spout2SenderInspection> => {
    events.push(current ? "present " + current.pixelHeight : "absent");
    return current ? {
      state: "present", name: senderName, width: current.pixelWidth, height: current.pixelHeight, dxgiFormat: 28
    } : { state: "absent", name: senderName };
  };
  inspect.mockReset().mockImplementation(read);
  const close = vi.fn(async (recover: boolean) => {
    if (recover) current = null;
  });
  live.mockReset().mockImplementation(() => ({ ready: read(), close }));
  const save = vi.fn(async () => {});
  const manager = createOutputManager({
    slotUserDataPath: directory, settings: { load: async () => enabled, save },
    browser, spout2, runtime: null, helperPath: "probe.exe", connectOutput: () => () => {}
  });
  onTestFinished(async () => {
    try { await manager.dispose(); } finally { await rm(directory, { recursive: true, force: true }); }
  });
  await manager.restore();
  const savedFrame = async () => JSON.parse(await readFile(path.join(directory, "outputs", "frame.json"), "utf8")).frame;
  return { manager, threeD, browser, spout2, save, events, savedFrame, close };
}

describe("Stage runtime and output changes", () => {
  it("retains ON without a sender until ready and transfers the same name 2D → 3D → 2D", async () => {
    const { manager, threeD, browser, spout2, events, save } = await fixture();
    expect(manager.getStatus()).toMatchObject({
      senderName: name, spout2: { enabled: true, state: "stopped" }, browser: { state: "running" }
    });
    expect(events).toEqual([]);
    await manager.setRuntime(twoD);
    const staleFailure = spout2.start.mock.calls[0]![1];
    const model = threeD();
    await manager.setRuntime(null);
    await manager.setRuntime(model);
    staleFailure("expired");
    expect(manager.getStatus().spout2).toMatchObject({ state: "running", error: null });
    await manager.setRuntime(null);
    await manager.setRuntime(twoD);
    expect(events).toEqual([
      "2D ON", "2D OFF", "frame 1920", "absent", "3D ON", "present 1920", "3D OFF", "absent", "2D ON"
    ]);
    expect(browser.start).toHaveBeenCalledOnce();
    expect(browser.stop).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(model.runtime.stop).not.toHaveBeenCalled();
  });

  it("updates 3D preview with both outputs OFF and applies the saved size to the next selection", async () => {
    const { manager, threeD, browser, spout2, events, savedFrame } = await fixture(false);
    const first = threeD();
    await manager.setRuntime(first);
    await manager.setFrame(wide);
    expect(await savedFrame()).toEqual(wide);
    expect(first.runtime.setFrame).toHaveBeenLastCalledWith(wide);
    await manager.setRuntime(null);
    await manager.setEnabled("spout2", true);
    expect(manager.getStatus().spout2).toMatchObject({ enabled: true, state: "stopped" });
    expect(events).toEqual(["frame 1920", "frame 1280"]);
    const second = threeD();
    await manager.setRuntime(second);
    expect(second.runtime.setFrame).toHaveBeenCalledWith(wide);
    expect(second.runtime.setOutput).toHaveBeenCalledWith(true);
    expect(first.runtime.setOutput).not.toHaveBeenCalled();
    expect(browser.start).not.toHaveBeenCalled();
    expect(spout2.start).not.toHaveBeenCalled();
  });

  it("awaits the sender's OFF and absence before a frame edit and verifies the new texture before commit", async () => {
    const { manager, threeD, events, savedFrame } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    events.length = 0;
    const result = await manager.setFrame(wide);
    expect(result).toMatchObject({ frame: wide, frameError: null, spout2: { state: "running" } });
    expect(events).toEqual(["3D OFF", "absent", "frame 1280", "absent", "3D ON", "present 1280"]);
    expect(await savedFrame()).toEqual(wide);
    expect(model.runtime.setPreview).not.toHaveBeenCalled();
  });

  it("restores the last verified size if the new 3D sender cannot start", async () => {
    const { manager, threeD, events } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    const send = model.runtime.setOutput.getMockImplementation()!;
    model.runtime.setOutput.mockImplementationOnce(send).mockRejectedValueOnce(new Error("allocation failed"));
    const result = await manager.setFrame(wide);
    expect(result.frameError).toBeTruthy();
    expect(result).toMatchObject({ frame: defaultStageFrame, spout2: { enabled: true, state: "running" } });
    expect(model.runtime.setFrame).toHaveBeenLastCalledWith(defaultStageFrame);
    expect(events.at(-1)).toBe("present 1920");
    expect(model.runtime.stop).not.toHaveBeenCalled();
  });

  it("rejects a failed initial frame before acquiring the name but allows reselection", async () => {
    const { manager, threeD } = await fixture();
    const model = threeD();
    model.runtime.setFrame.mockRejectedValueOnce(new Error("bad frame"));
    await expect(manager.setRuntime(model)).rejects.toThrow();
    expect(model.runtime.setOutput).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
    await manager.setRuntime(null);
    await manager.setRuntime(threeD());
    expect(manager.getStatus().spout2.state).toBe("running");
  });

  it("keeps the preview on name conflict and retries only the sender", async () => {
    const { manager, threeD, save } = await fixture();
    const model = threeD();
    inspect.mockResolvedValueOnce({ state: "present", name, width: 1080, height: 1920, dxgiFormat: 28 });
    await manager.setRuntime(model);
    expect(manager.getStatus().spout2).toMatchObject({ enabled: true, state: "error" });
    expect(model.runtime.setOutput).not.toHaveBeenCalled();
    await manager.retry("spout2");
    expect(manager.getStatus().spout2.state).toBe("running");
    expect(model.runtime.setFrame).toHaveBeenCalledOnce();
    expect(model.runtime.setOutput.mock.calls).toEqual([[true]]);
    expect(model.runtime.stop).not.toHaveBeenCalled();
    expect(model.runtime.setPreview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("waits for pending release before allowing a new session to start", async () => {
    const { manager, threeD, spout2 } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    const started = gate(), release = gate();
    const send = model.runtime.setOutput.getMockImplementation()!;
    model.runtime.setOutput.mockImplementationOnce(async (on) => {
      started.open();
      await release.wait;
      await send(on);
    });
    const stopped = vi.fn();
    const detach = manager.setRuntime(null).then(stopped);
    await started.wait;
    const attach = manager.setRuntime(twoD);
    await Promise.resolve();
    expect(stopped).not.toHaveBeenCalled();
    expect(spout2.start).not.toHaveBeenCalled();
    release.open();
    await Promise.all([detach, attach]);
    expect(spout2.start).toHaveBeenCalledOnce();
    expect(manager.getStatus().spout2.state).toBe("running");
  });

  it("requires confirmed exit and independent absence after the child stops responding", async () => {
    const { manager, threeD, spout2, close } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    model.runtime.setOutput.mockRejectedValue(new Error("exited"));
    await expect(manager.setRuntime(null)).rejects.toThrow(/exited/);
    expect(manager.getStatus().spout2).toMatchObject({ enabled: true, state: "error" });
    expect(close).not.toHaveBeenCalled();
    manager.confirmRuntimeExit(model.runtime);
    close.mockRejectedValueOnce(new Error("different owner"));
    await manager.setRuntime(null);
    expect(close).toHaveBeenCalledExactlyOnceWith(true);
    await manager.setRuntime(twoD);
    expect(manager.getStatus().spout2).toMatchObject({ enabled: true, state: "error" });
    expect(spout2.start).not.toHaveBeenCalled();
    inspect.mockResolvedValue({ name, state: "absent" });
    await manager.retry("spout2");
    expect(manager.getStatus().spout2.state).toBe("running");
    expect(model.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(spout2.start).toHaveBeenCalledOnce();
  });

  it("recovers the exited 3D registration without touching another Stage's running 2D sender", async () => {
    const neighbor = await fixture(true, "RiggingLab-Stage-test-neighbor");
    await neighbor.manager.setRuntime(twoD);
    const previous = neighbor.manager.getStatus();
    expect(previous.spout2.state).toBe("running");
    const { manager, threeD, spout2, close, events, save } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    manager.confirmRuntimeExit(model.runtime);
    await manager.setRuntime(null);
    expect(close).toHaveBeenCalledExactlyOnceWith(true);
    expect(events.at(-1)).toBe("absent");
    await manager.setRuntime(twoD);
    expect(spout2.start).toHaveBeenCalledOnce();
    expect(spout2.stop).not.toHaveBeenCalled();
    expect(model.runtime.setOutput.mock.calls).toEqual([[true]]);
    expect(save).not.toHaveBeenCalled();
    expect(live).toHaveBeenCalledExactlyOnceWith("probe.exe", name, expect.any(Function));
    expect(inspect.mock.calls.every(([, target]) => target === name)).toBe(true);
    expect(neighbor.manager.getStatus()).toEqual(previous);
    expect(neighbor.spout2.start).toHaveBeenCalledOnce();
    expect(neighbor.spout2.stop).not.toHaveBeenCalled();
  });

  it("stops on unexpected live probe loss and ignores stale failures after a retry", async () => {
    const { manager, threeD, close } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    const report = live.mock.calls[0]![2];
    report("probe lost");
    expect(manager.getStatus().spout2).toMatchObject({ enabled: true, state: "error" });
    await manager.retry("spout2");
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
    expect(model.runtime.setOutput.mock.calls).toEqual([[true], [false], [true]]);
    report("late");
    expect(manager.getStatus().spout2).toMatchObject({ state: "running", error: null });
    expect(model.runtime.stop).not.toHaveBeenCalled();
  });

  it("ignores a superseded model still applying its initial frame and honors the latest OFF", async () => {
    const { manager, threeD, spout2, save } = await fixture();
    const stale = threeD(), latest = threeD();
    const applying = gate(), resume = gate();
    stale.runtime.setFrame.mockImplementationOnce(() => { applying.open(); return resume.wait; });
    const opening = manager.setRuntime(stale);
    await applying.wait;
    const requests = [opening, manager.setRuntime(null), manager.setRuntime(twoD),
      manager.setRuntime(latest), manager.setEnabled("spout2", false)];
    resume.open();
    await Promise.all(requests);
    expect(spout2.start).not.toHaveBeenCalled();
    expect(stale.runtime.setOutput).not.toHaveBeenCalled();
    expect(latest.runtime.setOutput).not.toHaveBeenCalled();
    expect(save.mock.calls).toEqual([["spout2", false]]);
    await manager.setEnabled("spout2", true);
    expect(latest.runtime.setOutput.mock.calls).toEqual([[true]]);
    expect(stale.runtime.setOutput).not.toHaveBeenCalled();
  });

  it("blocks transmission until reload if applying both candidate and fallback frames failed", async () => {
    const { manager, threeD } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    model.runtime.setFrame.mockRejectedValueOnce(new Error("allocation")).mockRejectedValueOnce(new Error("restore"));
    const failed = await manager.setFrame(wide);
    expect(failed.frameError).toBeTruthy();
    expect(failed.frame).toEqual(defaultStageFrame);
    await manager.setEnabled("spout2", false);
    await manager.setEnabled("spout2", true);
    expect(model.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    const recovered = await manager.retryFrame();
    expect(recovered).toMatchObject({ frameError: null, frame: defaultStageFrame, spout2: { state: "running" } });
    expect(model.runtime.setFrame).toHaveBeenLastCalledWith(defaultStageFrame);
    expect(model.runtime.setOutput.mock.calls).toEqual([[true], [false], [true]]);
  });

  it.each(["detach", "dispose"])("does not restart the old sender after %s during a resize", async (action) => {
    const { manager, threeD } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    const entered = gate(), applied = gate();
    model.runtime.setFrame.mockImplementationOnce(() => { entered.open(); return applied.wait; });
    const resize = manager.setFrame(wide);
    await entered.wait;
    const closing = action === "detach" ? manager.setRuntime(null) : manager.dispose();
    applied.open();
    await Promise.all([resize, closing]);
    expect(model.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(manager.getStatus().spout2.state).toBe("stopped");
  });

  it("releases the 3D sender only once when quit races with detach and never persists OFF", async () => {
    const { manager, threeD, events, save } = await fixture();
    const model = threeD();
    await manager.setRuntime(model);
    await Promise.all([manager.setRuntime(null), manager.dispose(), manager.dispose()]);
    expect(events.slice(-2)).toEqual(["3D OFF", "absent"]);
    expect(model.runtime.setOutput.mock.calls).toEqual([[true], [false]]);
    expect(save).not.toHaveBeenCalled();
  });
});
