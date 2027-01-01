import test from "node:test";
import assert from "node:assert/strict";
import { createScreenGaze } from "./screen-gaze.mjs";

const quiet = new Float64Array(144);
function peak(cell, score = 8) {
  const scores = quiet.slice();
  scores[cell] = score;
  return scores;
}

test("selects the first tied peak, using positive squared weights in its clipped neighborhood", () => {
  const gaze = createScreenGaze();
  const scores = peak(0);
  scores[1] = 4;
  scores[15] = 8;
  scores[16] = -12;
  scores[17] = 2;
  const result = gaze.observe(0, scores);
  assert.equal(result.strength, 1);
  assert.ok(Math.abs(result.x - (0.5 + 20 / 84) / 16) < 1e-14);
  assert.ok(Math.abs(result.y - (0.5 + 4 / 84) / 9) < 1e-14);
});

test("ignores negative, weak, and widespread changes, with replay pre-roll of 12 ticks", () => {
  const gaze = createScreenGaze();
  assert.equal(gaze.observe(0, peak(0, -12)), null);
  assert.equal(gaze.observe(1, peak(0, 4)), null);
  assert.equal(gaze.observe(2, peak(0, 7.99)), null);
  assert.equal(gaze.observe(3, peak(0, 8).fill(3.01, 1, 52)), null);
  assert.equal(gaze.observe(4, peak(0, 3.99)), null);
  assert.equal(gaze.observe(5, peak(0, 4).fill(3.01, 1, 52)), null);
  assert.equal(gaze.observe(6, peak(0, 4).fill(3.01, 1, 51).fill(3, 51)).strength, 1);
});

test("requires 8 ticks for strong changes, 16 for weaker changes and 21 for a nearby peak", () => {
  const gaze = createScreenGaze();
  const first = gaze.observe(0, peak(0));
  for (let tick = 1; tick < 8; tick++) assert.deepEqual(gaze.observe(tick, peak(143)), first);
  const second = gaze.observe(8, peak(143));
  assert.deepEqual(second, { x: 15.5 / 16, y: 8.5 / 9, strength: 1, ttlMs: 300 });
  for (let tick = 9; tick < 24; tick++) assert.equal(gaze.observe(tick, peak(0, 7)).x, second.x);
  assert.deepEqual(gaze.observe(24, peak(0, 4)), first);
  for (let tick = 25; tick < 45; tick++) assert.equal(gaze.observe(tick, peak(1)).x, first.x);
  assert.equal(gaze.observe(45, peak(1)).x, 1.5 / 16);
});

test("refreshes for 1.1 seconds and fades the offset linearly to zero at 2.7 seconds", () => {
  const gaze = createScreenGaze();
  const first = gaze.observe(0, peak(0));
  assert.deepEqual(first, { x: 0.5 / 16, y: 0.5 / 9, strength: 1, ttlMs: 300 });
  for (let tick = 1; tick <= 11; tick++) assert.deepEqual(gaze.observe(tick, quiet), first);
  for (let tick = 12; tick <= 27; tick++) {
    assert.deepEqual(gaze.observe(tick, quiet), { ...first, strength: 1 - (tick - 11) / 16 });
  }
  assert.equal(gaze.observe(28, quiet), null);
  assert.equal(gaze.observe(29, quiet), null);
});

test("a stall at the TTL cannot renew an expired target, and reset starts a fresh clock", () => {
  const gaze = createScreenGaze();
  const first = gaze.observe(0, peak(0));
  assert.deepEqual(gaze.observe(2, quiet), first);
  assert.equal(gaze.observe(5, quiet), null);
  assert.equal(gaze.observe(6, quiet), null);
  assert.equal(gaze.observe(8, peak(143)).strength, 1);
  gaze.reset();
  assert.equal(gaze.observe(0, quiet), null);
  assert.deepEqual(gaze.observe(1, peak(0)), first);
});

test("invalid scores and old ticks cannot mutate the current target", () => {
  const gaze = createScreenGaze();
  const first = gaze.observe(1, peak(0));
  assert.throws(() => gaze.observe(1, peak(143)), RangeError);
  assert.throws(() => gaze.observe(0, peak(143)), RangeError);
  assert.throws(() => gaze.observe(4, peak(0, NaN)), TypeError);
  assert.throws(() => gaze.observe(4, [5]), TypeError);
  assert.deepEqual(gaze.observe(2, quiet), first);
});
