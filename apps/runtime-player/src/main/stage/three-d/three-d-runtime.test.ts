import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HandTransport } from "./hand-transport";
import {
  startThreeDRuntime, ThreeDRuntimeError, type ThreeDConfigure, type ThreeDInputSample,
  type ThreeDRuntime, type ThreeDRuntimeOptions
} from "./three-d-runtime";

const fixture = fileURLToPath(new URL("./runtime.fixture.mjs", import.meta.url));
let root: string;
let trace: string;
let configure: ThreeDConfigure;
let active: ThreeDRuntime | undefined;
const onFailure = vi.fn();

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "stage-ipc-"));
  trace = path.join(root, "events.jsonl");
  onFailure.mockClear();
  configure = {
    manifestPath: path.join(root, "合成モデル", "model.stage3d.json"),
    modelId: "sample-3d", sha256: "a".repeat(64),
    frame: { logicalWidth: 1080, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1920 },
    view: { coordinateSpace: "stage-frame-center-v2", zoomScale: 1.5, pan: { x: 50, y: -20 } },
    revision: 4, senderName: "RiggingLab-Stage-test-" + randomUUID(), previewVisible: true
  };
});

afterEach(async () => {
  await active?.stop().catch(() => {});
  active = undefined;
  await rm(root, { recursive: true, force: true });
});

async function launch(mode: string, options: Partial<ThreeDRuntimeOptions> = {}) {
  active = await startThreeDRuntime({
    executable: process.execPath, args: [fixture, mode, trace], configure, onFailure, ...options,
    timeouts: { startupMs: 3000, pingMs: 30000, stopMs: 1500, controlMs: 1500, ...options.timeouts }
  });
  return active;
}

async function events() {
  return (await readFile(trace, "utf8")).trimEnd().split("\n").map(line => JSON.parse(line));
}

async function expectExited() {
  const [{ pid }] = await events();
  expect(pid).toBeGreaterThan(0);
  expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
}

it("admits the legitimate child after incorrect sessions, tokens and pre-auth requests", async () => {
  const runtime = await launch("intruders");
  expect(await events()).toMatchObject([expect.anything(), { rejected: 3 }, { type: "configure", ...configure }]);
  await runtime.setOutput(true);
  const stop = runtime.stop();
  expect(runtime.stop()).toBe(stop);
  await stop;
  expect((await events()).slice(3)).toMatchObject([
    { type: "output", enabled: true }, { type: "output", enabled: false }, { type: "stop" }
  ]);
  await expectExited();
  expect(onFailure).not.toHaveBeenCalled();
});

it("closes its listener once authenticated", async () => {
  await launch("authenticated");
  const [{ port }] = await events();
  const client = connect(port, "127.0.0.1");
  try {
    await expect(once(client, "connect")).rejects.toMatchObject({ code: "ECONNREFUSED" });
  } finally {
    client.destroy();
  }
}, 10000);

it("reports only its own live child PID and retires it after shutdown", async () => {
  const runtime = await launch("authenticated");
  const [{ pid }] = await events();
  expect(runtime.pid).toBe(pid);
  expect(runtime.pid).not.toBe(process.pid);
  await runtime.stop();
  await expectExited();
  expect(() => runtime.pid).toThrow();
});

it("serializes frame changes, waits for fresh authorization and filters stale view notifications", async () => {
  const onViewChanged = vi.fn();
  const onStaleView = vi.fn();
  const onPreviewState = vi.fn();
  const runtime = await launch("notices", { onViewChanged, onStaleView, onPreviewState });
  const frame = { ...configure.frame, pixelWidth: 540, pixelHeight: 960 };
  await runtime.setOutput(true);
  await expect(runtime.setFrame(frame)).rejects.toThrow();
  await Promise.all([runtime.setOutput(false), runtime.setFrame(frame), runtime.setOutput(true)]);
  await runtime.setView(configure.view, 5);
  await expect(runtime.setView(configure.view, 4)).rejects.toThrow();
  await runtime.ping();
  expect(onViewChanged).toHaveBeenCalledExactlyOnceWith(configure.view, 5);
  expect(onStaleView).toHaveBeenCalledOnce();
  expect(onPreviewState).toHaveBeenCalledExactlyOnceWith(false);
  await runtime.setPreview(true);
  await runtime.stop();
  expect((await events()).slice(2)).toMatchObject([
    { type: "output", enabled: true }, { type: "output", enabled: false },
    { type: "frame", frame }, { type: "output", enabled: true },
    { type: "view", revision: 5 }, { type: "ping" }, { type: "preview", visible: true },
    { type: "output", enabled: false }, { type: "stop" }
  ]);
});

it.each(["renamed", "resized"])("releases a %s sender and keeps preview usable", async (mode) => {
  const runtime = await launch(mode);
  await expect(runtime.setOutput(true)).rejects.toThrow();
  expect((await events()).slice(2)).toMatchObject([
    { type: "output", enabled: true }, { type: "output", enabled: false }
  ]);
  await runtime.setPreview(true);
  await runtime.stop();
  expect(onFailure).not.toHaveBeenCalled();
});

it("rejects an unavailable packaged executable", async () => {
  await expect(launch("missing", { executable: path.join(root, "missing.exe") })).rejects.toThrow();
});

it.each(["model", "hash", "size", "sending", "legacy"])("rejects startup on %s and reaps the child", async mode => {
  await expect(launch(mode)).rejects.toThrow();
  await expectExited();
});

async function expectSafeError(operation: Promise<unknown>, code: string) {
  const error = await operation.catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(ThreeDRuntimeError);
  expect(error).toMatchObject({ code, message: expect.stringContaining("[" + code + "]") });
  expect(String(error)).not.toContain("private child");
  return error;
}

it.each([
  ["load-failed", "MODEL_LOAD"], ["missing", "MODEL_MISSING"], ["unknown-code", "RUNTIME_FAILED"]
])("returns a safe startup diagnostic on %s with or without replyTo", async (mode, code) => {
  await expectSafeError(launch(mode), code);
  await expectExited();
});

it("reports a sender conflict after releasing the sender and leaves local preview available", async () => {
  const runtime = await launch("conflict");
  await expectSafeError(runtime.setOutput(true), "OUTPUT_CONFLICT");
  expect((await events()).slice(2)).toMatchObject([
    { type: "output", enabled: true }, { type: "output", enabled: false }
  ]);
  await runtime.setPreview(true);
  await runtime.stop();
  await expectExited();
  expect(onFailure).not.toHaveBeenCalled();
});

it("propagates an unsolicited output error to the pending request, failure callback and shutdown", async () => {
  const runtime = await launch("output-failed");
  const failure = await expectSafeError(runtime.setOutput(true), "OUTPUT_FAILED");
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(failure);
  await expectSafeError(runtime.stop(), "OUTPUT_FAILED");
  await expectExited();
});

it.each(["fatal-release", "fatal-hang"])("waits for EOF cleanup and reaps the child on %s", async mode => {
  const runtime = await launch(mode, { timeouts: { stopMs: 800 } });
  await runtime.setOutput(true);
  const failure = await expectSafeError(runtime.ping(), "RENDER_FAILED");
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(failure);
  const stopping = runtime.stop();
  expect(runtime.stop()).toBe(stopping);
  await expect(stopping).rejects.toBe(failure);
  expect(runtime.exitConfirmed).toBe(true);
  await expectExited();
  const trace = (await events()).slice(3);
  expect(trace).toMatchObject([
    { type: "ping" }, { type: "eof", enabled: true },
    ...(mode === "fatal-release" ? [{ type: "released", enabled: false }, { type: "exit", code: 0 }] : [])
  ]);
});

it("rejects an unconfirmed GPU release without requesting or acknowledging a clean stop", async () => {
  const runtime = await launch("unconfirmed-release");
  await runtime.setOutput(true);
  const stopping = runtime.stop();
  await expectSafeError(stopping, "OUTPUT_FAILED");
  expect(runtime.stop()).toBe(stopping);
  expect(runtime.exitConfirmed).toBe(true);
  await expectExited();
  const messages = await events();
  expect(messages).toContainEqual(expect.objectContaining({ type: "output", enabled: false }));
  expect(messages.some(message => message.type === "stop")).toBe(false);
});

it("permits delayed EOF cleanup when the child fails during output shutdown", async () => {
  const runtime = await launch("fatal-during-stop");
  await runtime.setOutput(true);
  const stopping = runtime.stop();
  expect(runtime.stop()).toBe(stopping);
  await expectSafeError(stopping, "OUTPUT_FAILED");
  expect(runtime.exitConfirmed).toBe(true);
  await expectExited();
  expect((await events()).slice(3)).toMatchObject([
    { type: "output", enabled: false }, { type: "eof", enabled: true },
    { type: "released", enabled: false }, { type: "exit", code: 0 }
  ]);
});

it("reports a rejected input and releases the failed session", async () => {
  const runtime = await launch("input-failed");
  runtime.sendInput(sample(1));
  await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1), { timeout: 2000 });
  const failure = await expectSafeError(runtime.stop(), "INPUT_INVALID");
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(failure);
  await expectExited();
});

it("expires an unanswered startup and terminates its child", async () => {
  await expect(launch("startup-timeout", { timeouts: { startupMs: 1200 } })).rejects.toThrow(/timeout/i);
  await expectExited();
});

it("cancels a pending load after authentication", async () => {
  const controller = new AbortController();
  const started = expect(launch("startup-timeout", { signal: controller.signal })).rejects.toThrow(/abort/i);
  await vi.waitFor(async () => expect((await events())[1]?.type).toBe("configure"), { timeout: 2000 });
  controller.abort();
  await started;
  await expectExited();
});

it("drops pending input and stale notifications during cancellation of a running session", async () => {
  const controller = new AbortController();
  const onPreviewState = vi.fn();
  const onViewChanged = vi.fn();
  const runtime = await launch("abort", { signal: controller.signal, onPreviewState, onViewChanged });
  runtime.sendInput(sample(1));
  runtime.sendInput(sample(2));
  controller.abort();
  await runtime.stop();
  expect(await inputs()).toMatchObject([sample(1)]);
  expect(onPreviewState).not.toHaveBeenCalled();
  expect(onViewChanged).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
  await expectExited();
});

it.each(["obsolete", "version", "replay", "skipped", "mismatched", "transition", "oversize", "crash", "bad-ack"])(
  "fails pending requests and closes exactly once on %s", async (mode) => {
    const runtime = await launch(mode);
    await runtime.setOutput(true);
    if (mode === "bad-ack") runtime.sendInput(sample(1));
    await expect(runtime.ping()).rejects.toThrow();
    await expect(runtime.stop()).rejects.toThrow();
    await expectExited();
    expect(onFailure).toHaveBeenCalledTimes(1);
  }
);

it("detects an unanswered automatic heartbeat while idle", async () => {
  const runtime = await launch("silent", { timeouts: { pingMs: 50, controlMs: 200 } });
  await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1), { timeout: 2000 });
  await expect(runtime.stop()).rejects.toThrow(/timeout/i);
  await expectExited();
});

it.each(["ignore-stop", "ignore-exit"])("bounds shutdown and waits for forced termination on %s", async mode => {
  const runtime = await launch(mode, { timeouts: { stopMs: 500 } });
  const stop = runtime.stop();
  expect(runtime.stop()).toBe(stop);
  await expect(stop).rejects.toThrow(/timeout/i);
  expect((await events()).at(-1).type).toBe("stop");
  await expectExited();
});

function sample(sampleSeq: number): ThreeDInputSample {
  const pose = {
    headDeg: { x: sampleSeq, y: -1, z: 2 }, positionM: { x: 0, y: 0.01, z: 0.5 },
    leftEyeDeg: { x: 1, y: 2, z: 3 }, rightEyeDeg: { x: 4, y: 5, z: 6 }
  };
  return {
    sampleSeq, observedMs: sampleSeq, tracked: true, ...pose, weights: [{ name: "jawOpen", value: 0.7 }],
    calibration: { revision: sampleSeq, valid: true, ...pose }
  };
}

async function inputs() {
  return (await events()).filter(event => event.type === "input");
}

const handFixture = JSON.parse(await readFile(new URL(
  "../../../../../../discussion/runtime-player/architecture/hand-observation-v1.json", import.meta.url
), "utf8"));

function observation(generation: number, seq: number) {
  return Buffer.from(JSON.stringify({ ...handFixture, generation, seq }));
}

async function handEvents() {
  return (await events()).filter(event => event.type === "handInput" || event.type === "handStop");
}

it("does not report successful delivery when the socket closes during hand submission", () => {
  const hand = new HandTransport({ send: () => { throw new Error("closed"); } }, 1000);
  const timeout = vi.fn();
  hand.begin(1, false, timeout);
  expect(hand.submit(observation(1, 1), 0)).toBe(false);
  expect(hand.submit(observation(1, 2), 0)).toBe(false);
  expect(timeout).toHaveBeenCalledOnce();
});

it("keeps face-only renderers usable without hand support", async () => {
  const runtime = await launch("input");
  expect(runtime.hand).toBeUndefined();
  runtime.sendInput(sample(2));
  await runtime.ping();
  expect(await inputs()).toMatchObject([sample(2)]);
});

it("sends hands before face calibration and while the face ACK is pending", async () => {
  const runtime = await launch("hand-normal");
  const hand = runtime.hand!;
  const timeout = vi.fn();
  expect(hand.begin(1, true, timeout)).toBe(true);
  expect(hand.submit(observation(1, 1), 5000)).toBe(true);
  runtime.sendInput(sample(1));
  runtime.sendInput(sample(2));
  hand.submit(observation(1, 2), 0);
  hand.submit(observation(1, 3), 0);
  await runtime.setPreview(false);
  await runtime.setPreview(true);
  expect(await inputs()).toMatchObject([sample(1)]);
  const hands = await handEvents();
  expect(hands).toMatchObject([
    { type: "handInput", generation: 1, seq: 1, motionMirror: true },
    { type: "handInput", generation: 1, seq: 3, motionMirror: true }
  ]);
  expect(hands[0].ageUs).toBeGreaterThanOrEqual(handFixture.ageUs + 5000);
  await runtime.ping();
  await runtime.stop();
  expect(hand.begin(2, false, timeout)).toBe(false);
  expect((await handEvents()).at(-1)).toMatchObject({ type: "handStop", generation: 1 });
  expect(timeout).not.toHaveBeenCalled();
});

it("invalidates hands without waiting for an ACK and ignores a late reply from the old generation", async () => {
  const runtime = await launch("hand-delay");
  const hand = runtime.hand!;
  const timeout = vi.fn();
  hand.begin(1, true, timeout);
  hand.submit(observation(1, 1), 0);
  hand.submit(observation(1, 2), 0);
  expect(hand.stop(1)).toBe(true);
  expect(hand.begin(2, false, timeout)).toBe(true);
  expect(hand.stop(1)).toBe(false);
  hand.submit(observation(2, 2), 0);
  await runtime.ping();
  hand.submit(observation(2, 3), 0);
  await runtime.ping();
  expect(await handEvents()).toMatchObject([
    { type: "handInput", generation: 1, seq: 1 }, { type: "handStop", generation: 1 },
    { type: "handInput", generation: 2, seq: 2, motionMirror: false },
    { type: "handInput", generation: 2, seq: 3, motionMirror: false }
  ]);
  expect(timeout).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
});

it.each(["hand-silent", "hand-wrong"])("isolates %s ACK failure while output and face progress", async mode => {
  const runtime = await launch(mode, { timeouts: { inputMs: 250 } });
  const hand = runtime.hand!;
  const timeout = vi.fn();
  hand.begin(1, false, timeout);
  hand.submit(observation(1, 1), 0);
  hand.submit(observation(1, 2), 0);
  await runtime.setOutput(true);
  runtime.sendInput(sample(2));
  await runtime.ping();
  await vi.waitFor(() => expect(timeout).toHaveBeenCalledOnce(), { timeout: 2000 });
  expect(hand.submit(observation(1, 3), 0)).toBe(false);
  runtime.sendInput(sample(3));
  await runtime.ping();
  expect(await inputs()).toMatchObject([sample(2), sample(3)]);
  expect(await handEvents()).toMatchObject([
    { type: "handInput", generation: 1, seq: 1 }, { type: "handStop", generation: 1 }
  ]);
  expect(onFailure).not.toHaveBeenCalled();
});

it("keeps only the newest input and calibration while controls proceed before the first ACK", async () => {
  let now = 10;
  const runtime = await launch("input", { nowMs: () => now });
  for (let index = 1; index <= 100; index++) runtime.sendInput(sample(index));
  runtime.sendInput(sample(99));
  await runtime.setPreview(false);
  expect(await inputs()).toMatchObject([{ ...sample(1), ageMs: 9 }]);
  now = 135;
  await runtime.ping(); // The peer releases the first ACK just before pong.
  await runtime.ping();
  expect(await inputs()).toMatchObject([{ ...sample(1), ageMs: 9 }, { ...sample(100), ageMs: 35 }]);
});

it.each(["discard", "timeout"])("drops buffered samples on %s and resumes after a late ACK", async mode => {
  const onInputTimeout = vi.fn();
  const onInputResumed = vi.fn();
  const runtime = await launch("input", {
    onInputTimeout, onInputResumed, timeouts: { inputMs: mode === "timeout" ? 100 : 3000 }
  });
  runtime.sendInput(sample(1));
  runtime.sendInput(sample(2));
  if (mode === "discard") runtime.discardPendingInput();
  else await vi.waitFor(() => expect(onInputTimeout).toHaveBeenCalledTimes(1), { timeout: 1500 });
  expect(onInputResumed).not.toHaveBeenCalled();
  await runtime.ping();
  expect(onInputResumed).toHaveBeenCalledTimes(mode === "timeout" ? 1 : 0);
  runtime.sendInput(sample(3));
  await runtime.ping();
  expect(await inputs()).toMatchObject([sample(1), sample(3)]);
  expect(onFailure).not.toHaveBeenCalled();
});
