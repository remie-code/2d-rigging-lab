import { parseStageFrame } from "../../../shared/stage-frame";
import { RuntimeChild } from "./runtime-child";
import { ThreeDRuntimeError } from "./runtime-error";
import { InputDelivery } from "./input-delivery";
import { HandTransport } from "./hand-transport";
import { AutonomousTransport } from "./autonomous-transport";
import type {
  ThreeDConfigure, ThreeDFrame, ThreeDInputSample, ThreeDRuntime, ThreeDRuntimeOptions, ThreeDView
} from "./three-d-runtime";
import { isObject, type Message } from "./wire";

const defaults = { startupMs: 30000, controlMs: 5000, stopMs: 3000, pingMs: 1000, inputMs: 5000 };

function completion() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function check(valid: unknown, reason = "Invalid 3D runtime response"): asserts valid {
  if (!valid) throw new Error(reason);
}

// Unity StageView uses single-precision zoom and Vector2 coordinates.
function finiteFloat(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(Math.fround(value));
}

function isView(view: unknown): view is ThreeDView {
  return isObject(view) && view.coordinateSpace === "stage-frame-center-v2" &&
    finiteFloat(view.zoomScale) && Math.fround(view.zoomScale) > 0 &&
    isObject(view.pan) && finiteFloat(view.pan.x) && finiteFloat(view.pan.y);
}

interface Pending {
  expected: string;
  accept: (message: Message) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class RuntimeSession implements ThreeDRuntime {
  hand?: HandTransport;
  autonomous?: AutonomousTransport;
  private inputSource: "tracking" | "autonomous" | undefined;
  private readonly config: ThreeDConfigure;
  private readonly timeouts: typeof defaults;
  private readonly input: InputDelivery;
  private supportsTrackedStance = false;
  private readonly ready = completion();
  private readonly closed = completion();
  private readonly pending = new Map<number, Pending>();
  private readonly child = new RuntimeChild({
    authenticated: () => this.configure(),
    receive: (message) => this.receive(message),
    disconnected: () => {
      if (!this.stopped) this.fail(new Error("3D IPC disconnected"));
    },
    exited: (code) => {
      // The OS can report exit before the last TCP packet reaches Node.
      if (this.phase !== "stopping" || code !== 0) {
        this.fail(new Error(`3D child exited unexpectedly (${code})`));
        return;
      }
      this.exited = true;
      this.finishStop();
    },
    failed: (error) => this.fail(error)
  });
  private phase: "starting" | "running" | "stopping" | "closed" = "starting";
  private stopped = false;
  private exited = false;
  private outputEnabled = false;
  private deadline?: NodeJS.Timeout;
  private heartbeat?: NodeJS.Timeout;
  private queue = Promise.resolve();
  private pinging: Promise<void> | undefined;

  constructor(private readonly options: ThreeDRuntimeOptions) {
    this.config = structuredClone(options.configure);
    this.timeouts = { ...defaults, ...options.timeouts };
    this.input = new InputDelivery(
      (sample) => {
        if (!this.supportsTrackedStance) delete sample.trackedStance;
        return this.child.send("input", sample);
      },
      options.nowMs ?? (() => performance.now()),
      this.timeouts.inputMs,
      options.onInputTimeout,
      () => { if (this.phase === "running") options.onInputResumed?.(); }
    );
    // A crash can precede the caller's first stop(). Preserve the rejection for every waiter.
    void this.closed.promise.catch(() => {});
  }

  get pid(): number {
    this.requireRunning();
    return this.child.pid;
  }

  get exitConfirmed(): boolean {
    return this.child.exitConfirmed;
  }

  async start(): Promise<ThreeDRuntime> {
    this.options.signal?.throwIfAborted();
    if (!parseStageFrame(this.config.frame) || !isView(this.config.view) ||
        !Number.isSafeInteger(this.config.revision) || this.config.revision < 0) {
      throw new Error("Invalid 3D frame or view");
    }
    this.options.signal?.addEventListener("abort", this.abort, { once: true });
    this.deadline = setTimeout(() => this.fail(new Error("3D startup timeout")), this.timeouts.startupMs);
    this.child.start(this.options.executable, this.options.args);
    await this.ready.promise;
    if (this.phase !== "running") {
      await this.closed.promise;
      throw new Error("3D startup cancelled");
    }
    return this;
  }

  private readonly abort = () => {
    if (this.phase === "starting") this.fail(new Error("3D startup aborted"));
    else void this.stop();
  };

  private sameSize(message: Message): boolean {
    return message.pixelWidth === this.config.frame.pixelWidth &&
      message.pixelHeight === this.config.frame.pixelHeight;
  }

  private configure(): void {
    void this.request("configure", this.config, "ready", (message) => {
      check(this.phase === "starting");
      check(message.supportsMotionMirror === true, "3D runtime does not support motion mirroring");
      check(message.modelId === this.config.modelId, "3D runtime loaded a different model");
      check(message.sha256 === this.config.sha256, "3D runtime loaded a different bundle");
      check(this.sameSize(message), "3D runtime initial frame size mismatch");
      check(message.enabled === false, "3D runtime enabled output before authorization");
      this.supportsTrackedStance = message.supportsTrackedStance === true;
      if (message.supportsHandTracking === true) {
        this.hand = new HandTransport(this.child, this.timeouts.inputMs, () => this.claim("tracking"));
      }
      if (message.supportsAutonomousV1 === true) {
        this.autonomous = new AutonomousTransport(
          this.config, () => this.claim("autonomous"),
          (type, fields, expected, apply) => this.request(type, fields, expected, apply,
            type === "autonomousActivate" ? this.timeouts.controlMs : this.timeouts.inputMs),
          error => { if (this.phase === "running") this.fail(error); },
          this.options.nowMs ?? (() => performance.now()),
          message.supportsGazeEpoch === true
        );
      }
      clearTimeout(this.deadline);
      this.phase = "running";
      this.heartbeat = setInterval(() => {
        if (!this.pinging) {
          void this.ping().catch((error) => {
            if (this.phase === "running") this.fail(error);
          });
        }
      }, this.timeouts.pingMs);
      this.ready.resolve();
    }, this.timeouts.startupMs).catch((error) => this.fail(error));
  }

  private request(
    type: string, fields: object, expected: string, apply: (message: Message) => void,
    timeoutMs = this.timeouts.controlMs
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const seq = this.child.send(type, fields);
      const timer = setTimeout(() => this.fail(new Error(`3D ${type} timeout`)), timeoutMs);
      this.pending.set(seq, {
        expected, timer, reject,
        accept: (message) => {
          apply(message);
          resolve();
        }
      });
    });
  }

  private receive(message: Message): void {
    check(!this.stopped);
    const { type, replyTo } = message;
    if (type === "handAck" && this.hand) {
      this.hand.acknowledge(replyTo, message.ack);
      return;
    }
    if (type === "inputAck") {
      this.input.acknowledge(replyTo);
      return;
    }
    let failure: ThreeDRuntimeError | undefined;
    if (type === "error") {
      check(typeof message.code === "string" && typeof message.message === "string");
      failure = new ThreeDRuntimeError(message.code);
      // Notifications and input writes have no request promise to receive the failure.
      if (replyTo === undefined || this.input.awaitsReply(replyTo)) throw failure;
    }
    if (replyTo === undefined) {
      check(this.phase !== "starting");
      if (type === "autonomousGestureStarted" && this.autonomous) {
        this.autonomous.gesture(message);
      } else if (type === "previewState") {
        check(typeof message.visible === "boolean");
        if (this.phase === "running") this.options.onPreviewState?.(message.visible);
      } else if (type === "viewChanged") {
        check(isView(message.view) && Number.isSafeInteger(message.baseRevision));
        if (this.phase === "running") {
          if (message.baseRevision === this.config.revision) {
            this.options.onViewChanged?.(message.view, this.config.revision);
          } else {
            this.options.onStaleView?.();
          }
        }
      } else {
        throw new Error("Unexpected 3D runtime notification");
      }
      return;
    }
    check(typeof replyTo === "number");
    const pending = this.pending.get(replyTo);
    check(pending, "Unexpected 3D runtime replyTo");
    if (failure) {
      pending.reject(failure);
    } else {
      check(type === pending.expected, `Expected 3D runtime response ${pending.expected}`);
      pending.accept(message);
    }
    clearTimeout(pending.timer);
    this.pending.delete(replyTo);
  }

  private control(operation: () => Promise<void>): Promise<void> {
    const result = this.queue.then(async () => {
      this.requireRunning();
      await operation();
      this.requireRunning();
    });
    this.queue = result.catch(() => {});
    return result;
  }

  private requireRunning(): void {
    if (this.phase !== "running") throw new Error("3D session is no longer active");
  }

  private release(): Promise<void> {
    return this.request("output", { enabled: false }, "outputState", (message) => {
      check(message.enabled === false);
      this.outputEnabled = false;
    }).catch((error) => {
      this.fail(error);
      throw error;
    });
  }

  setOutput(enabled: boolean): Promise<void> {
    return this.control(async () => {
      if (!enabled) return this.release();
      try {
        await this.request("output", { enabled }, "outputState", (message) => {
          check(typeof message.enabled === "boolean");
          this.outputEnabled = message.enabled && this.sameSize(message) &&
            message.senderName === this.config.senderName;
        });
        if (!this.outputEnabled) throw new Error("3D sender name or size mismatch");
      } catch (error) {
        if (this.phase === "running") await this.release();
        throw error;
      }
    });
  }

  setFrame(frame: ThreeDFrame): Promise<void> {
    const next = parseStageFrame(frame);
    return this.control(() => {
      if (!next) throw new Error("Invalid 3D frame");
      if (this.outputEnabled) throw new Error("Disable 3D output before changing the frame");
      return this.request("frame", { frame: next }, "frameState", () => {
        this.config.frame = next;
      });
    });
  }

  setView(view: ThreeDView, revision: number): Promise<void> {
    const next = structuredClone(view);
    return this.control(() => {
      if (!isView(next) || !Number.isSafeInteger(revision) || revision <= this.config.revision) {
        throw new Error("Invalid or stale 3D view");
      }
      return this.request("view", { view: next, revision }, "viewState", (message) => {
        check(message.revision === revision);
        this.config.revision = revision;
      });
    });
  }

  setPreview(visible: boolean): Promise<void> {
    return this.control(() => this.request("preview", { visible }, "previewState", (message) => {
      check(message.visible === visible);
    }));
  }

  ping(): Promise<void> {
    if (this.phase !== "running") return Promise.reject(new Error("3D session is no longer active"));
    return this.pinging ??= this.request("ping", {}, "pong", () => {})
      .then(() => this.requireRunning())
      .finally(() => { this.pinging = undefined; });
  }

  private claim(source: "tracking" | "autonomous"): boolean {
    if (this.phase !== "running") return false;
    this.inputSource ??= source;
    return this.inputSource === source;
  }

  sendInput(sample: ThreeDInputSample): void {
    if (this.claim("tracking")) this.input.submit(sample);
  }

  discardPendingInput(): void {
    this.input.discardPending();
  }

  stop(): Promise<void> {
    if (this.phase === "running") {
      this.phase = "stopping";
      this.autonomous?.close();
      this.hand?.close();
      this.input.suspend();
      clearInterval(this.heartbeat);
      this.deadline = setTimeout(() => this.fail(new Error("3D stop timeout")), this.timeouts.stopMs);
      void this.queue.then(() => this.release()).then(() =>
        this.request("stop", {}, "stopped", () => {
          this.stopped = true;
        })
      ).then(() => this.finishStop()).catch((error) => this.fail(error));
    }
    return this.closed.promise;
  }

  private finishStop(): void {
    if (!this.stopped || !this.exited || this.phase !== "stopping") return;
    this.cleanup(new Error("3D session stopped"));
    this.child.dispose();
    this.closed.resolve();
  }

  private cleanup(error: Error): void {
    this.phase = "closed";
    this.autonomous?.close();
    this.hand?.close();
    this.options.signal?.removeEventListener("abort", this.abort);
    this.input.suspend();
    clearInterval(this.heartbeat);
    clearTimeout(this.deadline);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private fail(error: Error): void {
    if (this.phase === "closed") return;
    const notify = this.phase === "running";
    // Before ready the child has never been authorized to start output.
    const graceMs = this.phase === "starting" ? 0 : Math.min(1000, this.timeouts.stopMs);
    this.cleanup(error);
    const reject = (failure: Error) => {
      this.ready.reject(failure);
      this.closed.reject(failure);
    };
    void this.child.terminate(this.timeouts.stopMs, graceMs).then(() => reject(error), reject);
    if (notify) this.options.onFailure?.(error);
  }
}
