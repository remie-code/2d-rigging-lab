import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import { createVisualObservation } from "./visual-observation.mjs";
import { createVenueWindowCapture } from "../cockpit/venue/window-capture.mjs";

const title = " Game ";
const gray = new Uint8Array(320 * 180);

function setup() {
  let timer;
  const h = {
    time: 100_000, ticks: [], calls: [], errors: [], resets: 0, keep: [],
    deliver: frame => frame,
    read: () => {},
    async start(key = 1, name = title) {
      h.observer.setSource(key, name);
      await turn();
    },
    async step(extra = 0) {
      const next = timer;
      assert.ok(next);
      timer = null;
      h.time += next.delay + extra;
      next.callback();
      await turn();
    },
    scheduled: () => timer?.delay,
    tick: () => h.ticks.at(-1),
    async until(tick) {
      while (h.tick().tick < tick) await h.step();
    }
  };
  h.observer = createVisualObservation({
    nowImpl: () => h.time,
    clockImpl: () => h.time,
    setTimeoutImpl(callback, delay) {
      assert.ok(!timer);
      return timer = { callback, delay };
    },
    clearTimeoutImpl(id) { if (timer === id) timer = null; },
    captureImpl(name, options) {
      h.calls.push({ name, ...options });
      return h.deliver({
        windowIdentity: "window1", capturedAtMs: h.time, isCurrent: () => true,
        jpegBase64: String(h.time), width: 1024, height: 576, gray
      });
    },
    onTick(frame) { h.ticks.push(frame); h.read(frame); },
    onReset({ keepExperience }) { h.resets++; h.keep.push(keepExperience); },
    onError(error) { h.errors.push(error); }
  });
  return h;
}

test("observes only an explicit window at 100 ms intervals, without an accumulating encode delay", async () => {
  const h = setup();
  await h.start(1, " ");
  h.observer.setSource(null, title);
  assert.equal(h.calls.length, 0);
  h.deliver = frame => { h.time += 12; return frame; };
  await h.start();
  await h.start();
  await h.until(20);
  assert.equal(h.scheduled(), 88);
  assert.equal(h.time, 102012);
  assert.deepEqual(h.ticks.map(f => f.tick), Array.from({ length: 21 }, (_, i) => i));
  assert.ok(h.ticks.every(f => f.gray === gray && f.isCurrent()));
  assert.ok(h.calls.every(c => c.name === title && c.observe && c.background));
  h.observer.stop();
  assert.equal(h.scheduled(), undefined);
  assert.equal(h.tick().isCurrent(), false);
  assert.equal(h.resets, 1);
  assert.deepEqual(h.errors, []);
});

test("retains the actual first and later pictures through overlapping confirmation and an 8s hold", async () => {
  const h = setup();
  h.read = ({ tick, images }) => {
    if (tick === 20 || tick === 40) images.confirm(tick - 20, true);
    if (tick === 0 || tick === 20) images.begin(tick);
  };
  await h.start();
  await h.until(19);
  const { images } = h.tick();
  assert.equal(images.peek(), null);
  await h.step();
  const initial = images.peek();
  assert.deepEqual(initial.frames.map(f => f.tick), [0, 10, 20]);
  assert.deepEqual(initial.frames.map(f => f.offsetMs), [-2000, -1000, 0]);
  assert.deepEqual(initial.frames.map(f => f.jpegBase64), ["100000", "101000", "102000"]);
  await h.until(80);
  const held = images.peek();
  assert.deepEqual(held.frames.map(f => f.tick), [0, 20, 80]);
  assert.deepEqual(initial.frames.map(f => f.tick), [0, 10, 20]);
  images.clearPending();
  assert.equal(images.peek(), null);
  assert.equal(held.isCurrent(), true);
  h.time += 10_000;
  assert.equal(held.isCurrent(), false);
  h.observer.stop();
  assert.deepEqual(h.errors, []);
});

test("confirmation cannot substitute an oversized, missing, mismatched or discarded onset", async () => {
  const h = setup();
  h.deliver = frame => ({ ...frame, jpegBase64: "x".repeat(2 * 1024 * 1024 + 1) });
  await h.start();
  const { images } = h.tick();
  assert.equal(images.begin(0), false);
  h.deliver = frame => frame;
  await h.step();
  assert.equal(images.confirm(0, true), false);
  assert.equal(images.begin(0), false);
  assert.equal(images.begin(1), true);
  assert.equal(images.confirm(0, true), false);
  assert.equal(images.begin(1), true);
  assert.equal(images.confirm(1, false), false);
  assert.equal(images.peek(), null);
  h.observer.stop();
});

test("stale captures, wrong plane size, capture failures and a delayed timer become gaps", async () => {
  const h = setup();
  await h.start();
  for (const outcome of [
    frame => ({ ...frame, capturedAtMs: h.time - 10000 }),
    frame => ({ ...frame, gray: new Uint8Array(2) }),
    frame => ({ ...frame, isCurrent: () => false }),
    () => ({ error: { kind: "gap" } }),
    () => { throw new Error("capture"); }
  ]) {
    h.deliver = outcome;
    await h.step();
    assert.equal(h.tick().gray, null);
  }
  h.deliver = frame => frame;
  await h.step(350);
  assert.equal(h.tick().tick, 9);
  assert.equal(h.tick().gray, gray);
  assert.equal(h.calls.length, 7);
  assert.equal(h.errors.length, 1);
  h.observer.stop();
});

test("a slow completion is discarded and missed ticks are never replayed", async () => {
  const h = setup();
  const waiting = Promise.withResolvers();
  h.deliver = async frame => { await waiting.promise; return frame; };
  await h.start();
  assert.equal(h.scheduled(), undefined);
  h.time += 640;
  waiting.resolve();
  await turn();
  assert.equal(h.tick().gray, null);
  assert.equal(h.scheduled(), 0);
  await h.step();
  assert.deepEqual(h.ticks.map(t => t.tick), [0, 6]);
  assert.equal(h.tick().gray, gray);
  assert.equal(h.scheduled(), 60);
  h.observer.stop();
});

test("a switch or stop while capturing revokes old snapshots and late replies without disturbing a new venue", async () => {
  const h = setup();
  await h.start();
  const { images } = h.tick();
  images.begin(0);
  images.confirm(0, true);
  const snapshot = images.peek();
  const waiting = Promise.withResolvers();
  h.deliver = async frame => { await waiting.promise; return frame; };
  await h.step();
  await h.start(1, "other");
  await h.start(2, title);
  h.observer.stop();
  assert.equal(snapshot.isCurrent(), false);
  assert.equal(images.peek(), null);
  assert.ok(h.calls.every(c => c.signal.aborted));
  h.deliver = frame => frame;
  await h.start(3);
  waiting.resolve();
  await turn();
  assert.equal(h.ticks.length, 2);
  assert.equal(h.tick().tick, 0);
  assert.equal(h.tick().isCurrent(), true);
  assert.deepEqual(h.keep, [false, false, false]);
  assert.equal(h.scheduled(), 100);
  h.observer.stop();
});

test("lost leases, missing windows and same-title replacements revoke pending and consumed images", async () => {
  const h = setup();
  let live = true;
  h.deliver = frame => ({ ...frame, isCurrent: () => live });
  await h.start();
  const { images } = h.tick();
  images.begin(0);
  images.confirm(0, true);
  const snapshot = images.peek();
  live = false;
  assert.equal(snapshot.isCurrent(), false);
  assert.equal(images.peek(), null);
  h.deliver = frame => frame;
  await h.step();
  assert.equal(h.resets, 1);
  const replacement = h.tick();
  assert.equal(replacement.tick, 1);
  assert.deepEqual(h.keep, [true]);
  h.deliver = frame => ({ ...frame, windowIdentity: "window2" });
  await h.step();
  assert.equal(replacement.isCurrent(), false);
  assert.deepEqual(h.keep, [true, false]);
  assert.equal(h.tick().tick, 0);
  h.deliver = () => ({ error: { kind: "notFound" } });
  await h.step();
  await h.step();
  assert.equal(h.resets, 3);
  assert.equal(h.tick().gray, null);
  h.observer.stop();
});

test("a static picture is not multiplied, and fresh updates cannot keep a 90s origin indefinitely", async () => {
  const h = setup();
  h.deliver = frame => ({ ...frame, capturedAtMs: 100000 });
  await h.start();
  const { images } = h.tick();
  images.begin(0);
  await h.until(20);
  images.confirm(0, true);
  assert.deepEqual(images.peek().frames.map(f => f.tick), [0]);
  h.deliver = frame => frame;
  await h.until(899);
  assert.deepEqual(images.peek().frames.map(f => f.tick), [0, 21, 899]);
  await h.step();
  assert.equal(images.peek(), null);
  h.observer.stop();
});

test("the venue path never falls back to manual Discord Fire, another title or an unpinned target", async () => {
  let lookups = 0;
  const venue = createVenueWindowCapture({ cameraOptions: {
    resolveTarget() { lookups++; return { error: { kind: "notFound" } }; }
  } });
  const settings = { frameCount: 1 };
  venue.visionHistory.setSource({ connection: "disconnected" }, title, settings, false);
  assert.equal((await venue.captureForObservation(title)).error.kind, "notFound");
  venue.visionHistory.setSource({}, title, settings, true);
  assert.equal((await venue.captureForObservation(title)).error.kind, "notFound");
  venue.visionHistory.setSource({}, title, settings, false);
  assert.equal((await venue.captureForObservation("other")).error.kind, "notFound");
  assert.equal(lookups, 0);
  assert.equal((await venue.captureForObservation(title)).error.kind, "notFound");
  assert.equal(lookups, 1);
  await venue.visionHistory.stop();
});

test("a temporary pause keeps the clock and experience only for the same verified window", async () => {
  for (const kind of ["minimized", "notFound", "aborted"]) {
    for (const sameWindow of [true, false]) {
      const h = setup();
      await h.start();
      const { images } = h.tick();
      images.begin(0);
      images.confirm(0, true);
      const snapshot = images.peek();
      h.deliver = () => ({ error: { kind } });
      await h.step();
      await h.step();
      assert.equal(snapshot.isCurrent(), false);
      assert.equal(images.peek(), null);
      assert.deepEqual(h.keep, [true]);
      // A stale reply from another window cannot change the identity.
      h.deliver = frame => ({ ...frame, windowIdentity: "window2", isCurrent: () => false });
      await h.step();
      assert.deepEqual(h.keep, [true]);
      assert.equal(h.tick().gray, null);
      h.deliver = frame => sameWindow ? frame : { ...frame, windowIdentity: "window2" };
      let atDelivery;
      h.read = () => { atDelivery = h.keep.slice(); };
      await h.step(90 * 60 * 1000);
      assert.deepEqual(atDelivery, sameWindow ? [true] : [true, false]);
      assert.deepEqual(h.ticks.map(f => f.tick), [0, 1, 2, 3, sameWindow ? 54004 : 0]);
      assert.equal(h.tick().gray, gray);
      assert.equal(h.tick().images.peek(), null);
      assert.equal(snapshot.isCurrent(), false);
      h.observer.stop();
      assert.equal(h.keep.at(-1), false);
      assert.deepEqual(h.errors, []);
    }
  }
});

test("missed sampling slots and a single frame gap do not revoke an otherwise valid image lease", async () => {
  const h = setup();
  await h.start();
  const { images } = h.tick();
  images.begin(0);
  h.deliver = () => ({ error: { kind: "gap" } });
  await h.step();
  h.deliver = frame => frame;
  await h.step(1800);
  assert.equal(h.tick().tick, 20);
  assert.equal(h.tick().images, images);
  assert.equal(images.confirm(0, true), true);
  assert.deepEqual(images.peek().frames.map(f => f.tick), [0, 20]);
  assert.deepEqual(h.keep, []);
  h.observer.stop();
});

test("only a valid recovery rearms failure reporting, with no private capture details", async () => {
  const h = setup();
  h.deliver = () => { h.time += 500; return { error: { kind: "timeout", message: "private" } }; };
  await h.start();
  assert.equal(h.errors.length, 1);
  for (const kind of ["failed", "gap", "aborted", "minimized", "notFound", "timeout"]) {
    h.deliver = () => ({ error: { kind, message: "private" } });
    await h.step();
  }
  h.deliver = frame => ({ ...frame, isCurrent: () => false });
  await h.step();
  h.deliver = () => { throw new Error("private"); };
  await h.step();
  assert.equal(h.errors.length, 1);
  h.deliver = image => image;
  await h.step();
  h.deliver = () => { throw new Error("private"); };
  await h.step();
  await h.step();
  assert.equal(h.errors.length, 2);
  await h.start(2);
  assert.equal(h.errors.length, 3);
  assert.ok(h.errors.every(error => !error.message.includes("private")));
  h.observer.stop();
});

test("a small WGC clock lead preserves continuous detector input and the original picture times", async () => {
  const h = setup();
  h.deliver = frame => ({ ...frame, capturedAtMs: h.time + (h.calls.length % 7 === 0 ? 16 : 0) });
  await h.start();
  await h.until(34);
  assert.ok(h.ticks.every(frame => frame.gray === gray));
  const { images } = h.tick();
  assert.equal(images.begin(34), true);
  await h.until(54);
  assert.equal(images.confirm(34, true), true);
  const snapshot = images.peek();
  assert.deepEqual(snapshot.frames.map(f => f.capturedAtMs), [103416, 104400, 105400]);
  assert.equal(snapshot.isCurrent(), true);
  h.observer.stop();
  assert.equal(snapshot.isCurrent(), false);
});

test("clock tolerance is one-sided and cannot bypass the window lease or 10s image expiry", async () => {
  for (const [age, accepted] of [[-17, false], [-16, true], [-1, true], [9999, true], [10000, false]]) {
    const h = setup();
    h.deliver = frame => ({ ...frame, capturedAtMs: h.time - age });
    await h.start();
    assert.equal(h.tick().gray, accepted ? gray : null);
    const { images } = h.tick();
    assert.equal(images.begin(0), accepted);
    if (accepted) {
      assert.equal(images.confirm(0, true), true);
      const snapshot = images.peek();
      assert.equal(snapshot.isCurrent(), true);
      h.time += 10000 - age;
      assert.equal(snapshot.isCurrent(), false);
    }
    h.observer.stop();
  }
  const h = setup();
  h.deliver = frame => ({ ...frame, capturedAtMs: h.time + 1, isCurrent: () => false });
  await h.start();
  assert.equal(h.tick().gray, null);
  h.observer.stop();
});

test("a hold pins the newest captured picture through failures, and expires by the existing limits", async () => {
  const h = setup();
  await h.start();
  await h.until(5);
  h.deliver = () => { throw new Error("capture"); };
  await h.step();
  // The last good picture is still the newest one during a brief failure.
  const held = h.observer.hold();
  assert.deepEqual(held.peek().frames.map(f => [f.tick, f.offsetMs]), [[5, 0]]);
  h.deliver = frame => ({ ...frame, jpegBase64: "x".repeat(2 * 1024 * 1024 + 1) });
  await h.step();
  assert.deepEqual(held.peek().frames.map(f => f.tick), [5]);
  h.deliver = frame => frame;
  await h.step();
  const snapshot = held.peek();
  assert.deepEqual(snapshot.frames, [
    { tick: 5, jpegBase64: "100500", width: 1024, height: 576, capturedAtMs: 100500, offsetMs: -300 },
    { tick: 8, jpegBase64: "100800", width: 1024, height: 576, capturedAtMs: 100800, offsetMs: 0 }
  ]);
  h.time += 10_000;
  assert.equal(held.peek(), null);
  assert.equal(snapshot.isCurrent(), false);
  assert.equal(h.observer.hold().peek(), null);
  h.deliver = () => ({ error: { kind: "timeout" } });
  await h.step(4700);
  assert.equal(held.peek(), null);
  h.deliver = frame => frame;
  await h.step();
  // One failure just inside the limit: same onset, new picture. The snapshot
  // that already expired is not revived.
  assert.deepEqual(held.peek().frames.map(f => f.capturedAtMs), [100500, h.time]);
  assert.equal(snapshot.isCurrent(), false);
  for (const ticking of [true, false]) {
    const lost = h.observer.hold();
    assert.ok(lost.peek());
    if (ticking) {
      h.deliver = () => ({ error: { kind: "gap" } });
      for (let i = 0; i < 150; i++) await h.step();
      h.deliver = frame => frame;
      await h.step();
    } else await h.step(14900);
    assert.ok(h.tick().gray);
    assert.equal(lost.peek(), null);
  }
  const long = h.observer.hold(), { tick } = h.tick();
  await h.until(tick + 899);
  assert.deepEqual(long.peek().frames.map(f => f.tick), [tick, tick + 899]);
  await h.step();
  assert.equal(long.peek(), null);
  h.observer.stop();
});

test("a static window stays one picture in a hold, even after a refresh gives it a new time", async () => {
  const h = setup();
  // As in wgc.cpp: the first request at the age limit starts a redraw and
  // returns a gap. Only a later request gets the new picture.
  let capturedAtMs = 100000, redrawing = false, gaps = 0;
  h.deliver = frame => {
    if (redrawing) {
      redrawing = false;
      capturedAtMs = h.time - 50;
    } else if (h.time - capturedAtMs >= 10000) {
      redrawing = true;
      gaps++;
      return { error: { kind: "gap" } };
    }
    return { ...frame, capturedAtMs, jpegBase64: "same" };
  };
  await h.start();
  const held = h.observer.hold();
  await h.until(99);
  assert.equal(held.peek().frames.length, 1);
  await h.step();
  assert.equal(h.tick().gray, null);
  assert.equal(held.peek(), null);
  await h.step();
  assert.equal(held.peek().frames.length, 1);
  await h.until(350);
  assert.equal(gaps, 3);
  assert.deepEqual(held.peek().frames.map(f => [f.capturedAtMs, f.offsetMs]), [[100000, 0]]);
  assert.equal(held.peek().isCurrent(), true);
  await h.until(900);
  assert.equal(held.peek(), null);
  h.observer.stop();
});

test("a window lost or replaced during a refresh gap still ends the hold", async () => {
  for (const kind of ["minimized", "notFound", "replaced", "stopped"]) {
    const h = setup();
    await h.start();
    const held = h.observer.hold();
    h.time += 9900;
    h.deliver = () => ({ error: { kind: "gap" } });
    await h.step();
    if (kind === "stopped") {
      h.observer.stop();
      h.deliver = frame => frame;
      await h.start();
    } else {
      h.deliver = frame => kind === "replaced" ? { ...frame, windowIdentity: "window2" } : { error: { kind } };
      await h.step();
      h.deliver = frame => kind === "replaced" ? { ...frame, windowIdentity: "window2" } : frame;
      await h.step();
    }
    assert.ok(h.tick().gray);
    assert.equal(held.peek(), null);
    h.observer.stop();
  }
});

test("holds are independent, bounded, and never take or extend the intuition's images", async () => {
  const h = setup();
  await h.start();
  const { images } = h.tick();
  images.begin(0);
  const holds = [h.observer.hold()];
  for (let i = 1; i < 5; i++) {
    await h.step();
    holds.push(h.observer.hold());
  }
  // The oldest forgotten hold gives way to the newest moment.
  assert.deepEqual(holds.map(hold => hold.peek()?.frames[0].tick), [undefined, 1, 2, 3, 4]);
  const snapshot = holds[1].peek();
  holds[1].release();
  holds[1].release();
  assert.equal(holds[1].peek(), null);
  assert.equal(snapshot.isCurrent(), true);
  await h.until(20);
  assert.equal(images.confirm(0, true), true);
  assert.deepEqual(images.peek().frames.map(f => f.tick), [0, 10, 20]);
  images.clearPending();
  assert.deepEqual(holds[2].peek().frames.map(f => f.tick), [2, 20]);
  h.observer.clearImages();
  assert.deepEqual(holds[2].peek().frames.map(f => f.tick), [2, 20]);
  h.observer.stop();
  assert.equal(holds[2].peek(), null);
  assert.equal(snapshot.isCurrent(), false);
});
