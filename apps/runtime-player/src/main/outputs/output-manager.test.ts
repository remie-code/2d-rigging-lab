import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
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
  const sinks = new Set<StageOutputSink>();
  const manager = createOutputManager({
    browser, spout2,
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
  return { browser, spout2, sinks, manager };
}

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
