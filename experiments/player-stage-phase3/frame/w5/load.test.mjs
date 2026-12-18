import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLoad } from "./load/load.mjs";
import { calibrationStatus } from "./load/calibrate.mjs";

const header = "tick,frequency,utcMs,pid,role,cpu100ns,workingSetBytes,privateBytes,gpu100ns";
const window = { startTick: 1500, endTick: 3500, frequency: 1000 };
const csv = rows => [header, ...rows.map(row => row.join(","))].join("\r\n") + "\r\n";
const samples = () => [1, 2, 3, 4].flatMap(t => [
  [1000 * t, 1000, 1000 * t, 12, "host", 5e6 * t, (t + 1) * 2 ** 20, t * 2 ** 20, 2e6 * t + "|" + 1e6 * t],
  [1000 * t, 1000, 1000 * t, 13, "host-unity", 12e6 * t, 4 * 2 ** 20, 2 ** 20, 1e6 * t + "|" + 4e6 * t],
  [1000 * t, 1000, 1000 * t, 14, "partner-receiver", 1e6 * t, 3 * 2 ** 20, 2 ** 20, 9e6 * t + "|0"],
  [1000 * t, 1000, 1000 * t, 15, "monitor", 2e5 * t, 2 ** 20, 2 ** 20, "0|0"]
]);
const near = (n, expected) => assert(Math.abs(n - expected) < 1e-8, n + " != " + expected);

test("GPU calibration requires activity, enough time and independent counter agreement", () => {
  const good = { startTick: 100, endTick: 3100, frequency: 1000, before: 0, after: 3000000,
    pdhPct: 10, estimatedPct: 10 };
  assert.equal(calibrationStatus([good]), "consistent-with-100ns");
  assert.equal(calibrationStatus([]), "unconfirmed");
  assert.equal(calibrationStatus([{ ...good, endTick: 1100, estimatedPct: 30 }]), "unconfirmed");
  assert.equal(calibrationStatus([{ ...good, pdhPct: 20 }]), "unconfirmed");
  assert.equal(calibrationStatus([{ ...good, pdhPct: 0, estimatedPct: 0, after: 0 }]), "unconfirmed");
  assert.throws(() => calibrationStatus([{ ...good, estimatedPct: 11 }]));
});

test("load aggregates CPU cores and GPU nodes separately for Player, receivers and collector", () => {
  const result = analyzeLoad(csv(samples()), window);
  assert.equal(result.durationSec, 2);
  assert.equal(result.sampleCount, 4);
  const { player, receiver, monitor } = result.groups;
  near(player.cpuCores, 1.7);
  near(player.workingSetMiB, 7.5);
  near(player.privateMiB, 3.5);
  // The players' busiest individual nodes are different. Node sums are 30% and 50%.
  near(player.gpuBusiestNodePct, 50);
  near(receiver.cpuCores, 0.1);
  near(receiver.gpuBusiestNodePct, 90);
  near(monitor.cpuCores, 0.02);
  assert.equal(monitor.gpuStatus, "no-activity");
  assert.equal(monitor.gpuBusiestNodePct, null);
  near(result.processes.find(p => p.pid === 12).gpuBusiestNodePct, 20);
});

test("clip both endpoints and time-weight memory, including uneven sample intervals", () => {
  const rows = [
    [1000, 1000, 1000, 7, "receiver-host", 0, 0, 0, "0"],
    [2000, 1000, 2000, 7, "receiver-host", 1e7, 8 * 2 ** 20, 0, "2000000"],
    [4000, 1000, 4000, 7, "receiver-host", 1e7, 0, 0, "2000000"]
  ];
  const result = analyzeLoad(csv(rows), window);
  assert.equal(result.groups.player, null);
  assert.equal(result.maxGapSec, 2);
  assert.equal(result.groups.monitor, null);
  near(result.groups.receiver.cpuCores, 0.25);
  near(result.groups.receiver.gpuBusiestNodePct, 5);
  // Areas in MiB-seconds are (4+8)/2 * 0.5 and (8+2)/2 * 1.5.
  near(result.groups.receiver.workingSetMiB, 5.25);
});

test("Spout and Browser sum to receiver load, with the test runner separate", () => {
  const rows = samples().flatMap(row => row[3] === 14 ? [
    row, [row[0], 1000, row[2], 16, "receiver-browser-renderer", row[0] * 3000, 1, 2, "0|0"],
    [row[0], 1000, row[2], 17, "runner", row[0] * 4000, 1, 2, "0|0"]
  ] : [row]);
  const { groups, subgroups } = analyzeLoad(csv(rows), window);
  near(subgroups.spout.cpuCores, 0.1);
  near(subgroups.browser.cpuCores, 0.3);
  near(groups.receiver.cpuCores, 0.4);
  near(groups.runner.cpuCores, 0.4);
  near(groups.player.cpuCores, 1.7);
});

test("GPU loss or reset invalidates only the affected group, not CPU or other groups", () => {
  for (const gpu of ["", "3000000", "0|0"]) {
    const rows = samples();
    rows[4][8] = gpu;
    const result = analyzeLoad(csv(rows), window);
    near(result.groups.player.cpuCores, 1.7);
    assert.equal(result.groups.player.gpuBusiestNodePct, null);
    near(result.groups.receiver.gpuBusiestNodePct, 90);
  }
});

test("samples outside two exact boundaries cannot invalidate GPU coverage", () => {
  const rows = samples();
  rows[0][8] = rows.at(-4)[8] = "";
  const result = analyzeLoad(csv(rows), { ...window, startTick: 2000, endTick: 3000 });
  assert.equal(result.sampleCount, 2);
  near(result.groups.player.gpuBusiestNodePct, 50);
});

test("a node over 100 percent is reported as invalid, not clamped or summed across nodes", () => {
  const rows = samples();
  for (const row of rows.filter(row => row[3] === 12)) {
    row[8] = "0|" + row[0] * 8000;
  }
  const result = analyzeLoad(csv(rows), window);
  assert.equal(result.groups.player.gpuStatus, "out-of-range");
  assert.equal(result.groups.player.gpuBusiestNodePct, null);
  near(result.processes.find(p => p.pid === 12).gpuBusiestNodePct, 80);
  near(result.groups.receiver.gpuBusiestNodePct, 90);
});

test("reject a lost or duplicate PID, bad clock, invalid counters and incomplete coverage", () => {
  for (const corrupt of [
    rows => rows.splice(5, 1),
    rows => rows.splice(5, 0, rows[5]),
    rows => rows.splice(0, 4),
    rows => rows.splice(-4),
    rows => rows.splice(4),
    rows => rows[4][1]++,
    rows => rows[4][5] = 1,
    rows => rows[4][6] = -1,
    rows => rows[4][7] = "NaN",
    rows => rows[4][4] = "bad/role"
  ]) {
    const rows = samples();
    corrupt(rows);
    assert.throws(() => analyzeLoad(csv(rows), window), String(corrupt));
  }
  assert.throws(() => analyzeLoad(csv(samples()), { ...window, frequency: 10000000 }));
  assert.throws(() => analyzeLoad(csv(samples()), { ...window, endTick: window.startTick }));
});
