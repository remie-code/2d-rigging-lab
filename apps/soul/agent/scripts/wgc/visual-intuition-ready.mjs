// Short functional check, separate from the load measurements.
// Only our own generated fixture is allowed. Keep no screenshots or text.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createVenueWindowCapture } from "../../src/cockpit/venue/window-capture.mjs";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { createVisualExperience } from "../../src/visual-intuition/visual-experience.mjs";
import { fixture } from "./fixture.mjs";

const f = await fixture();
const { title, key } = f.initial;
const events = [];
let camera, fired = 0, pendingAtReady = false, start;
const venue = createVenueWindowCapture({
  cameraOptions: {
    resolveTarget(requested) {
      assert.equal(requested, title);
      return { target: f.initial };
    },
    createCamera(target, options) {
      assert.equal(target.pid, f.initial.pid);
      assert.equal(target.hwnd, f.initial.hwnd);
      assert.equal(target.key, key);
      assert.ok(!camera);
      camera = createWgcCapture(target, options);
      return camera;
    }
  }
});
const experience = createVisualExperience({
  captureImpl: venue.captureForObservation,
  onEvent({ kind, startTick, confirmedTick, comparable, count }) {
    events.push({ kind, startTick, confirmedTick, comparable, count, elapsedMs: performance.now() - start });
  },
  onReady() {
    fired++;
    pendingAtReady = experience.peek()?.isCurrent() === true;
  }
});

try {
  await f.send("large");
  venue.visionHistory.setSource(1, title, { frameCount: 3, intervalMs: 500 });
  const warm = await venue.visionHistory.capture(title);
  assert.equal(warm.windowIdentity, key);
  start = performance.now();
  experience.setSource(1, title);
  // The first marker replaces a full red field with black text on white.
  // Small later updates give the image holder distinct middle and last frames.
  await sleep(5500);
  assert.deepEqual(events, []);
  const changesMs = [];
  for (const wait of [0, 650, 650, 400]) {
    await sleep(wait);
    changesMs.push(performance.now() - start);
    await f.send("marker " + Buffer.from("テスト " + changesMs.length).toString("base64"));
  }
  await sleep(800);
  const ready = events.find(e => e.kind === "ready");
  assert.deepEqual(events.map(e => e.kind), ["started", "ready"]);
  assert.equal(ready.startTick, events[0].startTick);
  assert.equal(ready.confirmedTick, ready.startTick + 20);
  assert.equal(ready.comparable, true);
  assert.equal(fired, 1);
  assert.ok(pendingAtReady);
  const pending = experience.peek();
  assert.ok(pending?.isCurrent());
  const snapshot = experience.take();
  assert.ok(snapshot?.isCurrent());
  const frames = snapshot.frames.map(({ tick, offsetMs, jpegBase64, width, height }) => {
    assert.ok(jpegBase64?.length > 0);
    return { tick, offsetMs, width, height };
  });
  assert.deepEqual(frames.map(f => f.tick), pending.frames.map(f => f.tick));
  assert.equal(frames[0].tick, ready.startTick);
  assert.ok(frames.length >= 2 && frames[0].offsetMs < 0 && frames.at(-1).offsetMs === 0);
  assert.equal(experience.take(), null);
  experience.stop();
  assert.equal(snapshot.isCurrent(), false);
  console.log(JSON.stringify({
    node: process.version, changesMs, events, frames, pendingAtReady, fired,
    consumedOnce: true, revokedAfterStop: true
  }, null, 2));
} finally {
  experience.stop();
  await venue.visionHistory.stop();
  if (camera) await camera.closed;
  await f.stop();
}
