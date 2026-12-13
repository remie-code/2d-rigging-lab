import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { setImmediate as turn, setTimeout as delay } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { buildCaptureScriptText, captureWindow, parseCaptureStdout } from "../eyes/window-capture.mjs";
import { buildResidentCaptureRequestLine, buildResidentCaptureScriptText } from "../eyes/resident-capture.mjs";
import { parseWindowTargetStdout } from "../eyes/window-target.mjs";
import { createWindowAudioCapture } from "./window-audio-capture.mjs";
import { startProcessLoopback } from "./process-loopback.mjs";

const target = (title, pid = 12) => ({
  title, pid, hwnd: "456", processStartedAt: "134415618999250830",
  key: `${pid}:456:134415618999250830`,
});

test("target resolution preserves FILETIME precision and declares ambiguous titles", () => {
  const expected = target("Window");
  assert.deepEqual(parseWindowTargetStdout(`TARGET_OK\n${expected.key}\n`, "Window"), { target: expected });
  assert.equal(parseWindowTargetStdout("TARGET_AMBIGUOUS", "Window").error.kind, "ambiguous");
  assert.equal(parseWindowTargetStdout("TARGET_MISSING", "Window").error.kind, "notFound");
  assert.equal(parseWindowTargetStdout("TARGET_OK\n12:0:12", "Window").error.kind, "failed");
  assert.equal(buildResidentCaptureRequestLine(1, "Window", expected),
    "CAPTURE 1 V2luZG93 12 456 134415618999250830\n");
  assert.equal(parseCaptureStdout(`CAPTURE_OK\n2\n2\n${"A".repeat(100)}\n${expected.key}\n`).windowIdentity, expected.key);
  assert.throws(() => buildResidentCaptureRequestLine(1, "Window", { ...expected, hwnd: "42; exit" }), TypeError);
});

test("new selection aborts unresolved and ignores stale start, packet and exit callbacks", async () => {
  const resolves = new Map();
  const sessions = new Map();
  const packets = [];
  const states = [];
  const audio = createWindowAudioCapture({
    onState: (state) => states.push(state),
    onPcm: (packet) => packets.push(packet),
    resolveTarget: (title, { signal }) => new Promise((resolve) => resolves.set(title, { resolve, signal })),
    startLoopback: (window, callbacks) => {
      const session = { ...callbacks, stopped: false };
      sessions.set(window.title, session);
      return () => { session.stopped = true; };
    },
  });
  audio.setTarget("obsolete");
  audio.setTarget("first");
  assert.ok(resolves.get("obsolete").signal.aborted);
  resolves.get("obsolete").resolve({ target: target("obsolete") });
  resolves.get("first").resolve({ target: target("first") });
  await turn();
  assert.deepEqual([...sessions.keys()], ["first"]);
  const first = sessions.get("first");
  first.onReady();
  first.onPcm({ endedAtMs: 1 });
  const firstGeneration = audio.getState().generation;
  audio.setTarget("second");
  assert.ok(first.stopped);
  assert.ok(audio.getState().generation > firstGeneration);
  first.onEnd({ kind: "ended" });
  first.onPcm({ endedAtMs: 2 });
  resolves.get("second").resolve({ target: target("second", 34) });
  await turn();
  const second = sessions.get("second");
  second.onPcm({ endedAtMs: 3 });
  second.onReady();
  second.onPcm({ endedAtMs: 4 });
  audio.stop();
  assert.ok(second.stopped);
  second.onPcm({ endedAtMs: 5 });
  first.onReady();
  assert.deepEqual(packets.map(({ endedAtMs }) => endedAtMs), [1, 4]);
  assert.equal(states.at(-1).status, "idle");
});

test("window disappearance invalidates immediately and restart receives a fresh generation", async () => {
  let callbacks;
  let pid = 1;
  let active = true;
  let resolveCapture;
  let captured = new Promise((resolve) => { resolveCapture = resolve; });
  const audio = createWindowAudioCapture({
    resolveTarget: async () => active
      ? { target: target("Window", pid) }
      : { error: { kind: "notFound", message: "Window is absent" } },
    startLoopback: (_target, capturedCallbacks) => {
      callbacks = capturedCallbacks;
      callbacks.onReady();
      resolveCapture();
      return () => {};
    },
    retryIntervalMs: 5,
  });
  try {
    audio.setTarget("Window");
    await captured;
    const first = audio.getState();
    active = false;
    callbacks.onEnd({ kind: "ended", message: "Window closed" });
    assert.equal(audio.getState().status, "ended");
    assert.equal(audio.getState().target, null);
    assert.ok(audio.getState().generation > first.generation);
    await delay(20);
    assert.equal(audio.getState().error.kind, "notFound");
    captured = new Promise((resolve) => { resolveCapture = resolve; });
    pid = 2;
    active = true;
    await Promise.race([captured, delay(100)]);
    const second = audio.getState();
    assert.ok(second.generation > first.generation);
    assert.notEqual(second.target.key, first.target.key);
  } finally {
    audio.stop();
  }
});

test("loopback startup failure preserves the window; its replacement can start capture", async () => {
  const wanted = target("Window");
  const replacement = target("Window", 32);
  let current = wanted;
  let attempts = 0;
  const lifecycle = new EventEmitter();
  const audio = createWindowAudioCapture({
    resolveTarget: async () => {
      lifecycle.emit("resolved");
      return { target: current };
    },
    startLoopback: (_target, callbacks) => {
      attempts += 1;
      if (attempts === 1) throw new Error("loopback unavailable");
      callbacks.onReady();
      return () => {};
    },
    onState: ({ status }) => lifecycle.emit(status),
    retryIntervalMs: 5,
  });
  try {
    const failed = once(lifecycle, "failed");
    audio.setTarget("Window");
    const generation = audio.getState().generation;
    await failed;
    assert.equal(audio.getState().status, "failed");
    assert.equal(audio.getState().target, wanted);
    assert.ok(audio.getState().generation > generation);
    await Promise.race([once(lifecycle, "resolved"), delay(100)]);
    await turn();
    assert.equal(attempts, 1);
    current = replacement;
    await Promise.race([once(lifecycle, "capturing"), delay(100)]);
    assert.equal(audio.getState().target, replacement);
    assert.equal(attempts, 2);
  } finally {
    audio.stop();
  }
});

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => { child.killed = true; };
  return child;
}

test("QPC packet timing preserves delayed and missing intervals and silence", async () => {
  const child = fakeChild();
  const packets = [];
  let stop;
  try {
    stop = startProcessLoopback(target("Window"), {
      onReady() {},
      onPcm: (packet) => packets.push(packet),
      onEnd: (error) => assert.fail(error.message),
    }, { platform: "win32", spawnImpl: () => child });
    const capturedQpcMs = Number(process.hrtime.bigint()) / 1e6 - 800;
    const silence = Buffer.alloc(441 * 4);
    const bytes = silence.toString("base64");
    child.stdout.write(`READY\nPCM ${capturedQpcMs} ${bytes}\nPCM ${capturedQpcMs + 30} ${bytes}\n`);
    assert.equal(packets[0].pcm.compare(silence), 0);
    assert.equal(packets[0].sampleRate, 44100);
    assert.equal(packets[0].channels, 2);
    const expected = performance.timeOrigin + performance.now() - 800;
    assert.ok(Math.abs(packets[0].startedAtMs - expected) < 100);
    assert.equal(packets[0].endedAtMs - packets[0].startedAtMs, 10);
    assert.equal(packets[1].startedAtMs - packets[0].endedAtMs, 20);
  } finally {
    stop?.();
  }
});

test("startup timeout kills the process and late READY cannot revive it", async () => {
  const child = fakeChild();
  const events = new EventEmitter();
  startProcessLoopback(target("Window"), {
    onReady: () => assert.fail("late READY"),
    onPcm: () => assert.fail("late PCM"),
    onEnd: (error) => events.emit("end", error),
  }, { platform: "win32", spawnImpl: () => child, startupTimeoutMs: 5 });
  const [error] = await once(events, "end");
  assert.equal(error.kind, "timeout");
  assert.ok(child.killed);
  child.stdout.write("READY\n");
});

test("pinned capture rejects an unsafe identity before PowerShell is invoked", async () => {
  const sameTitle = "Window";
  await assert.rejects(captureWindow(sameTitle, {
    target: { ...target(sameTitle), processStartedAt: "0; exit" },
    spawnImpl: () => assert.fail("invalid target should not be passed to PowerShell"),
  }), TypeError);
});

test("fixed-window capture checks identity before drawing and again before publishing pixels", () => {
  const wanted = target("Window");
  const identityArgs = "12 456 134415618999250830";
  const scripts = [
    [buildCaptureScriptText("Window", { target: wanted }), identityArgs],
    [buildResidentCaptureScriptText(), "$ownerId $windowHandle $startedAt"],
  ];
  for (const [script, args] of scripts) {
    const draw = script.indexOf("$printed = [EyesNative]::PrintWindow");
    const verifyBefore = script.indexOf(`$proc = Confirm-EyesWindow ${args}`);
    const verifyAfter = script.indexOf(`-not (Confirm-EyesWindow ${args})`);
    const success = script.indexOf("'CAPTURE_OK'", draw);
    assert.ok(verifyBefore > 0 && verifyBefore < draw);
    assert.ok(verifyAfter > draw && verifyAfter < success);
    assert.match(script.slice(verifyAfter, success), /selected window closed during capture/);
  }
});
