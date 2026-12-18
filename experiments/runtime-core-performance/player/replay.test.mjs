import assert from "node:assert/strict";
import test from "node:test";
import { readInput } from "../inputs/read.mjs";
import { sha256 } from "../bench/measure.mjs";
import { checkRender, createReplay, makePlan } from "./replay.mjs";
import { report, verifyInput } from "./report.mjs";

test("isolated plan uses the previous canvas sizes and fixed windows", () => {
  const plan = makePlan(["native", "both"]);
  assert.deepEqual(plan, {
    mode: "native", width: 1127, height: 920, models: ["self", "chappy"],
    warmupMs: 2000, measureMs: 10000, fps: 60
  });
  const { width, height, measureMs } = makePlan(["browser", "self", "60"]);
  assert.deepEqual([width, height, measureMs], [800, 600, 60000]);
  for (const args of [["obs", "both"], ["native", "../"], ["native", "self", "0"]]) {
    assert.throws(() => makePlan(args));
  }
});

test("irregular input advances to the newest available frame without bursts or duplicates", () => {
  const frames = [0, 10, 12, 10, 0, 50].map((deltaTimeMs, index) => ({
    deltaTimeMs, parameterValues: { x: index }
  }));
  const next = createReplay(frames, { periodMs: 100, offsetMs: 100 }, { fps: 60, warmupMs: 100 });
  assert.equal(next(-101), null);
  assert.equal(next(-100).frameIndex, 0);
  assert.equal(next(-89), null); // still the first 60 Hz slot
  assert.equal(next(-61).parameterValues.x, 4);
  assert.equal(next(-41), null); // new slot, no new input
  assert.equal(next(-1).sourceFrameTimestampMs, 82);
  assert.equal(next(0).sourceFrameTimestampMs, 100);
  assert.deepEqual(next(338), {
    sequence: 28, frameIndex: 4, slot: 26, sourceFrameTimestampMs: 432, parameterValues: { x: 4 }
  });
});

const motion = Array.from({ length: 601 }, (_, index) => ({
  deltaTimeMs: index === 0 ? 0 : 1000 / 60, parameterValues: { x: index }
}));

test("exact 60 Hz ticks select every frame through warmup and six motion loops", () => {
  const plan = makePlan(["browser", "chappy", "60"]);
  const next = createReplay(motion, { periodMs: 10000, offsetMs: 10000 }, plan);
  for (let i = -120; i < 3600; i++) {
    const frame = next(i * 1000 / 60);
    assert.equal(frame?.slot, i + 120, "slot at tick " + i);
    assert.equal(frame.frameIndex, (i + 600) % 600, "input at tick " + i);
  }
});

test("a tick just before a slot or input boundary cannot advance it", () => {
  const plan = makePlan(["browser", "chappy"]);
  const early = 1e-8;
  const next = createReplay(motion, { periodMs: 10000, offsetMs: 10000 }, plan);
  assert.equal(next(-early).frameIndex, 599);
  assert.equal(next(0).frameIndex, 0);
  assert.equal(next(1000 / 60 - early), null);
  assert.equal(next(1000 / 60).frameIndex, 1);
  // Offset the input clock so that the input boundary falls inside a slot.
  const shifted = createReplay(motion, { periodMs: 10000, offsetMs: 10005 }, plan);
  assert.equal(shifted(1000 / 60 - 5 - early).frameIndex, 0);
});

test("verify the recorded model, settings and frames against a fixed reference", async () => {
  const data = await readInput(new URL("../inputs/sample.json", import.meta.url));
  const hash = object => sha256(JSON.stringify(object));
  const artifacts = { manifest: {}, model: {} };
  const config = { modelSha256: hash(artifacts) };
  const expected = { modelId: data.modelId, revision: 1, settingsId: hash(config), inputId: hash(data.frames) };
  const input = { ...data, config, inputId: expected.inputId, settingsId: expected.settingsId };
  const check = (overrides, revision = 1, model = artifacts) =>
    verifyInput({ ...input, ...overrides }, revision, model, expected);
  assert.deepEqual(check({}), { ...expected, modelSha256: config.modelSha256 });
  assert.throws(() => check({}, 2));
  assert.throws(() => check({}, 1, {}));
  assert.throws(() => check({ modelId: "other" }));
  assert.throws(() => check({ config: { ...config, enabled: true } }));
  assert.throws(() => check({ frames: [] }));
  assert.throws(() => check({ frames: [], inputId: hash([]) }));
});

test("require a single cached live draw before recording a timing", () => {
  const before = {
    liveRenderInputEvaluationDurationSampleCount: 1, scheduledRenderCount: 3,
    poseEvaluationDurationSampleCount: 1, compiledRenderFrameCount: 1, runtimeModelInstanceCacheHitCount: 1
  };
  const after = Object.fromEntries(Object.entries(before).map(([key, count]) => [key, count + 1]));
  checkRender(before, after);
  for (const key of Object.keys(before)) {
    assert.throws(() => checkRender(before, { ...after, [key]: before[key] }));
  }
});

test("fps and timings use completions in the same half-open interval", () => {
  const rows = [-2, 0, 9, 111, 999, 1000].map((completedMs, i) => ({
    completedMs, stageDurationMs: [60, 5, 4, 2, 1, 50][i]
  }));
  const result = report(rows, 1000);
  assert.equal(result.count, 4);
  assert.equal(result.fps, 4);
  assert.deepEqual(result.stage.stageDurationMs, { median: 3, p95: 5, max: 5 });
  assert.throws(() => report(rows.slice(1), 1000));
  assert.throws(() => report(rows.slice(0, 1), 1000));
  assert.throws(() => report([rows[0], { ...rows[1], stageDurationMs: null }], 1000));
});
