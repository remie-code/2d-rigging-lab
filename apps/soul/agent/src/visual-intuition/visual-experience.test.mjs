import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import { createVisualExperience } from "./visual-experience.mjs";
import { createVenueWindowCapture } from "../cockpit/venue/window-capture.mjs";

const title = " Game ";
const epoch = 1_000_000;
const blank = new Uint8Array(320 * 180);
function draw(...cells) {
  const gray = blank.slice();
  for (const cell of cells) {
    for (let y = 0; y < 20; y++) {
      const offset = y * 320 + cell * 20;
      gray.fill(120, offset, offset + 20);
    }
  }
  return gray;
}
const first = draw(4);
const both = draw(4, 9);

function setup(options = {}) {
  let timer;
  const h = {
    now: epoch, events: [], resets: [], ready: 0, window: "original",
    slot: () => (h.now - epoch) / 100,
    pixels: tick => tick < 43 ? blank : first,
    deliver: image => image,
    async start(key = 1, name = title) {
      h.live.setSource(key, name);
      await turn();
    },
    async step(slots = 1) {
      const next = timer;
      assert.ok(next);
      timer = null;
      h.now += next.delay + (slots - 1) * 100;
      next.callback();
      await turn();
    },
    async until(slot) {
      while (h.slot() < slot) await h.step();
    },
    kinds: () => h.events.map(event => event.kind)
  };
  h.live = createVisualExperience({
    captureImpl() {
      const windowIdentity = h.window;
      return h.deliver({
        windowIdentity, isCurrent: () => h.window === windowIdentity,
        capturedAtMs: h.now, gray: h.pixels(h.slot()), jpegBase64: "jpeg" + h.slot(),
        width: 1024, height: 576
      });
    },
    nowImpl: () => h.now,
    clockImpl: () => h.now - epoch,
    setTimeoutImpl(callback, delay) {
      assert.ok(!timer);
      return timer = { callback, delay };
    },
    clearTimeoutImpl(id) { if (timer === id) timer = null; },
    onEvent(event) { h.events.push(event); },
    onReset({ keepExperience }) { h.resets.push(keepExperience); },
    onReady() { h.ready++; h.consume?.(); },
    ...options
  });
  return h;
}

test("one observation drives gaze before confirmation; toggling gaze preserves the held thought", async () => {
  const sent = [], target = request => sent.push(request);
  const h = setup({ getGazeTarget: () => target });
  h.live.setModes({ thinking: true, gaze: true });
  await h.start();
  await h.until(43);
  assert.deepEqual(sent, [{ op: "set", generation: 1, seq: 0, x: 4.5 / 16, y: 0.5 / 9, strength: 1, ttlMs: 300 }]);
  assert.equal(h.ready, 0);
  await h.until(63);
  const pending = h.live.peek();
  assert.equal(pending.startTick, 43);
  h.live.setModes({ thinking: true, gaze: false });
  assert.deepEqual(sent.at(-1), { op: "clear", generation: 1, seq: 21 });
  h.live.setModes({ thinking: true, gaze: true });
  assert.equal(h.live.take().startTick, 43);
  assert.equal(pending.isCurrent(), true);
  h.live.setModes({ thinking: false, gaze: true });
  h.live.setModes({ thinking: true, gaze: true });
  assert.equal(pending.isCurrent(), false);
  assert.equal(h.live.peek(), null);
  h.live.stop();
});

test("gaze-only never confirms a thought and disabling thought discards pending work without restarting gaze", async () => {
  const sent = [], target = request => sent.push(request);
  const h = setup({ getGazeTarget: () => target });
  h.live.setModes({ thinking: true, gaze: true });
  await h.start();
  await h.until(45);
  h.live.setModes({ thinking: false, gaze: true });
  await h.until(49);
  h.live.setModes({ thinking: true, gaze: true });
  await h.until(64);
  assert.deepEqual(sent.map(r => r.seq), Array.from({ length: 22 }, (_, i) => i));
  assert.equal(h.ready, 0);
  assert.equal(h.live.peek(), null);
  h.live.setModes({ thinking: false, gaze: true });
  h.pixels = () => both;
  await h.until(100);
  assert.equal(h.ready, 0);
  assert.equal(h.live.stats().historyCount, 0);
  assert.deepEqual(h.kinds(), ["started"]);
  h.live.stop();
});

test("window loss, same-title replacement and stop clear only the last live gaze", async () => {
  const sent = [], target = request => sent.push(request);
  const h = setup({ getGazeTarget: () => target });
  h.live.setModes({ thinking: false, gaze: true });
  await h.start();
  await h.until(43);
  h.deliver = () => ({ error: { kind: "notFound" } });
  await h.step();
  await h.step();
  h.deliver = image => image;
  h.pixels = tick => tick < 90 ? blank : first;
  await h.until(90);
  h.window = "replacement";
  await h.step();
  h.pixels = tick => tick < 140 ? blank : first;
  await h.until(140);
  h.live.stop();
  assert.deepEqual(sent.map(r => [r.op, r.generation, r.seq]), [
    ["set", 1, 0], ["clear", 1, 1], ["set", 2, 0], ["clear", 2, 1], ["set", 3, 0], ["clear", 3, 1]
  ]);
});

test("a capture outage clears once and gaze resumes only on fresh movement from the selected window", async () => {
  const sent = [], target = request => sent.push(request);
  const h = setup({ getGazeTarget: () => target });
  h.live.setModes({ thinking: false, gaze: true });
  await h.start();
  await h.until(43);
  h.deliver = () => { throw new Error("private"); };
  await h.until(50);
  assert.deepEqual(h.events.filter(e => e.kind === "failed"), [{ kind: "failed", atMs: epoch + 4400 }]);
  h.deliver = image => image;
  h.pixels = tick => tick < 100 ? blank : draw(9);
  await h.until(99);
  assert.deepEqual(sent.map(r => [r.op, r.generation, r.seq]), [["set", 1, 0], ["clear", 1, 1]]);
  await h.step();
  assert.deepEqual(sent[2], { op: "set", generation: 2, seq: 0, x: 9.5 / 16, y: 0.5 / 9, strength: 1, ttlMs: 300 });
  assert.equal(h.ready, 0);
  h.live.stop();
});

test("a capture started for a previous body cannot aim the new one", async () => {
  const sent = [], firstTarget = request => sent.push(request);
  let target = firstTarget;
  const h = setup({ getGazeTarget: () => target });
  h.live.setModes({ thinking: false, gaze: true });
  await h.start();
  await h.until(42);
  const late = Promise.withResolvers();
  h.deliver = image => late.promise.then(() => image);
  await h.step();
  target = request => sent.push(request);
  late.resolve();
  await turn();
  await h.until(50);
  assert.deepEqual(sent, []);
  h.pixels = () => both;
  await h.step();
  assert.equal(sent.at(-1).op, "set");
  h.live.stop();
});

test("the first eligible image is pinned for exactly two seconds and can only be taken once", async () => {
  const h = setup();
  await h.start();
  await h.until(62);
  assert.deepEqual(h.kinds(), ["started"]);
  assert.equal(h.live.take(), null);
  assert.equal(h.ready, 0);
  await h.step();
  assert.equal(h.ready, 1);
  assert.deepEqual(h.kinds(), ["started", "ready"]);
  assert.equal(h.live.peek().readyAtMs, epoch + 6300);
  const snapshot = h.live.take();
  assert.equal(snapshot.startTick, 43);
  assert.equal(snapshot.confirmedTick, 63);
  assert.deepEqual(snapshot.frames.map(f => f.jpegBase64), ["jpeg43", "jpeg53", "jpeg63"]);
  assert.equal(h.live.take(), null);
  assert.equal(h.live.peek(), null);
  assert.equal(snapshot.isCurrent(), true);
  await h.until(163);
  assert.equal(snapshot.isCurrent(), false);
  assert.equal(h.ready, 1);
  h.live.stop();
});

test("a second start on the confirmation tick is counted, merged once, then a long hold keeps the first and newest", async () => {
  const h = setup();
  h.pixels = tick => tick < 43 ? blank : tick < 63 ? first : both;
  await h.start();
  await h.until(143);
  assert.deepEqual(h.kinds(), ["started", "ready", "started", "merged"]);
  assert.deepEqual(h.events.map(e => e.startTick), [43, 43, 63, 63]);
  assert.equal(h.live.stats().historyCount, 2);
  assert.equal(h.ready, 1);
  const snapshot = h.live.take();
  assert.equal(snapshot.readyAtMs, epoch + 6300);
  assert.deepEqual(snapshot.frames.map(f => f.tick), [43, 63, 143]);
  assert.equal(h.live.take(), null);
  h.live.stop();
  assert.equal(snapshot.isCurrent(), false);
});

test("synchronous consumption permits a second pending thought without invalidating the first dispatch", async () => {
  const h = setup();
  h.pixels = tick => tick < 43 ? blank : tick < 63 ? first : both;
  let early;
  h.consume = () => { early ??= h.live.take(); };
  await h.start();
  await h.until(83);
  assert.equal(h.ready, 2);
  assert.deepEqual(h.kinds(), ["started", "ready", "started", "ready"]);
  assert.equal(early.startTick, 43);
  assert.equal(early.isCurrent(), true);
  assert.equal(h.live.peek().startTick, 63);
  assert.equal(h.live.take().startTick, 63);
  assert.equal(h.live.peek(), null);
  await h.start(2);
  assert.equal(early.isCurrent(), false);
  assert.deepEqual(h.resets, [false]);
  assert.equal(h.live.stats().historyCount, 0);
  h.live.stop();
});

test("a missing origin never falls back to a later JPEG and a suppressed repetition is still counted", async () => {
  const h = setup();
  h.pixels = tick => tick < 43 || tick >= 107 ? blank : first;
  h.deliver = image => h.slot() === 43 ? { ...image, jpegBase64: "" } : image;
  await h.start();
  await h.until(127);
  assert.deepEqual(h.kinds(), ["started", "unavailable", "started", "suppressed"]);
  assert.equal(h.live.stats().historyCount, 2);
  assert.equal(h.events.at(-1).count, 2);
  assert.equal(h.ready, 0);
  assert.equal(h.live.take(), null);
  h.live.stop();
});

test("gaps make incomplete features incomparable but a valid first frame remains available", async () => {
  for (const jump of [false, true]) {
    const h = setup();
    await h.start();
    await h.until(43);
    if (jump) await h.step(24);
    else {
      h.deliver = () => ({ error: { kind: "gap" } });
      await h.step();
      h.deliver = image => image;
      await h.until(63);
    }
    assert.deepEqual(h.kinds(), ["started", "ready"]);
    assert.equal(h.events.at(-1).comparable, false);
    assert.equal(h.live.stats().historyCount, 0);
    const snapshot = h.live.take();
    assert.equal(snapshot.confirmedTick, 63);
    assert.equal(snapshot.frames[0].tick, 43);
    assert.equal(snapshot.frames.at(-1).tick, jump ? 67 : 63);
    h.live.stop();
  }
});

test("an expired 90s hold clears one notification without discarding a newer candidate", async () => {
  const h = setup();
  h.pixels = tick => tick < 43 ? blank : tick < 935 ? first : both;
  await h.start();
  await h.until(63);
  const early = h.live.peek();
  await h.until(942);
  assert.ok(h.live.peek());
  await h.step();
  assert.equal(h.live.peek(), null);
  assert.equal(early.isCurrent(), false);
  assert.deepEqual(h.resets, [true]);
  await h.until(955);
  assert.deepEqual(h.kinds(), ["started", "ready", "started", "expired", "ready"]);
  assert.equal(h.live.take().startTick, 935);
  assert.equal(h.ready, 2);
  assert.equal(h.live.stats().historyCount, 2);
  h.live.stop();
});

test("a 10s image outage expires the pending thought, with no revival or duplicate reset on recovery", async () => {
  const h = setup();
  await h.start();
  await h.until(63);
  h.deliver = () => ({ error: { kind: "gap" } });
  await h.step(100);
  assert.equal(h.live.take(), null);
  h.deliver = image => image;
  await h.step();
  assert.equal(h.live.peek(), null);
  assert.deepEqual(h.resets, [true]);
  assert.deepEqual(h.kinds(), ["started", "ready", "expired"]);
  h.live.stop();
});

test("after minimization only the same window can inherit experience, including elapsed recovery time", async () => {
  for (const [duration, same, expectedCount] of [[300, true, 2], [45000, true, 1.5], [54000, true, 1], [300, false, 1]]) {
    const h = setup();
    await h.start();
    await h.until(63);
    const snapshot = h.live.peek();
    h.deliver = () => ({ error: { kind: "minimized" } });
    await h.step();
    assert.equal(snapshot.isCurrent(), false);
    assert.equal(h.live.peek(), null);
    assert.deepEqual(h.resets, [true]);
    if (!same) h.window = "replacement";
    h.deliver = image => image;
    h.pixels = tick => tick < duration + 43 ? blank : first;
    await h.step(duration - 64);
    await h.until(duration + 63);
    const event = h.events.at(-1);
    assert.equal(event.effectiveCount, expectedCount);
    assert.equal(event.startTick, same ? duration + 43 : 43);
    assert.equal(event.kind, expectedCount === 2 ? "suppressed" : "ready");
    assert.deepEqual(h.resets, same ? [true] : [true, false]);
    assert.equal(h.live.stats().historyCount, expectedCount === 1 ? 1 : 2);
    h.live.stop();
  }
});

test("a late completion from the old source cannot populate a new venue or expose capture details in logs", async () => {
  const h = setup();
  await h.start();
  await h.until(62);
  const waiting = Promise.withResolvers();
  h.deliver = async image => { await waiting.promise; return image; };
  await h.step();
  h.deliver = () => { throw new Error("private capture detail"); };
  await h.start(2, "different title");
  waiting.resolve();
  await turn();
  assert.deepEqual(h.kinds(), ["started", "reset", "failed"]);
  assert.equal(h.live.take(), null);
  assert.equal(h.live.stats().historyCount, 0);
  assert.equal(h.ready, 0);
  assert.doesNotMatch(JSON.stringify(h.events), /private|original|jpeg|different title|windowIdentity|gray/i);
  assert.ok(h.events.every(e => Number.isFinite(e.atMs)));
  h.live.stop();
});

test("the shared venue camera revokes snapshots immediately on resize, then drop and same-title replacement", async () => {
  const key = {};
  let hwnd = "123", event;
  const venue = createVenueWindowCapture({ cameraOptions: {
    now: () => h.now,
    retryMs: 0,
    resolveTarget: () => ({ target: { pid: 42, hwnd, processStartedAt: "999", title } }),
    createCamera(target, { onEvent }) {
      event = onEvent;
      const closed = Promise.withResolvers();
      return {
        closed: closed.promise,
        stop() { closed.resolve(); return closed.promise; },
        capture({ gray, sample }) {
          return {
            windowIdentity: "42:" + target.hwnd + ":999", capturedAtMs: h.now,
            gray: gray && sample ? h.pixels(h.slot()) : undefined,
            jpegBase64: "jpeg" + h.slot(), width: 1024, height: 576
          };
        }
      };
    }
  } });
  const h = setup({ captureImpl: venue.captureForObservation });
  venue.visionHistory.setSource(key, title, { frameCount: 1 }, false);
  try {
    await h.start(key);
    await h.until(63);
    assert.equal(venue.status().state, "capturing");
    const snapshot = h.live.take();
    assert.equal(snapshot.isCurrent(), true);
    event("resized");
    assert.equal(snapshot.isCurrent(), false);
    await h.step();
    assert.deepEqual(h.resets, [true]);
    assert.equal(h.live.stats().historyCount, 1);
    event("lost");
    hwnd = "456";
    await h.step();
    assert.deepEqual(h.resets, [true, false]);
    assert.equal(h.live.stats().historyCount, 0);
    assert.equal(h.live.take(), null);
  } finally {
    h.live.stop();
    await venue.visionHistory.stop();
  }
});

test("venue capture errors returned as values produce only one safe failure event per outage", async () => {
  const key = {};
  let resolving = false;
  const venue = createVenueWindowCapture({ cameraOptions: {
    now: () => h.now,
    resolveTarget: async () => resolving
      ? { target: { pid: 42, hwnd: "123", processStartedAt: "999", title } }
      : { error: { kind: "failed", message: "private" } },
    createCamera() {
      const closed = Promise.withResolvers();
      return {
        closed: closed.promise,
        stop() { closed.resolve(); return closed.promise; },
        capture: () => resolving ? {
          windowIdentity: "42:123:999", capturedAtMs: h.now, gray: blank,
          jpegBase64: "private", width: 1024, height: 576
        } : { error: { kind: "timeout", message: "private" } }
      };
    }
  } });
  const h = setup({ captureImpl: venue.captureForObservation });
  venue.visionHistory.setSource(key, title, { frameCount: 1, intervalMs: 500 }, false);
  try {
    await h.start(key);
    await h.until(3);
    assert.equal(venue.status().state, "failed");
    assert.deepEqual(h.events, [{ kind: "failed", atMs: epoch }]);
    await h.until(19);
    assert.equal(h.events.length, 1);
    resolving = true;
    await h.step();
    assert.equal(venue.status().state, "capturing");
    resolving = false;
    await h.until(35);
    assert.equal(venue.status().state, "failed");
    assert.deepEqual(h.events.filter(e => e.kind === "failed"), [
      { kind: "failed", atMs: epoch }, { kind: "failed", atMs: epoch + 2100 }
    ]);
    assert.doesNotMatch(JSON.stringify(h.events), /private|42:123:999/);
    assert.equal(h.live.take(), null);
  } finally {
    h.live.stop();
    await venue.visionHistory.stop();
  }
});

const ticks = snapshot => snapshot?.frames.map(f => f.tick) ?? null;

test("every mode combination holds the voiced moment only for voice, without creating other work", async () => {
  for (const thinking of [true, false]) for (const gaze of [true, false]) for (const voice of [true, false, undefined]) {
    const sent = [], target = request => sent.push(request);
    const h = setup({ getGazeTarget: () => target });
    h.live.setModes(voice === undefined ? { thinking, gaze } : { thinking, gaze, voice });
    await h.start();
    await h.until(40);
    const held = h.live.hold();
    await h.until(70);
    assert.deepEqual(ticks(held.peek()), voice ? [40, 70] : null);
    assert.equal(h.ready, thinking ? 1 : 0);
    assert.deepEqual(ticks(h.live.take()), thinking ? [43, 53, 70] : null);
    assert.equal(h.live.stats().historyCount, thinking ? 1 : 0);
    assert.equal(sent.length > 0, gaze);
    assert.deepEqual(h.kinds(), thinking ? ["started", "ready"] : []);
    assert.deepEqual(ticks(held.peek()), voice ? [40, 70] : null);
    held.release();
    h.live.stop();
  }
});

test("switching thinking or gaze keeps a voice hold; switching voice ends it without touching the thought", async () => {
  const h = setup();
  h.live.setModes({ thinking: true, gaze: false, voice: true });
  await h.start();
  await h.until(63);
  const held = h.live.hold(), snapshot = held.peek();
  for (const [thinking, gaze] of [[false, false], [false, true], [true, true], [true, false]]) {
    h.live.setModes({ thinking, gaze, voice: true });
    assert.deepEqual(ticks(held.peek()), [63]);
    assert.equal(snapshot.isCurrent(), true);
  }
  await h.step();
  assert.deepEqual(ticks(held.peek()), [63, 64]);
  h.pixels = () => both;
  await h.until(85);
  const thought = h.live.peek();
  assert.ok(thought);
  h.live.setModes({ thinking: true, gaze: false });
  assert.equal(held.peek(), null);
  assert.equal(snapshot.isCurrent(), false);
  assert.equal(thought.isCurrent(), true);
  h.live.setModes({ thinking: true, gaze: false, voice: true });
  assert.equal(held.peek(), null);
  assert.equal(snapshot.isCurrent(), false);
  assert.deepEqual(ticks(h.live.hold().peek()), [85]);
  h.live.stop();
});

test("no window, no picture yet, a switch, a replacement, a loss and a stop never yield an old screen", async () => {
  const h = setup();
  h.live.setModes({ thinking: false, gaze: false, voice: true });
  const none = h.live.hold();
  assert.equal(none.peek(), null);
  none.release();
  h.deliver = () => ({ error: { kind: "gap" } });
  await h.start();
  const early = h.live.hold();
  h.deliver = image => image;
  await h.step();
  assert.equal(none.peek(), null);
  assert.equal(early.peek(), null);

  for (const end of [
    () => h.start(2),
    () => h.start(2, "other"),
    async () => { h.window = "replacement"; await h.step(); },
    async () => { h.deliver = () => ({ error: { kind: "minimized" } }); await h.step(); },
    async () => { h.deliver = () => ({ error: { kind: "notFound" } }); await h.step(); },
    () => h.live.stop()
  ]) {
    h.deliver = image => image;
    await h.step();
    const held = h.live.hold(), snapshot = held.peek();
    assert.equal(snapshot.frames.length, 1);
    await end();
    assert.equal(held.peek(), null);
    assert.equal(snapshot.isCurrent(), false);
    h.deliver = image => image;
  }
  assert.equal(h.live.hold().peek(), null);
  assert.equal(h.ready, 0);
});

test("formingSince covers only the forming experience and always returns to null", async () => {
  const begin = async (options) => {
    const h = setup(options);
    h.live.setModes({ thinking: true, gaze: false, voice: true });
    await h.start();
    await h.until(42);
    assert.equal(h.live.formingSince(), null);
    await h.step();
    assert.equal(h.live.formingSince(), epoch + 4300);
    return h;
  };
  let h = await begin(), during;
  h.consume = () => { during = h.live.formingSince(); };
  await h.until(62);
  assert.equal(h.live.formingSince(), epoch + 4300);
  await h.step();
  assert.equal(during, null);
  assert.equal(h.live.formingSince(), null);
  // The same movement again is suppressed, and still ends.
  h.pixels = tick => tick < 107 ? blank : first;
  await h.until(107);
  assert.equal(h.live.formingSince(), epoch + 10700);
  await h.until(127);
  assert.equal(h.kinds().at(-1), "suppressed");
  assert.equal(h.live.formingSince(), null);
  h.live.stop();

  for (const end of [
    h => h.live.setModes({ thinking: false, gaze: false, voice: true }),
    h => h.live.stop(),
    h => h.start(2),
    async h => { h.deliver = () => ({ error: { kind: "minimized" } }); await h.step(); },
    async h => { h.window = "replacement"; await h.step(); },
    async h => { h.deliver = () => ({ error: { kind: "gap" } }); await h.until(63); },
    async h => { h.deliver = () => new Promise(() => {}); await h.step(); h.now += 5000; }
  ]) {
    h = await begin();
    await end(h);
    assert.equal(h.live.formingSince(), null);
    h.live.stop();
  }
  // A new experience starting on the confirmation tick is the one now forming.
  h = await begin();
  h.pixels = tick => tick < 63 ? first : both;
  await h.until(63);
  assert.equal(h.live.formingSince(), epoch + 6300);
  h.live.stop();
});
