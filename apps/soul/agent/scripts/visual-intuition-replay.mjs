// node --expose-gc scripts/visual-intuition-replay.mjs
// Only fixed local recordings are read. Reuse a small input buffer to avoid
// charging the detector for the whole five-minute raw stream.
import assert from "node:assert/strict";
import { openSync, closeSync, readFileSync, readSync } from "node:fs";
import { createVisualIntuition } from "../src/visual-intuition/visual-intuition.mjs";
import { distribution, memory, cpuMs } from "./visual-intuition-metrics.mjs";

const frameSize = 320 * 180;
const minute = 600;
const laps = 36;
const lapTicks = 3000;
const totalTicks = lapTicks * laps;
const chunkTicks = 50;
const chunk = Buffer.alloc(frameSize * chunkTicks);
const root = new URL("../../experiments/visual-intuition/tmp/elden/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", root)));
assert.equal(manifest.ptsUs.length, lapTicks);
assert.equal(manifest.stepMs, 100);
assert.equal(typeof global.gc, "function", "use node --expose-gc");

const times = new Float64Array(totalTicks);
const lookups = [], checkpoints = [], groups = new Map(), history = [];
let confirmed = 0, retained = 0, expired = 0, fading = 0;
const detector = createVisualIntuition({ onLookup: metric => lookups.push(metric) });

function checkpoint(tick) {
  const before = memory();
  global.gc();
  const after = memory();
  checkpoints.push({ minutes: tick / minute, ...detector.stats(), before, after, confirmed, retained, expired });
}

// Independent checks against the times and direct matches reported by the
// detector. Keep no second copy of a feature or source image.
function check(tick, item) {
  while (history.length && history[0].tick <= tick - 90 * minute) {
    groups.delete(history.shift().index);
    expired++;
  }
  if (item) {
    confirmed++;
    if (item.retained) retained++;
    assert.equal(item.confirmedTick, tick);
    assert.equal(item.startTick, tick - 20);
    for (const match of item.matches) assert.ok(groups.has(match.index));
    if (item.comparable) {
      const metric = lookups.at(-1);
      assert.equal(metric.index, item.index);
      assert.equal(metric.historyCount, history.length);
      const group = item.matchedIndex === null ? item.index : groups.get(item.matchedIndex);
      assert.ok(Number.isInteger(group));
      const related = history.filter(past => past.group === group);
      const weight = related.reduce((sum, past) => sum + Math.min(1, (past.tick + 54000 - tick) / 18000), 0);
      assert.equal(item.groupIndex, related[0]?.index ?? item.index);
      assert.equal(item.count, related.length + 1);
      assert.equal(item.effectiveCount, weight + 1);
      assert.equal(item.factor, 0.7 ** weight);
      if (weight < related.length) fading++;
      groups.set(item.index, group);
      history.push({ tick, group, index: item.index });
    }
  }
  const stats = detector.stats();
  assert.equal(stats.historyCount, history.length);
  assert.equal(stats.featureBytes, history.length * 17280);
}

function replay() {
  const fd = openSync(new URL("frames.gray", root), "r");
  try {
    checkpoint(0);
    const cpu = process.cpuUsage();
    const begin = performance.now();
    for (let tick = 0; tick < totalTicks; tick++) {
      const offset = tick % lapTicks;
      if (!(offset % chunkTicks)) {
        assert.equal(readSync(fd, chunk, 0, chunk.length, offset * frameSize), chunk.length);
      }
      const start = (offset % chunkTicks) * frameSize;
      const frame = manifest.ptsUs[offset] === null ? null : chunk.subarray(start, start + frameSize);
      const before = performance.now();
      const result = detector.observe(tick, frame);
      times[tick] = performance.now() - before;
      check(tick, result.confirmed);
      if ((tick + 1) % lapTicks === 0) checkpoint(tick + 1);
    }
    return { elapsedMs: performance.now() - begin, nodeCpuMs: cpuMs(cpu) };
  } finally {
    closeSync(fd);
  }
}

function recovery(ageMinutes) {
  const probe = createVisualIntuition();
  const image = new Uint8Array(frameSize);
  function once(start) {
    image.fill(0);
    for (let t = start - 43; t < start + 20; t++) {
      if (t === start) image.fill(120);
      probe.observe(t, image);
    }
    return probe.observe(start + 20, null).confirmed;
  }
  once(43);
  const { effectiveCount, adjustedStrength, retained, matchedIndex } = once(43 + ageMinutes * minute);
  assert.equal(effectiveCount, 1 + Math.max(0, Math.min(1, (90 - ageMinutes) / 30)));
  return { ageMinutes, effectiveCount, adjustedStrength, retained, matchedIndex };
}

// Replay a second recording without changing the target, clock, or either
// long- or short-term memory. Keep splice-induced detections separate from
// those with an identical onset in the independent cold-start replay.
function transfer() {
  const second = new URL("../arknights/", root);
  const meta = JSON.parse(readFileSync(new URL("manifest.json", second)));
  assert.equal(meta.ptsUs.length, lapTicks);
  assert.equal(meta.stepMs, 100);
  const fresh = createVisualIntuition();
  const initialHistory = detector.stats();
  const fd = openSync(new URL("frames.gray", second), "r");
  const continuous = [], cold = [];
  function record(list, result, origin) {
    const item = result.confirmed;
    if (!item) return;
    const { startTick, confirmedTick, strength, adjustedStrength, retained, comparable,
      matchedIndex, count, effectiveCount, matches } = item;
    list.push({
      relativeStartTick: startTick - origin,
      sourceStartMs: meta.startMs + (startTick - origin) * meta.stepMs,
      sourceConfirmedMs: meta.startMs + (confirmedTick - origin) * meta.stepMs,
      strength, adjustedStrength, retained, comparable, count, effectiveCount,
      matchedRelativeTick: matchedIndex === null ? null : matches[0].startTick - origin,
      topSimilarity: matches[0]?.similarity ?? null
    });
  }
  try {
    for (let offset = 0; offset <= lapTicks; offset++) {
      if (offset < lapTicks && !(offset % chunkTicks)) {
        assert.equal(readSync(fd, chunk, 0, chunk.length, offset * frameSize), chunk.length);
      }
      const start = (offset % chunkTicks) * frameSize;
      const frame = meta.ptsUs[offset] == null ? null : chunk.subarray(start, start + frameSize);
      record(continuous, detector.observe(totalTicks + offset, frame), totalTicks);
      record(cold, fresh.observe(offset, frame), 0);
    }
  } finally {
    closeSync(fd);
  }
  const kept = list => list.filter(row => row.retained).map(row => row.sourceStartMs);
  assert.equal(cold.length, 25);
  assert.equal(kept(cold).length, 15);
  const onset = list => new Map(list.map(row => [row.relativeStartTick, row]));
  const after = onset(continuous), before = onset(cold);
  const same = cold.filter(row => after.has(row.relativeStartTick));
  return {
    node: process.version, prefix: "elden", laps, totalTicks, initialHistory,
    source: meta.name, sourceStartMs: meta.startMs, stepMs: meta.stepMs, durationTicks: lapTicks,
    coldCount: cold.length, coldRetainedMs: kept(cold),
    continuousCount: continuous.length, continuousRetainedMs: kept(continuous),
    sharedOnsets: same.length,
    changedRetentionsMs: same.filter(row => row.retained !== after.get(row.relativeStartTick).retained)
      .map(row => row.sourceStartMs),
    additionalOnsetsMs: continuous.filter(row => !before.has(row.relativeStartTick)).map(row => row.sourceStartMs),
    missingOnsetsMs: cold.filter(row => !after.has(row.relativeStartTick)).map(row => row.sourceStartMs),
    continuous, cold
  };
}

const run = replay();
if (process.argv.includes("--transfer")) {
  console.log(JSON.stringify(transfer(), null, 2));
} else {
  const periods = [];
  for (let start = 0; start < 180; start += 30) {
    const minTick = start * minute, maxTick = minTick + 30 * minute;
    periods.push({
      startMinute: start,
      observeMs: distribution(times.subarray(minTick, maxTick)),
      lookupMs: distribution(lookups.filter(m => m.confirmedTick >= minTick && m.confirmedTick < maxTick).map(m => m.durationMs))
    });
  }
  const last = checkpoints.at(-1);
  detector.observe(totalTicks + 90 * minute, null);
  assert.equal(detector.stats().historyCount, 0);
  global.gc();
  const afterExpiry = { ...detector.stats(), ...memory() };
  assert.ok(expired > 0 && fading > 0);
  console.log(JSON.stringify({
    node: process.version, source: "elden", laps, totalTicks, chunkBytes: chunk.length, ...run,
    confirmed, retained, expired, fading, last, afterExpiry, checkpoints, periods,
    observeMs: distribution(times), lookupMs: distribution(lookups.map(m => m.durationMs)),
    maxHistoryCount: Math.max(...lookups.map(m => m.historyCount + 1)),
    syntheticRecovery: [60, 75, 90].map(recovery)
  }, null, 2));
}
