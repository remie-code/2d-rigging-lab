import test from "node:test";
import assert from "node:assert/strict";
import { createVisualIntuition } from "./visual-intuition.mjs";

const blank = new Uint8Array(320 * 180);

function image(...changes) {
  const frame = blank.slice();
  for (const [cell, intensity] of changes) {
    const offset = Math.floor(cell / 16) * 20 * 320 + cell % 16 * 20;
    for (let y = 0; y < 20; y++) frame.fill(intensity, offset + y * 320, offset + y * 320 + 20);
  }
  return frame;
}

function repeat(live, start, end, frame = blank) {
  for (let tick = start; tick < end; tick++) {
    assert.deepEqual(live.observe(tick, frame), { started: null, confirmed: null });
  }
}

function experience(live, startTick) {
  repeat(live, startTick - 43, startTick);
  const frame = image([7, 120]);
  const { started } = live.observe(startTick, frame);
  assert.deepEqual(started, { startTick, endTick: startTick + 20 });
  repeat(live, startTick + 1, startTick + 20, frame);
  return live.observe(startTick + 20, null).confirmed;
}

test("first event after 33 differences is kept but lacks one second of comparable maps", () => {
  const live = createVisualIntuition();
  repeat(live, 0, 33);
  const frame = image([8, 96]);
  assert.equal(live.observe(33, frame).started.startTick, 33);
  repeat(live, 34, 53, frame);
  const { confirmed } = live.observe(53, null);
  assert.equal(confirmed.strength, 16);
  assert.equal(confirmed.retained, true);
  assert.equal(confirmed.comparable, false);
  assert.equal(live.stats().historyCount, 0);
});

test("masked cells stay invisible, adjacent peaks merge and s+20 starts a new window", () => {
  const live = createVisualIntuition();
  repeat(live, 0, 43);
  const masked = [[48, 255], [67, 255], [83, 255], [143, 255]];
  const frame = image(...masked, [0, 96], [17, 120], [12, 120]);
  const result = live.observe(43, frame);
  assert.deepEqual(result.started, { startTick: 43, endTick: 63 });
  assert.equal(result.confirmed, null);
  repeat(live, 44, 62, frame);
  const later = image(...masked, [0, 96], [17, 120], [12, 120], [5, 240]);
  repeat(live, 62, 63, later);
  const { confirmed, started } = live.observe(63, image([9, 240]));
  assert.deepEqual(started, { startTick: 63, endTick: 83 });
  assert.deepEqual(confirmed.events, [
    { tick: 43, cell: 17, score: 20 }, { tick: 43, cell: 12, score: 20 },
    { tick: 62, cell: 5, score: 40 }
  ]);
  assert.equal(confirmed.peak.tick, 62);
  assert.equal(confirmed.startTick, 43);
  assert.equal(confirmed.confirmedTick, 63);
  assert.equal(confirmed.comparable, true);
});

test("equal absolute peaks prefer earlier time then smaller cell, even with a reused input", () => {
  const live = createVisualIntuition();
  repeat(live, 0, 43);
  const frame = image([0, 96], [17, 120], [12, 120]);
  live.observe(43, frame);
  for (let y = 0; y < 20; y++) frame.fill(120, y * 320 + 100, y * 320 + 120);
  repeat(live, 44, 63, frame);
  const { confirmed } = live.observe(63, null);
  assert.equal(confirmed.events.length, 3);
  assert.deepEqual(confirmed.peak, { tick: 43, cell: 12, score: 20 });
});

test("stopping regular high motion gives a negative peak and uses its absolute strength", () => {
  const live = createVisualIntuition();
  const frame = image([7, 120]);
  for (let tick = 0; tick <= 43; tick++) {
    assert.equal(live.observe(tick, tick % 2 ? frame : blank).started, null);
  }
  const start = live.observe(44, frame).started;
  assert.equal(start.startTick, 44);
  repeat(live, 45, 64, frame);
  const { confirmed } = live.observe(64, null);
  assert.equal(confirmed.peak.score, -20);
  assert.equal(confirmed.strength, 20);
  assert.equal(confirmed.retained, true);
});

test("explicit and implicit gaps invalidate only incomplete features, then restart warmup", () => {
  for (const explicit of [true, false]) {
    const live = createVisualIntuition();
    experience(live, 43);
    repeat(live, 64, 107);
    live.observe(107, image([7, 120]));
    if (explicit) repeat(live, 108, 127, null);
    const { confirmed } = live.observe(127, blank);
    assert.equal(confirmed.comparable, false);
    assert.equal(confirmed.retained, true);
    assert.equal(confirmed.count, 1);
    assert.equal(live.stats().historyCount, 1);
    const next = experience(live, 171);
    assert.equal(next.matchedIndex, 0);
    assert.equal(next.count, 2);
    assert.equal(next.retained, false);
  }
});

test("a jump beyond the whole memory window settles once at the original deadline then expires", () => {
  for (const complete of [true, false]) {
    const live = createVisualIntuition();
    experience(live, 43);
    repeat(live, 64, 107);
    const frame = image([7, 120]);
    live.observe(107, frame);
    if (complete) repeat(live, 108, 127, frame);
    const { confirmed } = live.observe(1e12, blank);
    assert.equal(confirmed.confirmedTick, 127);
    assert.equal(confirmed.comparable, complete);
    assert.equal(confirmed.matchedIndex, complete ? 0 : null);
    assert.equal(live.stats().historyCount, 0);
    repeat(live, 1e12 + 1, 1e12 + 34);
  }
});

test("per-lookup metrics, history size and reset keep generation state independent", () => {
  const lookups = [];
  const live = createVisualIntuition({ onLookup: lookup => lookups.push(lookup) });
  experience(live, 43);
  experience(live, 107);
  assert.deepEqual(lookups.map(x => x.historyCount), [0, 1]);
  assert.ok(lookups.every(x => x.durationMs >= 0 && x.featureBytes === 17280));
  assert.deepEqual(live.stats(), { historyCount: 2, featureBytes: 34560 });
  repeat(live, 128, 171);
  live.observe(171, image([7, 120]));
  live.reset();
  assert.deepEqual(live.stats(), { historyCount: 0, featureBytes: 0 });
  const fresh = experience(live, 43);
  assert.equal(fresh.index, 0);
  assert.equal(fresh.count, 1);
  repeat(live, 64, 200);
  live.observe(54063, null);
  assert.equal(live.stats().historyCount, 0);
});

test("settings are per instance, invalid samples and stale ticks never advance the clock", () => {
  for (const options of [{threshold: 0}, {threshold: Infinity}, {similarityThreshold: -0.1}, {coefficient: 1.1}]) {
    assert.throws(() => createVisualIntuition(options), RangeError);
  }
  const live = createVisualIntuition({ threshold: 21 });
  assert.throws(() => live.observe(-1, null), RangeError);
  assert.throws(() => live.observe(0.5, blank), RangeError);
  assert.throws(() => live.observe(0, new Uint8Array(8)), TypeError);
  repeat(live, 0, 43);
  assert.throws(() => live.observe(42, null), RangeError);
  assert.throws(() => live.observe(40, null), RangeError);
  repeat(live, 43, 44, image([7, 120]));
});

test("same-window interruption cancels pending work, keeps the clock and retains confirmed history", () => {
  const live = createVisualIntuition();
  experience(live, 43);
  repeat(live, 64, 107);
  assert.ok(live.observe(107, image([4, 120])).started);
  live.resetShortTerm();
  assert.equal(live.stats().historyCount, 1);
  assert.throws(() => live.observe(107, blank), RangeError);
  // No tick gap or null frame to implicitly reset the detector. The first
  // change must not trigger an event and the old deadline must stay silent.
  repeat(live, 108, 110, image([8, 120]));
  const next = experience(live, 153);
  assert.equal(next.index, 1);
  assert.equal(next.matchedIndex, 0);
  assert.equal(next.count, 2);
  assert.equal(next.retained, false);
});

test("interrupted capture does not extend the lifetime of earlier experiences", () => {
  const live = createVisualIntuition();
  experience(live, 43);
  live.resetShortTerm();
  const recovered = experience(live, 45043);
  assert.equal(recovered.effectiveCount, 1.5);
  assert.equal(recovered.retained, true);
  live.resetShortTerm();
  const fresh = experience(live, 99043);
  assert.equal(fresh.index, 2);
  assert.equal(fresh.matchedIndex, null);
  assert.equal(fresh.count, 1);
  assert.equal(live.stats().historyCount, 1);
});
