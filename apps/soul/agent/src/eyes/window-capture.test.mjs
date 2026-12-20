import assert from "node:assert/strict";
import { test } from "node:test";
import { captureWindow } from "./window-capture.mjs";

const title = " ゲーム  ";
const target = { title, pid: 123, hwnd: "987", processStartedAt: "134415618999250830" };
const windowIdentity = "123:987:134415618999250830";
const frame = { windowIdentity, jpegBase64: "image", capturedAtMs: 123456, width: 640, height: 360 };

function setup(capture) {
  const calls = [];
  const resolveTarget = async name => { calls.push(name); return { target }; };
  const createCamera = selected => {
    calls.push(selected);
    const { promise: closed, resolve } = Promise.withResolvers();
    return {
      closed,
      capture(options) { calls.push(options.maxSide); return capture(); },
      async stop() { await Promise.resolve(); calls.push("stopped"); resolve(); }
    };
  };
  return { options: { resolveTarget, createCamera }, calls };
}

test("one-shot WGC preserves the exact title, identity and time and waits for shutdown", async () => {
  const { options, calls } = setup(() => frame);
  const result = await captureWindow(title, options);
  assert.deepEqual(calls, [title, target, 1024, "stopped"]);
  assert.equal(result.requestedAtMs > 0, true);
  const { requestedAtMs, ...image } = result;
  assert.deepEqual(image, frame);
});

test("pinned WGC skips title lookup, propagates minimized and always stops", async () => {
  const { options, calls } = setup(() => ({ error: { kind: "minimized" } }));
  const result = await captureWindow(title, { ...options, target, maxSide: 1474 });
  assert.equal(result.error.kind, "minimized");
  assert.deepEqual(calls, [target, 1474, "stopped"]);
});

test("one-shot capture refuses invalid, mismatched and ambiguous selections", async () => {
  const { calls, options } = setup(() => frame);
  for (const bad of ["", "  ", null, 42]) await assert.rejects(captureWindow(bad, options), TypeError);
  for (const bad of [null, { ...target, title: "other" }, { ...target, hwnd: "bad" }]) {
    await assert.rejects(captureWindow(title, { ...options, target: bad }), TypeError);
  }
  const result = await captureWindow(title, { ...options, resolveTarget: async () => ({ error: { kind: "ambiguous" } }) });
  assert.equal(result.error.kind, "notFound");
  assert.deepEqual(calls, []);
});

test("cancellation stops an in-flight one-shot helper and aborts outstanding resolution", async () => {
  const controller = new AbortController();
  const { calls, options } = setup(() => { controller.abort(); return new Promise(() => {}); });
  assert.equal((await captureWindow(title, { ...options, signal: controller.signal })).error.kind, "aborted");
  assert.deepEqual(calls, [title, target, 1024, "stopped"]);

  const next = new AbortController();
  let resolution;
  const result = await captureWindow(title, { signal: next.signal, resolveTarget(name, { signal }) {
    resolution = signal;
    next.abort();
    return { target };
  } });
  assert.equal(result.error.kind, "aborted");
  assert.ok(resolution.aborted);
});

test("one-shot capture rejects a different window's pixels and retires its helper", async () => {
  const { calls, options } = setup(() => ({ ...frame, windowIdentity: "unexpected" }));
  assert.equal((await captureWindow(title, options)).error.kind, "failed");
  assert.deepEqual(calls, [title, target, 1024, "stopped"]);
});
