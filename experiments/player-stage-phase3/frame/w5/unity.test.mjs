import assert from "node:assert/strict";
import test from "node:test";
import { analyzeUnityGpu } from "./load/unity.mjs";

const window = { startTick: 1500, endTick: 3500, frequency: 1000 };
const rows = () => [
  [1000, 1000, 42, 3, 100, ""],
  [2000, 1000, 42, 3, 1000100, 10],
  [4000, 1000, 42, 3, 9000100, 40]
];
const replay = data => analyzeUnityGpu(["tick,frequency,pid,adapter,runningTime,pdhPct",
  ...data.map(row => row.join(","))].join("\r\n"), window);

test("Unity engine comparison weights both PDH and cumulative deltas by the clipped interval", () => {
  assert.deepEqual(replay(rows()), { pid: 42, adapter: 3, sampleCount: 3, durationSec: 2,
    estimatedPct: 32.5, pdhPct: 32.5, status: "consistent-with-100ns" });
});

test("a counter reset, missing reading, PID change or wrong time base invalidates engine measurements", () => {
  for (const corrupt of [
    r => r.pop(), r => r.shift(), r => r[1][1]++, r => r[1][2]++, r => r[1][3]++,
    r => r[1][0] = 1000, r => r[1][4] = 0, r => r[1][4] = "", r => r[2][5] = "",
    r => r[2][5] = "NaN", r => r[0][5] = 0
  ]) {
    const data = rows();
    corrupt(data);
    assert.throws(() => replay(data), String(corrupt));
  }
});

test("zero, out-of-range and inconsistent readings cannot validate a Unity GPU percentage", () => {
  for (const value of [0, 101, 15]) {
    const data = rows();
    data[1][5] = data[2][5] = value;
    const result = replay(data);
    assert.equal(result.status, "unconfirmed");
    assert.equal(result.pdhPct, value);
  }
  const excessive = rows();
  excessive[1][4] = 11000100;
  excessive[2][4] = 19000100;
  excessive[1][5] = 100;
  assert.equal(replay(excessive).status, "unconfirmed");
});
