import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isWindowTarget } from "./window-target.mjs";

const executable = fileURLToPath(new URL("../../native/wgc/dist/soul-wgc.exe", import.meta.url));
const maxBytes = 32 * 1024 * 1024;
export const GRAY_BYTES = 320 * 180;
const failure = (kind, message) => ({ error: { kind, message } });

/**
 * A single, already resolved target. The caller owns serialization, restart and
 * target changes. Stop, cancellation, timeout or broken framing retires this pipe,
 * so a late response can never be consumed by a subsequent request.
 */
export function createWgcCapture(target, { spawnImpl = spawn, timeoutMs = 2000, onEvent = () => {} } = {}) {
  if (!isWindowTarget(target)) throw new TypeError("Invalid WGC window target");
  const args = [String(target.pid), target.hwnd, target.processStartedAt];
  const windowIdentity = args.join(":");
  const child = spawnImpl(executable, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  let pending, terminal, killTimer;
  const closed = new Promise((resolve) => {
    child.once("close", (code, signal) => {
      clearTimeout(killTimer);
      terminal ??= failure("failed", "WGC helper exited");
      finish(terminal);
      resolve({ code, signal });
    });
  });

  function finish(result) {
    if (!pending) return;
    const job = pending;
    pending = undefined;
    clearTimeout(job.timer);
    job.signal?.removeEventListener("abort", stop);
    job.resolve(result);
  }

  function retire(result) {
    if (terminal) return closed;
    terminal = result;
    finish(result);
    child.stdin.end();
    killTimer = setTimeout(() => child.kill(), 500).unref();
    return closed;
  }

  function stop() {
    return retire(failure("aborted", "WGC helper stopped"));
  }

  const broken = () => retire(failure("failed", "WGC transport failed"));
  child.on("error", broken);
  child.stdin.on("error", broken);
  child.stdout.on("error", broken);
  child.stdout.on("end", broken);

  // Transitions may arrive while idle, before a reply or immediately after its last byte.
  let header = "";
  function parseHeader(line) {
    const event = /^EVENT (paused|resumed|lost|refresh|resized)$/.exec(line);
    if (event) {
      if (event[1] === "lost") retire(failure("notFound", "Selected window closed"));
      onEvent(event[1]);
      return;
    }
    const job = pending;
    if (!job) return broken();
    if (job.sample && line === "ERR gap") return finish(failure("gap", "No frame available yet"));
    const error = /^ERR (notFound|minimized|timeout|failed)(?: ([\da-f]{8}))?$/.exec(line);
    if (error) {
      const result = failure(error[1], line);
      return error[1] === "minimized" ? finish(result) : retire(result);
    }
    if (job.gray !== line.startsWith("GRAY ")) return broken();
    const ok = /^(?:OK|GRAY) (\d+) (\d+) (\d+) (\d+)(?: (\d+) (\d+) (\d+))?$/.exec(line);
    if (!ok || Boolean(ok[5]) !== Boolean(job.secondarySide)) return broken();
    const [, w, h, capturedAtMs, bytes, w2, h2, bytes2] = ok.map(Number);
    if (!Number.isSafeInteger(capturedAtMs) || capturedAtMs <= 0) return broken();
    job.parts = [{ width: w, height: h, bytes, side: job.side }];
    if (job.secondarySide) job.parts.push({ width: w2, height: h2, bytes: bytes2, side: job.secondarySide });
    for (const part of job.parts) {
      if (!part.width || !part.height || Math.max(part.width, part.height) > part.side ||
          part.bytes < 4 || part.bytes > maxBytes) return broken();
    }
    job.capturedAtMs = capturedAtMs;
    job.payload = Buffer.allocUnsafe(bytes + (bytes2 || 0) + (job.gray ? GRAY_BYTES : 0));
  }

  child.stdout.on("data", (chunk) => {
    while (!terminal && chunk.length) {
      const job = pending;
      if (!job?.payload) {
        const newline = chunk.indexOf(10);
        const fragment = newline < 0 ? chunk : chunk.subarray(0, newline);
        if (header.length + fragment.length > 96) return broken();
        header += fragment.toString("latin1");
        if (newline < 0) return;
        parseHeader(header);
        header = "";
        chunk = chunk.subarray(newline + 1);
        continue;
      }
      const length = Math.min(chunk.length, job.payload.length - job.offset);
      job.offset += chunk.copy(job.payload, job.offset, 0, length);
      chunk = chunk.subarray(length);
      if (job.offset !== job.payload.length) return;
      const elapsedMs = performance.now() - job.start;
      let offset = 0;
      const results = [];
      for (const { width, height, bytes } of job.parts) {
        const jpeg = job.payload.subarray(offset, offset + bytes);
        if (jpeg.readUInt16BE() !== 0xffd8 || jpeg.readUInt16BE(bytes - 2) !== 0xffd9) return broken();
        results.push({ width, height, windowIdentity, capturedAtMs: job.capturedAtMs,
          jpegBase64: jpeg.toString("base64"), elapsedMs });
        offset += bytes;
      }
      if (job.gray) results[0].gray = new Uint8Array(job.payload.subarray(offset));
      finish(results.length === 1 ? results[0] : { ...results[0], secondary: results[1] });
    }
  });

  async function capture({ maxSide = 1024, jpegQuality = 75, signal, secondarySide, sample = false, gray = false } = {}) {
    if (!Number.isInteger(maxSide) || maxSide < 1 || maxSide > 8192 ||
        (secondarySide != null && (!Number.isInteger(secondarySide) || secondarySide < 1 || secondarySide > 8192)) ||
        !Number.isInteger(jpegQuality) || jpegQuality < 0 || jpegQuality > 100) {
      throw new RangeError("Invalid WGC output settings");
    }
    if (terminal) return terminal;
    if (signal?.aborted) return failure("aborted", "WGC request cancelled");
    if (pending) return failure("failed", "WGC request already pending");
    return new Promise((resolve) => {
      pending = {
        resolve, signal, sample, gray: sample || gray, side: maxSide, secondarySide, start: performance.now(), offset: 0,
        timer: setTimeout(() => retire(failure("timeout", "WGC capture timed out")), timeoutMs)
      };
      signal?.addEventListener("abort", stop, { once: true });
      const prefix = sample ? "S " : gray ? "G " : "";
      child.stdin.write(`${prefix}${maxSide} ${jpegQuality}${secondarySide ? ` ${secondarySide}` : ""}\n`);
    });
  }

  return { capture, stop, closed, pid: child.pid };
}
