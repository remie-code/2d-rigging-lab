import { describe, expect, it, vi } from "vitest";
import type { RuntimePlayerControlChannelStatus } from "../../preload/channel-bridge-contract";
import type { OutputStatus, RuntimePlayerOutputStatus } from "../../preload/output-bridge-contract";
import { defaultStageFrame } from "../../shared/stage-frame";
import { channelDisplay, outputDisplay } from "./main-strips";
import { createRevisionStatus } from "./revision-status";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function fixture() {
  type Status = { revision: number };
  const initial = deferred<Status>();
  const listeners: Array<(value: Status) => void> = [];
  const unsubscribe = vi.fn();
  const store = createRevisionStatus({
    onStatusChanged(listener: (value: Status) => void) {
      listeners.push(listener);
      return unsubscribe;
    },
    getStatus() {
      expect(listeners.length).toBeGreaterThan(0);
      return initial.promise;
    }
  });
  const stop = store.subscribe(vi.fn());
  return { initial, store, listeners, unsubscribe, stop, send: listeners[0]! };
}

describe("two-window status ordering", () => {
  it.each(["reply", "rejection"])("does not block action on the first notification or unlock it on late %s", async kind => {
    const { initial, store, send } = fixture();
    expect(store.read().pending).toBe(true);
    send({ revision: 2 });
    expect(store.read().pending).toBe(false);
    const command = deferred<{ revision: number }>();
    const done = store.request(() => command.promise);
    if (kind === "reply") initial.resolve({ revision: 1 });
    else initial.reject(new Error("late"));
    await Promise.resolve();
    expect(store.read()).toEqual({ value: { revision: 2 }, failed: false, pending: true });
    send({ revision: 4 });
    command.resolve({ revision: 3 });
    await done;
    expect(store.read()).toEqual({ value: { revision: 4 }, failed: false, pending: false });
  });

  it("recovers after a failed read, removes the listener and ignores a previous window's command", async () => {
    const { initial, store, send, stop, unsubscribe, listeners } = fixture();
    initial.reject(new Error("offline"));
    await Promise.resolve();
    expect(store.read().failed).toBe(true);
    await store.request(async () => ({ revision: 2 }));
    expect(store.read().failed).toBe(false);
    const old = store.request(async () => ({ revision: 6 }));
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
    const again = store.subscribe(vi.fn());
    listeners[1]!({ revision: 3 });
    send({ revision: 9 });
    await old;
    expect(store.read()).toEqual({ value: { revision: 3 }, failed: false, pending: false });
    again();
  });
});

const channel: RuntimePlayerControlChannelStatus = {
  available: true, autoOpen: true, busy: false, error: null, settingsError: null, temporaryPort: false,
  connection: { kind: "closed" }, endpointUrl: null, recentEvents: [], activeOverlays: [],
  updatedAtIso: "now", revision: 1
};
const running: OutputStatus = { enabled: true, state: "running", error: null, settingsError: null };
const stopped: OutputStatus = { ...running, enabled: false, state: "stopped" };
const outputs: RuntimePlayerOutputStatus = {
  frame: defaultStageFrame, frameError: null, senderName: "sender", browser: running, spout2: running, revision: 1
};

describe("compact main window", () => {
  it("distinguishes waiting, connected, stopped and failed with matching manual actions", () => {
    expect(channelDisplay(channel, false)).toMatchObject({ label: "停止中", action: "開始" });
    expect(channelDisplay({ ...channel, connection: { kind: "open" } }, false))
      .toMatchObject({ label: "接続待ち", action: "停止" });
    expect(channelDisplay({ ...channel, connection: { kind: "connected", protocolVersion: 1 } }, false))
      .toMatchObject({ label: "接続済み", action: "停止" });
    expect(channelDisplay({ ...channel, error: "failed" }, false)).toMatchObject({ label: "待受失敗", action: "再試行" });
    expect(channelDisplay(channel, true)).toMatchObject({ label: "取得失敗", action: "再試行" });
  });

  it("summarizes one or both running outputs and always distinguishes a transparent 3D Browser", () => {
    expect(outputDisplay({ ...outputs, browser: stopped }, false).label).toBe("Spout2 出力中");
    expect(outputDisplay({ ...outputs, spout2: stopped }, false).label).toBe("Browser Source 出力中");
    expect(outputDisplay(outputs, false)).toMatchObject({ label: "Spout2・Browser 出力中", split: false });
    expect(outputDisplay(outputs, true)).toMatchObject({
      split: true, routes: [{ state: "出力中", running: true }, { state: "透過中", running: false }]
    });
  });

  it("keeps healthy output visible and differentiates load errors from unsaved live settings", () => {
    const broken = { ...stopped, state: "error" as const, settingsError: "read" };
    expect(outputDisplay({ ...outputs, spout2: broken, browser: broken }, false)).toMatchObject({
      split: true, routes: [{ issue: "読込失敗" }, { issue: "読込失敗" }]
    });
    expect(outputDisplay({ ...outputs, browser: broken }, false)).toMatchObject({
      split: true, routes: [{ state: "出力中", issue: null }, { issue: "読込失敗" }]
    });
    expect(outputDisplay({ ...outputs, browser: broken, spout2: { ...running, settingsError: "write" } }, false))
      .toMatchObject({ split: true, routes: [{ state: "出力中", issue: "未保存" }, { issue: "読込失敗" }] });
  });
});
