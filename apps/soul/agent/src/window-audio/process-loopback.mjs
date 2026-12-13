import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("./process-loopback.ps1", import.meta.url));
export const WINDOW_AUDIO_SAMPLE_RATE = 44100;
export const WINDOW_AUDIO_CHANNELS = 2;

export function startProcessLoopback(target, { onReady, onPcm, onEnd }, {
  spawnImpl = spawn,
  startupTimeoutMs = 10000,
  platform = process.platform,
} = {}) {
  if (platform !== "win32") throw new Error("Process loopback requires Windows build 20348 or newer");
  // Windows libuv's hrtime and WASAPI's timestamp both use QueryPerformanceCounter.
  // Translate to the Node performance timeline, with its fixed epoch for ears.
  const qpcMs = Number(process.hrtime.bigint()) / 1e6;
  const timeOffsetMs = performance.timeOrigin + performance.now() - qpcMs;
  const child = spawnImpl("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-NoLogo", "-Mta", "-ExecutionPolicy", "Bypass",
    "-File", helper, String(target.pid), target.hwnd, target.processStartedAt,
  ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const lines = createInterface({ input: child.stdout });
  let stopped = false;
  let ready = false;
  let stderr = "";
  const timeout = setTimeout(() => finish("timeout", "Process loopback startup timed out"), startupTimeoutMs);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timeout);
    lines.close();
    child.kill();
  }

  function finish(kind, message) {
    if (stopped) return;
    stop();
    onEnd({ kind, message });
  }

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (data) => { stderr = (stderr + data).slice(-1000); });
  child.once("error", (error) => finish("failed", error.message));
  child.once("close", (code) => finish("failed", stderr.trim() || `Process loopback exited (${code})`));
  lines.on("error", (error) => finish("failed", error.message));
  lines.on("line", (line) => {
    if (stopped) return;
    if (line === "ENDED") {
      finish("ended", "The selected window closed");
      return;
    }
    if (line === "READY" && !ready) {
      ready = true;
      clearTimeout(timeout);
      onReady();
      return;
    }
    const match = /^PCM (\d+(?:\.\d+)?) ([A-Za-z0-9+/]+={0,2})$/.exec(line);
    if (!ready || !match) {
      finish("failed", "Malformed process loopback output");
      return;
    }
    const pcm = Buffer.from(match[2], "base64");
    const startedAtMs = Number(match[1]) + timeOffsetMs;
    if (pcm.length === 0 || pcm.length % (WINDOW_AUDIO_CHANNELS * 2) || !Number.isFinite(startedAtMs)) {
      finish("failed", "Malformed process loopback PCM");
      return;
    }
    onPcm({
      pcm, sampleRate: WINDOW_AUDIO_SAMPLE_RATE, channels: WINDOW_AUDIO_CHANNELS,
      startedAtMs,
      endedAtMs: startedAtMs + pcm.length / (WINDOW_AUDIO_CHANNELS * 2 * WINDOW_AUDIO_SAMPLE_RATE) * 1000,
    });
  });
  return stop;
}
