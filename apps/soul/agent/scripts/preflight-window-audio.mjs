import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createWindowCaptureSession } from "../src/eyes/window-capture-session.mjs";
import { captureWindow } from "../src/eyes/window-capture.mjs";
import { resolveWindowTarget } from "../src/eyes/window-target.mjs";
import { startProcessLoopback } from "../src/window-audio/process-loopback.mjs";
import { createWindowAudioCapture } from "../src/window-audio/window-audio-capture.mjs";

assert.equal(process.platform, "win32");
const tone = fileURLToPath(new URL("./window-audio-fixtures/tone-window.ps1", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "chappy-window-test-"));
const suffix = process.pid;
const children = new Set();
const descendants = new Set();
const targetTitle = `Chappy window-audio target ${suffix}`;
const otherTitle = `Chappy window-audio other ${suffix}`;

async function openTone(hz, title, name, { childFlag, duplicateFlag } = {}) {
  const flag = join(dir, name);
  const args = ["-NoProfile", "-NonInteractive", "-Sta", "-ExecutionPolicy", "Bypass",
    "-File", tone, String(hz), title, flag];
  if (childFlag) args.push("-ChildFlag", childFlag);
  if (duplicateFlag) args.push("-DuplicateFlag", duplicateFlag);
  const child = spawn("powershell.exe", args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  children.add(child);
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  const lines = createInterface({ input: child.stdout });
  const timeout = AbortSignal.timeout(10000);
  const line = await new Promise((resolve, reject) => {
    timeout.addEventListener("abort", () => reject(timeout.reason), { once: true });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Tone window exited ${code}`)));
    lines.on("line", (line) => {
      if (line.startsWith("CHILD ")) descendants.add(Number(line.slice(6)));
      if (line.startsWith("WINDOW ")) resolve(line);
    });
  });
  const [, pid, hwnd, processStartedAt] = line.split(" ");
  return { child, flag, key: `${pid}:${hwnd}:${processStartedAt}` };
}

function amplitude(samples, hz) {
  let real = 0;
  let imaginary = 0;
  for (let i = 0; i < samples.length / 4; i += 1) {
    const angle = 2 * Math.PI * hz * i / 44100;
    const level = samples.readInt16LE(i * 4);
    real += level * Math.cos(angle);
    imaginary += level * Math.sin(angle);
  }
  return Math.hypot(real, imaginary) * 8 / samples.length;
}

const states = [];
let packets = [];
let helperClosed;
let capturingAt;
const audio = createWindowAudioCapture({
  onState(state) {
    states.push(state);
    if (state.status === "capturing") capturingAt = performance.now();
  },
  onPcm: (packet) => packets.push(packet),
  retryIntervalMs: 250,
  startLoopback: (target, callbacks) => startProcessLoopback(target, callbacks, {
    spawnImpl(...args) {
      const helper = spawn(...args);
      helperClosed = new Promise((resolve) => helper.once("close", () => resolve(performance.now())));
      return helper;
    },
  }),
});
const camera = createWindowCaptureSession();

async function waitState(predicate) {
  for (let i = 0; i < 200; i += 1) {
    const state = audio.getState();
    if (predicate(state)) return state;
    await delay(60);
  }
  assert.fail(JSON.stringify(audio.getState()));
}

async function measure(label, strong, weak) {
  await delay(650);
  packets = [];
  await delay(900);
  const samples = Buffer.concat(packets.map(({ pcm }) => pcm));
  assert.ok(samples.length > 100_000, `${label} PCM bytes: ${samples.length}`);
  const levels = Object.fromEntries([523, 719, 997].map((hz) => [hz, amplitude(samples, hz)]));
  for (const hz of strong) assert.ok(levels[hz] > 100, JSON.stringify(levels));
  for (const hz of weak) assert.ok(levels[hz] < 12, JSON.stringify(levels));
  const tailMs = Date.now() - packets.at(-1).endedAtMs;
  assert.ok(tailMs > -50 && tailMs < 250, `Last PCM timestamp delta: ${tailMs} ms`);
  console.log(label, { bytes: samples.length, levels, tailMs });
}

try {
  const childFlag = join(dir, "child");
  const duplicateFlag = join(dir, "same-process-duplicate");
  const [target, other, duplicate] = await Promise.all([
    openTone(523, targetTitle, "target", { childFlag, duplicateFlag }),
    openTone(997, otherTitle, "other"),
    openTone(719, targetTitle, "duplicate"),
  ]);
  assert.equal((await resolveWindowTarget(`Missing ${suffix}`)).error.kind, "notFound");
  assert.equal((await resolveWindowTarget(targetTitle)).error.kind, "ambiguous");
  audio.setTarget(targetTitle);
  await waitState((state) => state.error?.kind === "ambiguous");
  assert.equal(packets.length, 0);
  const duplicateExited = once(duplicate.child, "exit");
  duplicate.child.kill();
  await duplicateExited;
  assert.equal((await resolveWindowTarget(targetTitle)).error.kind, "ambiguous");
  writeFileSync(duplicateFlag, "minimize");
  await delay(200);
  assert.equal((await resolveWindowTarget(targetTitle)).error.kind, "ambiguous");
  assert.equal(audio.getState().error.kind, "ambiguous");
  assert.equal(packets.length, 0);
  console.log("same PID remains ambiguous with both windows visible and with one minimized");
  writeFileSync(duplicateFlag, "close");

  const first = await waitState((state) => state.status === "capturing");
  assert.equal(first.target.key, target.key);
  const captureOpts = { target: first.target };
  assert.equal((await captureWindow(targetTitle, captureOpts)).windowIdentity, target.key);
  camera.setSource("preflight", targetTitle, true);
  camera.setAudioTarget(first.target);
  assert.equal((await camera.capture(targetTitle, captureOpts)).windowIdentity, target.key);
  writeFileSync(target.flag, "play");
  await measure("target only", [523], [719, 997]);
  writeFileSync(target.flag, "off");
  writeFileSync(other.flag, "play");
  await measure("other only", [], [523, 719, 997]);
  writeFileSync(target.flag, "play");
  await measure("target and other simultaneous", [523], [719, 997]);
  writeFileSync(childFlag, "play");
  await measure("target, child and other simultaneous", [523, 719], [997]);
  writeFileSync(target.flag, "minimize");
  await measure("target minimized", [523, 719], [997]);
  assert.equal((await captureWindow(targetTitle, captureOpts)).error.kind, "minimized");
  assert.equal((await camera.capture(targetTitle, captureOpts)).error.kind, "minimized");

  writeFileSync(target.flag, "close");
  await waitState((state) => state.status === "ended" || state.error?.kind === "notFound");
  assert.equal(target.child.exitCode, null);
  assert.equal(audio.getState().target, null);
  assert.ok(audio.getState().generation > first.generation);
  assert.equal((await captureWindow(targetTitle, captureOpts)).error.kind, "notFound");

  const replacement = await openTone(523, targetTitle, "replacement");
  const recovered = await waitState((state) => state.status === "capturing");
  assert.equal(recovered.target.key, replacement.key);
  assert.ok(recovered.generation > first.generation);
  camera.setAudioTarget(recovered.target);
  assert.equal((await camera.capture(targetTitle, captureOpts)).error.kind, "aborted");
  assert.equal((await camera.capture(targetTitle, { ...captureOpts, target: recovered.target })).windowIdentity, replacement.key);

  const switchAt = performance.now();
  audio.setTarget(otherTitle);
  assert.ok(audio.getState().generation > recovered.generation);
  const switched = await waitState((state) => state.status === "capturing");
  assert.equal(switched.target.key, other.key);
  console.log("switch to capturing ms", capturingAt - switchAt);
  await measure("switched to other", [997], [523, 719]);
  assert.ok(packets.every(({ generation }) => generation === switched.generation));
  const stopAt = performance.now();
  audio.stop();
  const stopped = audio.getState();
  assert.equal(stopped.status, "idle");
  assert.ok(stopped.generation > switched.generation);
  const count = packets.length;
  await delay(250);
  assert.equal(packets.length, count);
  const closedAt = await helperClosed;
  console.log("stop to helper close ms", closedAt - stopAt);
  console.log(states.map(({ status, generation, error }) => [status, generation, error?.kind]));
} finally {
  audio.stop();
  await camera.stop();
  for (const pid of descendants) {
    try { process.kill(pid); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  for (const child of children) child.kill();
  await Promise.all([...children].map((child) => child.exitCode === null && child.signalCode === null
    ? once(child, "exit") : undefined));
  rmSync(dir, { recursive: true, force: true });
}
