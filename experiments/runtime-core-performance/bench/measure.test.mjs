import assert from "node:assert/strict";
import test from "node:test";
import { measure, selectWindow, summarize } from "./measure.mjs";

const input = {
  modelId: "self-r2242",
  frames: Array.from({ length: 5 }, (_, frameIndex) => ({
    frameIndex, deltaTimeMs: frameIndex * 5, parameterValues: { x: frameIndex }
  }))
};
const config = { start: 1, warmup: 2, frames: 2 };
const profile = {
  evaluationCacheStatus: "hit", compiledEvaluatorFrameCount: 1, compiledRenderFrameCount: 1,
  transientCompileCount: 0, transientInstanceCount: 0, publicSnapshotMaterializationCount: 0
};
const deep = {
  ...profile, runtimeCoreProfile: { publicSnapshotMaterializationCount: 0, keyformSamplingDurationMs: 3 }
};

test("the selected sequence carries state through warmup, which is excluded from results", () => {
  const frames = selectWindow(input, 2242, config);
  const calls = [];
  const { rows } = measure(frame => {
    calls.push(frame);
    return { ...profile, runtimeCoreEvaluationDurationMs: frame.frameIndex };
  }, frames, config.warmup, false);
  assert.deepEqual(calls, input.frames.slice(1));
  assert.deepEqual(rows.map(row => row.frameIndex), [3, 4]);
  assert.deepEqual(summarize(rows).stage.runtimeCoreEvaluationDurationMs, { median: 3.5, p95: 4, max: 4 });
  assert.equal(summarize(rows).core, undefined);
});

test("reject a different export or an incomplete window", () => {
  assert.throws(() => selectWindow(input, 844, config), /revision/);
  assert.throws(() => selectWindow(input, 2242, { ...config, start: 2 }), /window/);
  assert.throws(() => selectWindow(input, 2242, { ...config, warmup: 0 }), /window/);
});

test("keep deep phases separate, with the median and nearest-rank p95 across all frames", () => {
  const { rows } = measure(() => deep, input.frames, 1, true);
  assert.equal(summarize(rows).core.keyformSamplingDurationMs.median, 3);
  const samples = Array.from({ length: 20 }, (_, i) => ({ stageDurationMs: 20 - i }));
  assert.deepEqual(summarize(samples).stage.stageDurationMs, { median: 10.5, p95: 19, max: 20 });
  assert.throws(() => summarize([...samples, {}]), /Invalid timing/);
});

test("reject profiling drift, public snapshots and cache misses", () => {
  for (const bad of [deep, { ...profile, publicSnapshotMaterializationCount: 1 },
    { ...profile, evaluationCacheStatus: "miss" }, { ...profile, transientInstanceCount: 1 }]) {
    assert.throws(() => measure(() => bad, input.frames, 1, false), /cached render-frame/);
  }
  assert.throws(() => measure(() => profile, input.frames, 1, true), /cached render-frame/);
});
