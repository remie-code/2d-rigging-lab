import type {
  OutputKind,
  OutputStatus,
  RuntimePlayerOutputStatus
} from "../../preload/output-bridge-contract";
import type { ConnectOutput, OutputEndpoint, Spout2OutputEndpoint } from "./output-endpoint";
import type { StageOutputSink } from "../stage/stage-output";
import { createOutputSettings, type OutputSettings } from "./output-settings";

type Listener = (status: RuntimePlayerOutputStatus) => void;
export type OutputManager = ReturnType<typeof createOutputManager>;

export function createOutputManager(input: {
  readonly slotUserDataPath: string;
  readonly connectOutput: ConnectOutput;
  readonly browser: OutputEndpoint;
  readonly spout2: Spout2OutputEndpoint;
  readonly settings?: OutputSettings;
}) {
  const settings = input.settings ?? createOutputSettings(input.slotUserDataPath);
  const listeners = new Set<Listener>();
  let revision = 0;
  let closed = false;
  let restoring: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  const routes = {
    browser: createRoute("browser", input.browser, settings, input.connectOutput, notify),
    spout2: createRoute("spout2", input.spout2, settings, input.connectOutput, notify)
  };

  function getStatus(): RuntimePlayerOutputStatus {
    return {
      revision, browser: routes.browser.status(), spout2: routes.spout2.status(),
      senderName: input.spout2.senderName
    };
  }

  function notify() {
    revision++;
    const next = getStatus();
    for (const listener of listeners) {
      try {
        listener(next);
      } catch (error) {
        console.error("Could not report output status", error);
      }
    }
  }

  return {
    getStatus,
    onStatusChanged(listener: Listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    restore(): Promise<void> {
      if (closed) return Promise.resolve();
      return restoring ??= Promise.all(Object.values(routes).map((r) => r.restore())).then(() => {});
    },
    async setEnabled(kind: OutputKind, enabled: boolean) {
      if (!closed) await routes[kind].setEnabled(enabled);
      return getStatus();
    },
    async retry(kind: OutputKind) {
      if (!closed) await routes[kind].retry();
      return getStatus();
    },
    dispose(): Promise<void> {
      closed = true;
      listeners.clear();
      return closing ??= Promise.all(Object.values(routes).map((r) => r.dispose())).then(() => {});
    }
  };
}

function createRoute(
  kind: OutputKind,
  endpoint: OutputEndpoint,
  settings: OutputSettings,
  connect: ConnectOutput,
  notify: () => void
) {
  let status: OutputStatus = {
    enabled: false, state: "restoring", error: null, settingsError: null
  };
  let requested = 0;
  let active = false;
  let disconnect: (() => void) | undefined;
  let stopping: Promise<void> | undefined;
  let saving = Promise.resolve();
  let saveId = 0;
  let restoreFailed = false;

  function update(patch: Partial<OutputStatus>) {
    status = { ...status, ...patch };
    notify();
  }

  function save(enabled: boolean) {
    const id = ++saveId;
    saving = saving.then(async () => {
      try {
        await settings.save(kind, enabled);
        if (id === saveId && status.settingsError) update({ settingsError: null });
      } catch {
        if (id === saveId) {
          update({ settingsError: "設定を保存できませんでした。次回起動時に反映されない可能性があります。" });
        }
      }
    });
    return saving;
  }

  // Disconnect synchronously. A new start waits for this route's teardown only.
  function stop() {
    disconnect?.();
    disconnect = undefined;
    if (!active) return Promise.resolve();
    return stopping ??= Promise.resolve().then(async () => {
      try {
        await endpoint.stop();
        active = false;
      } finally {
        stopping = undefined;
      }
    });
  }

  async function fail(id: number, message: string) {
    if (requested !== id) return;
    const cleanup = ++requested;
    update({ state: "error", error: message });
    try {
      await stop();
    } catch (error) {
      if (cleanup === requested) update({ error: message + " " + errorText(error) });
    }
  }

  async function apply(enabled: boolean) {
    const id = ++requested;
    update({ enabled, state: enabled ? "starting" : "stopping", error: null });
    try {
      await stop();
    } catch (error) {
      if (requested === id) update({ state: "error", error: errorText(error) });
      return;
    }
    if (requested !== id) return;
    if (!enabled) {
      update({ state: "stopped" });
      return;
    }

    active = true;
    try {
      await endpoint.start((sink) => {
        if (requested !== id || disconnect) throw new Error("出力の購読は無効です。");
        const unsubscribe = connect(guardDelivery(sink, (error) => { void fail(id, errorText(error)); }));
        if (requested !== id) {
          unsubscribe();
          throw new Error("出力を停止しました。");
        }
        const release = () => unsubscribe();
        disconnect = release;
        return () => {
          if (disconnect !== release) return;
          disconnect = undefined;
          release();
        };
      }, (message) => { void fail(id, message); });
      if (requested === id) update({ state: "running" });
    } catch (error) {
      await fail(id, errorText(error));
    }
  }

  async function restore() {
    const id = ++requested;
    update({ state: "restoring", settingsError: null });
    try {
      const enabled = await settings.load(kind);
      if (id === requested) {
        restoreFailed = false;
        await apply(enabled);
      }
    } catch {
      if (id !== requested) return;
      restoreFailed = true;
      update({ state: "error", settingsError: "設定を読み込めなかったため、出力を停止しています。" });
    }
  }

  return {
    status: () => status,
    restore: () => requested === 0 ? restore() : Promise.resolve(),
    async setEnabled(enabled: boolean) {
      if (status.enabled === enabled && status.state !== "restoring" && status.state !== "error") {
        if (status.settingsError) await save(enabled);
        return;
      }
      restoreFailed = false;
      await Promise.all([save(enabled), apply(enabled)]);
    },
    async retry() {
      if (restoreFailed) return restore();
      await Promise.all([
        status.settingsError ? save(status.enabled) : undefined,
        status.state === "error" ? apply(status.enabled) : undefined
      ]);
    },
    async dispose() {
      ++requested;
      await Promise.all([
        saving,
        stop().then(
          () => update({ state: "stopped" }),
          (error) => update({ state: "error", error: errorText(error) })
        )
      ]);
    }
  };
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// A synchronous delivery failure also needs to shut down the endpoint and expose retry.
function guardDelivery(sink: StageOutputSink, fail: (error: unknown) => void): StageOutputSink {
  function guard<T extends unknown[]>(send: (...args: T) => void) {
    return (...args: T) => {
      try {
        send.apply(sink, args);
      } catch (error) {
        fail(error);
        throw error;
      }
    };
  }
  return {
    publishRuntimeExportLoaded: guard(sink.publishRuntimeExportLoaded),
    clearRuntimeExport: guard(sink.clearRuntimeExport),
    publishActiveVariantSelection: guard(sink.publishActiveVariantSelection),
    publishDynamicsTuningProfile: guard(sink.publishDynamicsTuningProfile),
    publishLiveParameterFrame: guard(sink.publishLiveParameterFrame),
    clearLatestFrame: guard(sink.clearLatestFrame),
    publishStageDisplayState: guard(sink.publishStageDisplayState)
  };
}
