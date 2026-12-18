import type {
  OutputKind,
  OutputStatus,
  RuntimePlayerOutputStatus
} from "../../preload/output-bridge-contract";
import type { StageFrame } from "../../shared/stage-frame";
import type { ThreeDRuntime } from "../stage/three-d/three-d-runtime";
import { createBrowserRuntime } from "./browser-runtime";
import type { ConnectOutput, OutputEndpoint, Spout2OutputEndpoint } from "./output-endpoint";
import { createOutputFrame } from "./output-frame";
import type { StageOutputSink } from "../stage/stage-output";
import { createOutputSettings, type OutputSettings } from "./output-settings";
import { createRuntimeSpout2 } from "./spout2/runtime-spout2";

type Listener = (status: RuntimePlayerOutputStatus) => void;
type ThreeDOutput = Pick<ThreeDRuntime, "setOutput" | "setFrame">;
export type OutputRuntime =
  | { readonly kind: "2d" }
  | { readonly kind: "3d"; readonly runtime: ThreeDOutput };
export type OutputManager = ReturnType<typeof createOutputManager>;

export function createOutputManager(input: {
  readonly slotUserDataPath: string;
  readonly connectOutput: ConnectOutput;
  readonly browser: OutputEndpoint;
  readonly spout2: Spout2OutputEndpoint;
  readonly runtime?: OutputRuntime | null;
  readonly helperPath?: string;
  readonly settings?: OutputSettings;
  readonly onFrameChanged?: (frame: StageFrame) => void;
}) {
  const settings = input.settings ?? createOutputSettings(input.slotUserDataPath);
  const listeners = new Set<Listener>();
  let revision = 0;
  let closed = false;
  let restoring: Promise<void> | undefined;
  let restoringFrame: Promise<void> | undefined;
  let frameReady = false;
  let spout2Intent = 0;
  let restoringSpout2: Promise<void> | undefined;
  let changing: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let runtime: OutputRuntime | null = input.runtime === undefined ? { kind: "2d" } : input.runtime;
  let generation = 0;
  let frameNeedsRecovery = false;
  const browser = createBrowserRuntime(input.connectOutput, runtime?.kind === "2d");
  const spout2 = createRuntimeSpout2({
    spout2: input.spout2,
    ...(input.helperPath === undefined ? {} : { helperPath: input.helperPath }),
    getRuntime: () => runtime,
    getFrame: (): StageFrame => frame.getSpout2Frame()
  });
  const routes = {
    browser: createRoute("browser", input.browser, settings, browser.connect, notify),
    spout2: createRoute("spout2", spout2, settings, input.connectOutput, notify,
      () => runtime !== null && !frameNeedsRecovery && !closed)
  };
  const frame = createOutputFrame({
    slotUserDataPath: input.slotUserDataPath,
    closed: () => closed,
    spout2Enabled: () => routes.spout2.status().enabled,
    frameNeedsRecovery: () => frameNeedsRecovery,
    restartSpout2: applyRuntimeFrame,
    publish(next) {
      try {
        input.onFrameChanged?.(next);
      } catch (error) {
        console.error("Could not report Stage frame change", error);
      }
    },
    notify
  });

  function restoreFrame() {
    return restoringFrame ??= frame.reload().then(() => { frameReady = true; });
  }

  // Frame edits and runtime changes share a queue. A failed handoff rejects
  // its own caller but a later request must be able to retry the release.
  async function enqueue(action: () => Promise<void>) {
    const previous = Promise.all([restoreFrame(), restoringSpout2, changing]);
    const operation = previous.then(action);
    const barrier = operation.catch(() => {});
    changing = barrier;
    try {
      await operation;
    } finally {
      if (changing === barrier) changing = undefined;
    }
  }

  async function changeFrame(action: () => Promise<void>) {
    if (!closed) await enqueue(action);
    return getStatus();
  }

  async function applyRuntimeFrame() {
    const current = runtime;
    if (closed) return;
    // A failed release during rollback can leave Unity on the candidate
    // size. Never re-authorize it until the committed size is confirmed.
    if (current?.kind === "3d") frameNeedsRecovery = true;
    await routes.spout2.suspend();
    if (!current) return;
    function interrupted() {
      if (!closed && current === runtime) return false;
      if (routes.spout2.status().enabled) {
        throw new Error("切替または終了のため、変更後の送信を確認できませんでした。");
      }
      return true;
    }
    if (interrupted()) return;
    if (current.kind === "3d") {
      await current.runtime.setFrame(frame.getSpout2Frame());
      frameNeedsRecovery = false;
    }
    if (!interrupted()) await routes.spout2.restart();
  }

  function showBrowser(visible: boolean) {
    try {
      browser.setVisible(visible);
    } catch (error) {
      routes.browser.reportFailure(error);
    }
  }

  function setRuntime(next: OutputRuntime | null): Promise<void> {
    if (closed) return closing ?? Promise.resolve();
    const id = ++generation;
    // Cancel delivery immediately, even during startup or a size change.
    // The endpoint retains its owner until the sender is actually gone.
    runtime = null;
    showBrowser(false);
    const release = routes.spout2.suspend().then(
      () => null, (error: unknown) => ({ error })
    );
    return enqueue(async () => {
      const failure = await release;
      if (failure) throw failure.error;
      if (closed || generation !== id) return;
      frameNeedsRecovery = false;
      if (!next) return;
      // The frame may have changed while Unity was loading the model.
      if (next.kind === "3d") await next.runtime.setFrame(frame.getFrame());
      if (closed || generation !== id) return;
      runtime = next;
      showBrowser(next.kind === "2d");
      await routes.spout2.resume();
    });
  }

  function getStatus(): RuntimePlayerOutputStatus {
    return {
      revision, browser: routes.browser.status(), spout2: routes.spout2.status(),
      frame: frame.getFrame(), frameError: frame.getError(),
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
    setRuntime,
    confirmRuntimeExit: (child: ThreeDOutput) => spout2.confirmRuntimeExit(child),
    getFrame: frame.getFrame,
    getSpout2Frame: frame.getSpout2Frame,
    restoreFrame,
    setFrame: (value: unknown) => changeFrame(() => frame.set(value)),
    retryFrame: () => changeFrame(frame.reload),
    onStatusChanged(listener: Listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    restore(): Promise<void> {
      if (closed) return Promise.resolve();
      if (restoring) return restoring;
      const ready = changing ?? restoreFrame();
      restoringSpout2 = ready.then(() => { if (!closed) return routes.spout2.restore(); });
      const browser = ready.then(() => { if (!closed) return routes.browser.restore(); });
      return restoring = Promise.all([browser, restoringSpout2]).then(() => {});
    },
    async setEnabled(kind: OutputKind, enabled: boolean) {
      if (!closed && kind === "spout2") {
        // OFF must still cancel a pending start. A deferred ON may not
        // overtake a later OFF or acquire the name before frame recovery.
        const id = ++spout2Intent;
        if (enabled && changing) await changing;
        else if (enabled && !frameReady) await restoreFrame();
        if (id !== spout2Intent) return getStatus();
      }
      if (!closed) await routes[kind].setEnabled(enabled);
      return getStatus();
    },
    async retry(kind: OutputKind) {
      if (kind === "spout2" && changing) await changing;
      if (!closed) await routes[kind].retry();
      return getStatus();
    },
    dispose(): Promise<void> {
      closed = true;
      listeners.clear();
      return closing ??= Promise.all([
        changing, restoringFrame, routes.browser.dispose(), routes.spout2.dispose()
      ]).then(() => {});
    }
  };
}

function createRoute(
  kind: OutputKind,
  endpoint: OutputEndpoint,
  settings: OutputSettings,
  connect: ConnectOutput,
  notify: () => void,
  canStart: () => boolean = () => true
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
        if (id === saveId) update({ saving: false, settingsError: null });
      } catch {
        if (id === saveId) {
          update({ saving: false, settingsError: "設定を保存できませんでした。次回起動時に反映されない可能性があります。" });
        }
      }
    });
    update({ saving: true });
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
    if (!enabled || !canStart()) {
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
    reportFailure(error: unknown) {
      if (status.state !== "error") void fail(requested, errorText(error));
    },
    async suspend() {
      // Leave the in-flight preference read alone. apply() checks canStart
      // again after teardown and will remain stopped without a runtime.
      if (status.state === "restoring" || status.state === "stopped" || restoreFailed) return;
      const id = ++requested;
      update({ state: "stopping", error: null });
      try {
        await stop();
        if (requested === id) update({ state: "stopped" });
      } catch (error) {
        if (requested === id) update({ state: "error", error: errorText(error) });
        throw error;
      }
    },
    async resume() {
      if (status.enabled) await apply(true);
    },
    async restart() {
      if (!status.enabled) return;
      await apply(true);
      if (status.enabled && status.state !== "running") {
        throw new Error(status.error ?? "Spout2 を再開できませんでした。");
      }
    },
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
