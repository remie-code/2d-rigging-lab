import assert from "node:assert/strict";
import test from "node:test";
import { binary, inspect, interval, snapshot } from "./run.mjs";

const row = (tick, connection, state = 3) => ({ tick, connection, state });
function portrait(color) {
  const bytes = Buffer.alloc(1080 * 1280 * 4);
  bytes.set([color, 28, 9, 50], (1080 * 10 + 20) * 4);
  bytes.set([20, 30, 10, 255], (1080 * 1279 + 1030) * 4);
  return bytes;
}

test("Read-only executable accepts only the pinned local build", () => {
  assert.throws(() => binary(["--watch", "../dist", "a".repeat(64)]));
  assert.throws(() => binary(["--watch", "tracking-default", "a".repeat(64)]));
  assert.throws(() => binary(["--watch", crypto.randomUUID(), "wrong"]));
});

test("Straight RGBA coverage, edge contact, alpha and size", () => {
  const bytes = portrait(190);
  const result = inspect(bytes);
  assert.deepEqual(result.margins, { left: 20, right: 49, top: 10, bottom: 0 });
  assert.equal(result.aboveAlpha, 1);
  assert.throws(() => inspect(bytes.subarray(1)));
  assert.throws(() => inspect(portrait(5)));
  assert.throws(() => inspect(Buffer.alloc(bytes.length)));
});

test("Measure observed absence separately from a busy lock and a blank sample", () => {
  const rows = [row(2, 1), row(3, 1, 1), row(5, 1, 0), row(20, 2, 2), row(24, 2)];
  assert.deepEqual(interval(rows, 1000, true), { observations: 5, busy: 1, maxGapMs: 15,
    previousToNextMs: 22, missingToNextMs: 19, blankSample: true });
  assert.equal(interval([row(2, 1), row(3, 1, 1), row(5, 2)], 1000, true).missingToNextMs, null);
  assert.throws(() => interval([row(2, 1), row(3, 1, 0), row(4, 1)], 1000, false));
  assert.throws(() => interval([row(2, 1), row(4, 3)], 1000, true));
  assert.throws(() => interval([row(2, 1), row(2, 2)], 1000, true));
});

test("Require same static pixels across OBS and an exact 2D restoration after 3D", () => {
  const two = portrait(160), three = portrait(180);
  const same = [row(1, 1), row(2, 1)], change = [row(1, 1), row(2, 2)];
  assert.equal(snapshot(same, 1000, two, Buffer.from(two), two, 1).identical, true);
  assert.equal(snapshot(change, 1000, two, three, two, 2).identical, false);
  assert.equal(snapshot(change, 1000, three, two, two, 4).label, "return");
  assert.throws(() => snapshot(same, 1000, two, three, two, 1));
  assert.throws(() => snapshot(change, 1000, two, two, two, 2));
  assert.throws(() => snapshot(change, 1000, three, portrait(170), two, 4));
});
