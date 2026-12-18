import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { defaultStageFrame } from "../../shared/stage-frame";
import type { StageOutputSink } from "../stage/stage-output";
import type { ConnectOutput } from "./output-endpoint";
import { createBrowserSourceOutput } from "./browser-source-output";
import { createOutputManager } from "./output-manager";
import type { OutputSettings } from "./output-settings";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function endpoint() {
  const sink = {
    publishRuntimeExportLoaded: vi.fn(), clearRuntimeExport: vi.fn(),
    publishActiveVariantSelection: vi.fn(), publishDynamicsTuningProfile: vi.fn(),
    publishLiveParameterFrame: vi.fn(), clearLatestFrame: vi.fn(),
    publishStageDisplayState: vi.fn()
  };
  return {
    senderName: "RiggingLab-Stage-test", sink,
    start: vi.fn(async (connect: ConnectOutput, _onError: (message: string) => void) => {
      connect(sink);
    }),
    stop: vi.fn(async () => {})
  };
}

function fixture(options: { settings?: OutputSettings; directory?: string } = {}) {
  const browser = endpoint();
  const spout2 = endpoint();
  const onFrameChanged = vi.fn();
  const sinks = new Set<StageOutputSink>();
  const manager = createOutputManager({
    browser, spout2, onFrameChanged,
    slotUserDataPath: options.directory ?? "unused",
    ...(options.directory ? {} : { settings: options.settings ?? {
      load: async (kind) => kind === "browser", save: async () => {}
    } }),
    connectOutput: (sink) => {
      sink.clearRuntimeExport("replay");
      sinks.add(sink);
      return () => sinks.delete(sink);
    }
  });
  return { browser, spout2, sinks, manager, onFrameChanged };
}

const wide = { ...defaultStageFrame, logicalWidth: 1620, pixelHeight: 1280 };

async function frameDirectory() {
  const root = await mkdtemp(path.join(tmpdir(), "stage-frame-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "first");
  const outputs = path.join(directory, "outputs");
  await mkdir(outputs, { recursive: true });
  return { directory, outputs, file: path.join(outputs, "frame.json"), other: path.join(root, "second") };
}

describe("Stage frame settings", () => {
  it("loads the saved frame before honoring an immediate ON during restore", async () => {
    const { directory, file } = await frameDirectory();
    await writeFile(file, JSON.stringify({ version: 1, frame: wide }));
    const { manager, spout2 } = fixture({ directory });
    const startedWith: unknown[] = [];
    spout2.start.mockImplementation(async () => { startedWith.push(manager.getSpout2Frame()); });
    await Promise.all([manager.restore(), manager.setEnabled("spout2", true)]);
    expect(startedWith).toEqual([wide]);
    expect(manager.getStatus().spout2).toMatchObject({ enabled: true, state: "running" });
    await manager.dispose();
  });

  it("serializes rapid edits and prevents an earlier deferred ON from overtaking OFF", async () => {
    const { directory, file } = await frameDirectory();
    const { manager, spout2 } = fixture({ directory });
    await manager.restore();
    const full = { ...wide, pixelWidth: 1620, pixelHeight: 1920 };
    await Promise.all([
      manager.setFrame(wide), manager.setEnabled("spout2", true),
      manager.setFrame(full), manager.setEnabled("spout2", false)
    ]);
    expect(manager.getStatus()).toMatchObject({
      frame: full, frameError: null, spout2: { enabled: false, state: "stopped" }
    });
    expect(spout2.start).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(file, "utf8")).frame).toEqual(full);
    await manager.dispose();
  });

  it("drains accepted edits at shutdown when no sender is required", async () => {
    const { directory, file } = await frameDirectory();
    const { manager, spout2 } = fixture({ directory });
    await manager.restore();
    const changing = manager.setFrame(wide);
    await manager.dispose();
    expect(JSON.parse(await readFile(file, "utf8")).frame).toEqual(wide);
    await changing;
    expect(spout2.start).not.toHaveBeenCalled();
  });

  it("restarts only enabled Spout2, preserves both preferences and restores each slot separately", async () => {
    const { directory, file, other } = await frameDirectory();
    const { manager, spout2, browser, sinks } = fixture({ directory });
    await manager.restore();
    expect(manager.getFrame()).toEqual(defaultStageFrame);
    await manager.setEnabled("spout2", true);
    const stale = spout2.start.mock.calls[0]![1];
    await manager.setFrame(wide);
    stale("previous sender");
    expect(manager.getStatus()).toMatchObject({
      frame: wide, frameError: null, spout2: { enabled: true, state: "running" }
    });
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ version: 1, frame: wide });
    expect(browser.stop).not.toHaveBeenCalled();
    expect(spout2.stop).toHaveBeenCalledOnce();
    expect(spout2.start).toHaveBeenCalledTimes(2);
    expect(sinks.size).toBe(2);
    await manager.dispose();

    const current = fixture({ directory });
    const sibling = fixture({ directory: other });
    await Promise.all([current.manager.restore(), sibling.manager.restore()]);
    expect(current.manager.getStatus()).toMatchObject({
      frame: wide, browser: { state: "running" }, spout2: { state: "running" }
    });
    expect(sibling.manager.getFrame()).toEqual(defaultStageFrame);
    await sibling.manager.setFrame(wide);
    expect(sibling.spout2.start).not.toHaveBeenCalled();
    await Promise.all([current.manager.dispose(), sibling.manager.dispose()]);
  });

  it.each(["broken", '{"version":1}', '{"version":2,"frame":{}}'])(
    "protects unreadable settings (%s) until a successful reload", async (text) => {
      const { directory, file } = await frameDirectory();
      await writeFile(file, text);
      const { manager } = fixture({ directory });
      await manager.restore();
      expect(manager.getStatus().frameError).toBeTruthy();
      await manager.setEnabled("spout2", true);
      await manager.setFrame(wide);
      await manager.retryFrame();
      expect(await readFile(file, "utf8")).toBe(text);
      expect(manager.getFrame()).toEqual(defaultStageFrame);
      await writeFile(file, JSON.stringify({ version: 1, frame: wide }));
      expect(await manager.retryFrame()).toMatchObject({
        frame: wide, frameError: null, browser: { enabled: true }, spout2: { enabled: true }
      });
      await manager.dispose();
    }
  );

  it("rejects external replacement and reloads the on-disk frame on retry", async () => {
    const { directory, file } = await frameDirectory();
    const { manager } = fixture({ directory });
    await manager.restore();
    await manager.setFrame(wide);
    const external = { ...wide, pixelWidth: 1620, pixelHeight: 1920 };
    const text = JSON.stringify({ version: 1, frame: external });
    await writeFile(file, text);
    expect((await manager.setFrame(defaultStageFrame)).frameError).toBeTruthy();
    expect(manager.getFrame()).toEqual(wide);
    expect(await readFile(file, "utf8")).toBe(text);
    expect(await manager.retryFrame()).toMatchObject({ frame: external, frameError: null });
    await manager.dispose();
  });

  it("rechecks disk after a slow sender restart and rolls back a conflicting edit", async () => {
    const { directory, file } = await frameDirectory();
    const { manager, spout2, onFrameChanged } = fixture({ directory });
    await manager.restore();
    await manager.setEnabled("spout2", true);
    const external = JSON.stringify({ version: 1, frame: defaultStageFrame });
    spout2.start.mockImplementationOnce(async () => { await writeFile(file, external); });
    const failed = await manager.setFrame(wide);
    expect(failed.frameError).toBeTruthy();
    expect(failed.spout2).toMatchObject({ enabled: true, state: "running" });
    expect(spout2.start).toHaveBeenCalledTimes(3);
    expect(manager.getSpout2Frame()).toEqual(defaultStageFrame);
    expect(onFrameChanged).not.toHaveBeenCalledWith(wide);
    expect(await readFile(file, "utf8")).toBe(external);
    expect(await manager.retryFrame()).toMatchObject({ frame: defaultStageFrame, frameError: null });
    await manager.dispose();
  });

  it("keeps the committed frame after sender failure until explicit reapplication", async () => {
    const { directory, file } = await frameDirectory();
    const { manager, spout2, browser, onFrameChanged } = fixture({ directory });
    await manager.restore();
    await manager.setEnabled("spout2", true);
    onFrameChanged.mockClear();
    const attempts: unknown[] = [];
    spout2.start.mockImplementationOnce(async () => {
      attempts.push([manager.getFrame(), manager.getSpout2Frame()]);
      throw new Error("allocation failed");
    });
    const failed = await manager.setFrame(wide);
    expect(attempts).toEqual([[defaultStageFrame, wide]]);
    expect(failed.frameError).toBeTruthy();
    expect(failed).toMatchObject({ frame: defaultStageFrame, spout2: { enabled: true, state: "running" } });
    expect(onFrameChanged).not.toHaveBeenCalled();
    expect(browser.stop).not.toHaveBeenCalled();
    expect(await manager.retryFrame()).toMatchObject({ frame: defaultStageFrame, frameError: null });
    expect(onFrameChanged).not.toHaveBeenCalled();
    expect(await manager.setFrame(wide)).toMatchObject({ frame: wide, frameError: null });
    expect(onFrameChanged).toHaveBeenCalledExactlyOnceWith(wide);
    expect(JSON.parse(await readFile(file, "utf8")).frame).toEqual(wide);
    await manager.dispose();
  });

  it("never reapplies a failed save when reloading after storage recovery", async () => {
    const { directory, outputs, file } = await frameDirectory();
    const { manager, onFrameChanged } = fixture({ directory });
    await manager.restore();
    onFrameChanged.mockClear();
    await rm(outputs, { recursive: true });
    await writeFile(outputs, "blocked");
    expect((await manager.setFrame(wide)).frameError).toBeTruthy();
    expect(manager.getFrame()).toEqual(defaultStageFrame);
    expect(onFrameChanged).not.toHaveBeenCalled();
    await rm(outputs);
    expect(await manager.retryFrame()).toMatchObject({ frame: defaultStageFrame, frameError: null });
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await manager.setFrame(wide)).toMatchObject({ frame: wide, frameError: null });
    expect(JSON.parse(await readFile(file, "utf8")).frame).toEqual(wide);
    await manager.dispose();
  });
});

describe("Stage output manager", () => {
  it("isolates Browser credential failures and cancels a pending retry without a late bind", async () => {
    const loading = deferred<{ token: string; preferredPort: number }>();
    const requested = deferred<void>();
    const getOrCreateConfig = vi.fn(() => {
      requested.resolve();
      return loading.promise;
    }).mockRejectedValueOnce(new Error("資格情報を読み込めません"));
    const browser = createBrowserSourceOutput({ getOrCreateConfig });
    const spout2 = endpoint();
    const connectOutput = vi.fn(() => () => {});
    const manager = createOutputManager({
      slotUserDataPath: "unused", browser, spout2, connectOutput,
      settings: { load: async () => true, save: async () => {} }
    });
    await manager.restore();
    expect(manager.getStatus()).toMatchObject({
      browser: { state: "error", error: "資格情報を読み込めません" },
      spout2: { state: "running" }
    });
    const retry = manager.retry("browser");
    await requested.promise;
    const off = manager.setEnabled("browser", false);
    await manager.setEnabled("spout2", false);
    expect(spout2.stop).toHaveBeenCalledOnce();
    loading.resolve({ token: "fixture", preferredPort: 0 });
    await Promise.all([off, retry]);
    expect(connectOutput).toHaveBeenCalledOnce();
    expect(browser.getStatus().state).toBe("stopped");
    expect(manager.getStatus().browser.state).toBe("stopped");
    await manager.dispose();
  });

  it("restores all four combinations per slot and never persists shutdown as OFF", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "stage-outputs-"));
    try {
      const directory = path.join(root, "first");
      let current = fixture({ directory });
      await current.manager.restore();
      expect(current.sinks.size).toBe(1);
      expect(current.browser.start).toHaveBeenCalledOnce();
      expect(current.spout2.start).not.toHaveBeenCalled();
      for (const [browser, spout2] of [[true, true], [false, true], [false, false], [true, false]] as const) {
        await Promise.all([
          current.manager.setEnabled("browser", browser),
          current.manager.setEnabled("spout2", spout2)
        ]);
        expect(current.sinks.size).toBe(+browser + +spout2);
        await current.manager.dispose();
        expect(current.sinks.size).toBe(0);
        current = fixture({ directory });
        await current.manager.restore();
        expect(current.manager.getStatus()).toMatchObject({
          browser: { state: browser ? "running" : "stopped" },
          spout2: { state: spout2 ? "running" : "stopped" }
        });
        const other = fixture({ directory: path.join(root, "second") });
        await other.manager.restore();
        expect(other.manager.getStatus()).toMatchObject({
          browser: { enabled: true }, spout2: { enabled: false }
        });
        await other.manager.dispose();
      }
      await current.manager.dispose();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("isolates broken settings, leaves the file intact and retries reading", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "stage-outputs-"));
    try {
      await mkdir(path.join(directory, "outputs"));
      const file = path.join(directory, "outputs", "browser.json");
      await writeFile(file, "broken");
      const { manager, browser } = fixture({ directory });
      await manager.restore();
      expect(manager.getStatus().browser.settingsError).toContain("読み込め");
      expect(browser.start).not.toHaveBeenCalled();
      await manager.setEnabled("spout2", true);
      expect(await readFile(file, "utf8")).toBe("broken");
      await writeFile(file, JSON.stringify({ version: 1, enabled: true }));
      await manager.retry("browser");
      expect(manager.getStatus()).toMatchObject({
        browser: { state: "running", settingsError: null }, spout2: { state: "running" }
      });
      await manager.dispose();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("isolates startup and runtime failures, ignores stale callbacks and replays on retry", async () => {
    const { manager, browser, spout2, sinks } = fixture();
    const changes = vi.fn();
    const unsubscribe = manager.onStatusChanged(changes);
    await manager.restore();
    spout2.start.mockRejectedValueOnce(new Error("送信名の競合"));
    await manager.setEnabled("spout2", true);
    expect(manager.getStatus().spout2).toMatchObject({ state: "error", enabled: true, error: "送信名の競合" });
    expect(sinks.size).toBe(1);
    expect(spout2.stop).toHaveBeenCalledOnce();
    await manager.retry("spout2");
    const report = spout2.start.mock.calls[1]![1];
    report("送信終了");
    expect(manager.getStatus().spout2.state).toBe("error");
    expect(sinks.size).toBe(1);
    await manager.retry("spout2");
    report("stale");
    expect(manager.getStatus().spout2.state).toBe("running");
    expect(spout2.sink.clearRuntimeExport).toHaveBeenCalledTimes(2);
    expect(browser.stop).not.toHaveBeenCalled();
    expect(changes.mock.calls.map(([s]) => s.revision)).toEqual(
      changes.mock.calls.map((_, index) => index + 1)
    );
    unsubscribe();
    changes.mockClear();
    await manager.setEnabled("browser", false);
    expect(changes).not.toHaveBeenCalled();
    await manager.dispose();
  });

  it("forwards all seven operations and releases a failed sink", async () => {
    const { manager, browser, spout2, sinks } = fixture();
    await manager.restore();
    await manager.setEnabled("spout2", true);
    for (const sink of sinks) {
      sink.publishRuntimeExportLoaded({} as never);
      sink.publishActiveVariantSelection({} as never);
      sink.publishDynamicsTuningProfile(null);
      sink.publishLiveParameterFrame({} as never);
      sink.clearLatestFrame();
      sink.publishStageDisplayState({} as never, { notify: "sampled" });
      sink.clearRuntimeExport("new");
    }
    for (const output of [browser, spout2]) {
      for (const send of Object.values(output.sink)) expect(send).toHaveBeenCalled();
      expect(output.sink.publishStageDisplayState).toHaveBeenCalledWith({}, { notify: "sampled" });
      expect(output.sink.clearRuntimeExport).toHaveBeenLastCalledWith("new");
    }
    browser.sink.clearLatestFrame.mockImplementationOnce(() => { throw new Error("send"); });
    expect(() => [...sinks][0]!.clearLatestFrame()).toThrow("send");
    expect(manager.getStatus().browser.state).toBe("error");
    expect(manager.getStatus().spout2.state).toBe("running");
    expect(sinks.size).toBe(1);
    await manager.dispose();
  });

  it("cancels pending startup, serializes teardown and prevents late subscription", async () => {
    const { manager, spout2, sinks } = fixture();
    const started = deferred<void>();
    const starting = deferred<void>();
    const stopping = deferred<void>();
    await manager.restore();
    spout2.start.mockImplementationOnce(async (connect) => {
      started.resolve();
      await starting.promise;
      connect(spout2.sink);
    });
    spout2.stop.mockImplementationOnce(() => stopping.promise);
    const first = manager.setEnabled("spout2", true);
    await started.promise;
    const off = manager.setEnabled("spout2", false);
    const on = manager.setEnabled("spout2", true);
    await manager.setEnabled("browser", false);
    expect(sinks.size).toBe(0);
    expect(spout2.start).toHaveBeenCalledOnce();
    stopping.resolve();
    await Promise.all([off, on]);
    starting.resolve();
    await first;
    expect(sinks.size).toBe(1);
    expect(manager.getStatus().spout2.state).toBe("running");
    expect(spout2.sink.clearRuntimeExport).toHaveBeenCalledOnce();
    spout2.stop.mockRejectedValueOnce(new Error("停止失敗"));
    await manager.setEnabled("spout2", false);
    expect(manager.getStatus().spout2.error).toBe("停止失敗");
    await manager.retry("spout2");
    expect(manager.getStatus().spout2.state).toBe("stopped");
    await manager.dispose();
  });

  it("reports a pending setting across subscriptions until the newest write settles", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const save = vi.fn<OutputSettings["save"]>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { manager } = fixture({ settings: { load: async () => false, save } });
    await manager.restore();
    const on = manager.setEnabled("spout2", true);
    await vi.waitFor(() => expect(manager.getStatus().spout2).toMatchObject({ state: "running", saving: true }));
    const off = manager.setEnabled("spout2", false);
    const notified = vi.fn();
    const unsubscribe = manager.onStatusChanged(notified);
    first.resolve();
    await on;
    expect(manager.getStatus().spout2.saving).toBe(true);
    second.resolve();
    await off;
    expect(notified).toHaveBeenLastCalledWith(expect.objectContaining({
      spout2: expect.objectContaining({ enabled: false, saving: false, settingsError: null })
    }));
    unsubscribe();
    await manager.dispose();
  });

  it("drains ordered saves on shutdown, retries failed writes without restarting", async () => {
    const gate = deferred<void>();
    const save = vi.fn<OutputSettings["save"]>().mockResolvedValue(undefined)
      .mockRejectedValueOnce(new Error("locked"))
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => gate.promise);
    const { manager, spout2 } = fixture({ settings: { load: async () => false, save } });
    await manager.restore();
    await manager.setEnabled("spout2", true);
    expect(manager.getStatus().spout2.settingsError).toContain("保存できません");
    await manager.retry("spout2");
    expect(manager.getStatus().spout2.settingsError).toBeNull();
    expect(spout2.start).toHaveBeenCalledOnce();
    const off = manager.setEnabled("spout2", false);
    const on = manager.setEnabled("spout2", true);
    const done = vi.fn();
    const closing = manager.dispose().then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(3);
    gate.resolve();
    await Promise.all([off, on, closing]);
    expect(save.mock.calls).toEqual([
      ["spout2", true], ["spout2", true], ["spout2", false], ["spout2", true]
    ]);
    expect(spout2.stop).toHaveBeenCalledOnce();
    expect(spout2.start).toHaveBeenCalledOnce();
  });

  it("ignores late restores after manual OFF or close", async () => {
    const loading = deferred<boolean>();
    const { manager, browser, spout2 } = fixture({
      settings: { load: () => loading.promise, save: async () => {} }
    });
    const opening = manager.restore();
    await manager.setEnabled("browser", false);
    await manager.dispose();
    loading.resolve(true);
    await opening;
    await manager.setEnabled("spout2", true);
    expect(browser.start).not.toHaveBeenCalled();
    expect(spout2.start).not.toHaveBeenCalled();
  });
});
