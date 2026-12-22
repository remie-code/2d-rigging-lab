import test from "node:test";
import assert from "node:assert/strict";
import { distribution } from "./visual-intuition-metrics.mjs";

test("nearest-rank measurements use a copied and numerically sorted sample", () => {
  const samples = Float64Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.deepEqual(distribution(samples), { count: 100, mean: 50.5, p50: 50, p95: 95, p99: 99, max: 100 });
  assert.equal(samples[0], 100);
});

test("missing values stay absent and a small sample uses the maximum for p95", () => {
  assert.deepEqual(distribution([]), { count: 0 });
  assert.deepEqual(distribution([3, 1, 2]), { count: 3, mean: 2, p50: 2, p95: 3, p99: 3, max: 3 });
});
