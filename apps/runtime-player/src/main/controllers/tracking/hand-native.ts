import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { TextDecoder } from "node:util";
import {
  isCounter, maxObservationAgeUs, maxObservationBytes, parseHandObservation, type HandObservation
} from "../../stage/three-d/hand-observation";
import { isObject } from "../../stage/three-d/wire";

export type HandNativeExit = "stopped" | "camera" | "inference" | "stalled" | "unavailable" | "failed";

export interface HandNativeSession {
  readonly closed: Promise<HandNativeExit>;
  setPreview(enabled: boolean): void;
  stop(): Promise<void>;
}

interface CameraOptions {
  id: string;
  generation: number;
  onObservation(bytes: Uint8Array, transitUs: number, observation: HandObservation): void;
  onPreview(jpegBase64: string, seq: number): void;
}

type Camera = { id: string; name: string };

export interface HandNative {
  list(signal?: AbortSignal): Promise<Camera[]>;
  start(options: CameraOptions): HandNativeSession;
}

const defaults = { listMs: 5000, startMs: 32000, stallMs: 2500, stopMs: 2000 };
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// libuv on Windows and the native capture callback both use QueryPerformanceCounter.
export function handNowUs(): number {
  return Number(process.hrtime.bigint() / 1000n);
}

function validLabel(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && !/\p{Cc}/u.test(value);
}

function parseCameras(bytes: Buffer): Camera[] {
  const devices: unknown = JSON.parse(utf8.decode(bytes));
  const ids = new Set<string>();
  if (!Array.isArray(devices)) throw new Error();
  return devices.map((item: unknown) => {
    if (!isObject(item) || !validLabel(item.id) || !validLabel(item.name) ||
        Object.keys(item).length !== 2 || ids.has(item.id)) throw new Error();
    ids.add(item.id);
    return { id: item.id, name: item.name };
  });
}

// Bound memory before LF, including hostile or interrupted writes. Discard through
// the next LF on overflow so that a suffix cannot be parsed as a separate frame.
function lines(limit: number, receive: (line: Buffer) => void) {
  const partial = Buffer.allocUnsafe(limit);
  let used = 0;
  let overflow = false;
  return (chunk: Buffer) => {
    for (let start = 0; start < chunk.length;) {
      const lf = chunk.indexOf(10, start);
      const part = chunk.subarray(start, lf < 0 ? chunk.length : lf);
      if (used + part.length > limit) overflow = true;
      if (!overflow) {
        if (!used && lf >= 0) receive(part);
        else {
          used += part.copy(partial, used);
          if (lf >= 0) receive(Buffer.from(partial.subarray(0, used)));
        }
      }
      if (lf < 0) return;
      used = 0;
      overflow = false;
      start = lf + 1;
    }
  };
}

function enumerate(child: ChildProcessWithoutNullStreams, timeoutMs: number, signal?: AbortSignal) {
  return new Promise<Camera[]>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    const abort = () => {
      failed = true;
      child.kill();
    };
    const deadline = setTimeout(abort, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    child.on("error", () => { failed = true; });
    child.stdin.on("error", abort);
    child.stdout.on("error", abort);
    child.stderr.on("error", abort);
    child.stderr.resume();
    child.stdin.end();
    child.stdout.on("data", (bytes: Buffer) => {
      if (failed) return;
      size += bytes.length;
      if (size > 1024 * 1024) abort();
      else chunks.push(bytes);
    });
    child.once("close", (code) => {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
      if (!failed && code === 0) {
        try {
          resolve(parseCameras(Buffer.concat(chunks)));
          return;
        } catch { /* Never return native diagnostics or device data on error. */ }
      }
      reject(new Error("Camera enumeration unavailable"));
    });
  });
}

// The JPEG and observation arrive on independent pipes. Only pair a preview with
// a verified, still fresh capture made after the latest explicit preview request.
class Preview {
  private since: number | undefined;
  private readonly captures = new Map<number, number>();
  private pending: { seq: number; jpeg: string } | undefined;
  private expiry: NodeJS.Timeout | undefined;
  private last = 0;
  private decode = this.decoder();

  constructor(private readonly show: CameraOptions["onPreview"]) {}

  set(enabled: boolean): boolean {
    if (enabled === (this.since !== undefined)) return false;
    this.since = enabled ? handNowUs() : undefined;
    this.captures.clear();
    this.clearPending();
    this.decode = this.decoder();
    return true;
  }

  data(chunk: Buffer): void {
    if (this.since !== undefined) this.decode(chunk);
  }

  observe({ seq, captureUs }: HandObservation): void {
    if (this.since === undefined || captureUs < this.since) return;
    for (const [id, time] of this.captures) {
      if (captureUs - time > maxObservationAgeUs || this.captures.size >= 8) this.captures.delete(id);
    }
    this.captures.set(seq, captureUs);
    this.deliver();
  }

  private clearPending(): void {
    clearTimeout(this.expiry);
    this.pending = undefined;
  }

  private deliver(): void {
    if (!this.pending) return;
    const { seq, jpeg } = this.pending;
    const time = this.captures.get(seq);
    if (time === undefined) return;
    this.clearPending();
    if (handNowUs() - time > maxObservationAgeUs) return;
    this.last = seq;
    this.show(jpeg, seq);
  }

  private decoder() {
    return lines(128 * 1024, line => {
      if (this.since === undefined || line[0] !== 123) return;
      let data: unknown;
      try { data = JSON.parse(utf8.decode(line)); } catch { return; }
      if (!isObject(data) || Object.keys(data).length !== 2 || !isCounter(data.seq) ||
          data.seq <= this.last || typeof data.preview !== "string") return;
      const jpeg = Buffer.from(data.preview, "base64");
      if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 || jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9 ||
          jpeg.toString("base64") !== data.preview) return;
      this.clearPending();
      this.pending = { seq: data.seq, jpeg: data.preview };
      this.expiry = setTimeout(() => this.clearPending(), maxObservationAgeUs / 1000);
      this.deliver();
    });
  }
}

function session(child: ChildProcessWithoutNullStreams, options: CameraOptions, timeouts: typeof defaults): HandNativeSession {
  const preview = new Preview(options.onPreview);
  let previewAvailable = true;
  let reason: HandNativeExit | undefined;
  let lastSeq = 0;
  let lastCapture = 0;
  let deadline = setTimeout(() => finish("stalled"), timeouts.startMs);

  function setPreview(enabled: boolean) {
    if (reason || (enabled && !previewAvailable) || !preview.set(enabled)) return;
    if (child.stdin.writable) child.stdin.write(enabled ? "P" : "p");
  }

  function finish(exit: HandNativeExit) {
    if (reason) return;
    reason = exit;
    preview.set(false);
    clearTimeout(deadline);
    deadline = setTimeout(() => child.kill(), timeouts.stopMs);
    child.stdin.end();
  }

  const closed = new Promise<HandNativeExit>(resolve => {
    child.once("close", code => {
      clearTimeout(deadline);
      preview.set(false);
      reason ??= code === 4 ? "camera" : code === 3 ? "inference" :
        code === 5 ? "stalled" : code === 2 ? "unavailable" : "failed";
      resolve(reason);
    });
  });

  child.on("error", () => finish("unavailable"));
  child.stdin.on("error", () => finish("failed"));
  child.stdout.on("error", () => finish("failed"));
  child.stderr.on("error", () => {
    previewAvailable = false;
    setPreview(false);
  });
  child.stderr.on("data", (chunk: Buffer) => {
    try { preview.data(chunk); } catch { setPreview(false); }
  });
  child.stdout.on("data", lines(maxObservationBytes, bytes => {
    if (reason) return;
    const sample = parseHandObservation(bytes);
    if (!sample || sample.generation !== options.generation || sample.seq <= lastSeq ||
        sample.captureUs < lastCapture) return;
    const elapsedUs = handNowUs() - sample.captureUs;
    if (elapsedUs < 0 || Math.max(elapsedUs, sample.ageUs) > maxObservationAgeUs) return;
    lastSeq = sample.seq;
    lastCapture = sample.captureUs;
    clearTimeout(deadline);
    deadline = setTimeout(() => finish("stalled"), timeouts.stallMs);
    try {
      options.onObservation(bytes, Math.max(0, elapsedUs - sample.ageUs), sample);
    } catch {
      finish("failed");
      return;
    }
    // Either pipe can complete a preview pair. A failing viewer must not stop capture.
    try { preview.observe(sample); } catch { setPreview(false); }
  }));

  return {
    closed,
    setPreview,
    async stop() {
      finish("stopped");
      await closed;
    }
  };
}

/** This fixed message is safe for the settings window, even with a custom user data root. */
export class MissingHandModelError extends Error {
  constructor(defaultUserDataPath: string, appDataPath?: string) {
    const relative = appDataPath && path.relative(appDataPath, defaultUserDataPath);
    const root = relative === path.join("@private-2d-rigging-lab", "runtime-player") || relative === "Runtime Player"
      ? "%APPDATA%\\" + relative : "Player の共通データフォルダー（--user-data-dir の指定先）";
    super(root + "\\hand-tracking\\end2end.onnx に手の推定モデルを配置して、手の設定をオフからオンに戻してください。");
  }
}

export function createHandNative(options: {
  resourcesPath: string;
  timeouts?: Partial<typeof defaults>;
} & ({ packaged: true; defaultUserDataPath: string; appDataPath?: string } | { packaged: false })): HandNative {
  const timeouts = { ...defaults, ...options.timeouts };
  const directory = (!options.packaged && process.env.RUNTIME_PLAYER_HAND_DIR) ||
    path.join(options.resourcesPath, "hand-tracking");
  // Resolve before any slot-specific location can be mistaken for the shared model directory.
  const model = options.packaged
    ? path.join(options.defaultUserDataPath, "hand-tracking", "end2end.onnx")
    : process.env.RUNTIME_PLAYER_HAND_MODEL;
  function launch(args: string[]) {
    if (!path.isAbsolute(directory)) throw new Error("Missing hand runtime");
    try {
      return spawn(path.join(directory, "rtmw-camera.exe"), args, { windowsHide: true, shell: false });
    } catch {
      // Spawn errors can contain the original argument list and private paths.
      throw new Error("Hand runtime unavailable");
    }
  }
  return {
    async list(signal) {
      signal?.throwIfAborted();
      return enumerate(launch(["--list"]), timeouts.listMs, signal);
    },
    start(camera) {
      if (!model || !path.isAbsolute(model) || !validLabel(camera.id) || !isCounter(camera.generation)) {
        throw new Error("Invalid hand runtime configuration");
      }
      if (options.packaged) {
        // Recheck at start so adding the file only requires toggling hands, not restarting Player.
        let present = false;
        try { present = statSync(model).isFile(); } catch { /* Never expose filesystem diagnostics. */ }
        if (!present) throw new MissingHandModelError(options.defaultUserDataPath, options.appDataPath);
      }
      return session(launch(["--camera", camera.id, String(camera.generation), model]), camera, timeouts);
    }
  };
}
