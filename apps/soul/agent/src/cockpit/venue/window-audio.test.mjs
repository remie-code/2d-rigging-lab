import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { createVenueWindowAudio } from "./window-audio.mjs";

function harness() {
  let hooks;
  let state = { generation: 0, status: "idle", target: null };
  const operations = [];
  function publish(status, target, error, invalidate = true) {
    state = { generation: state.generation + Number(invalidate), status, target, error };
    hooks.onState(state);
    return state.generation;
  }
  const audio = createVenueWindowAudio({ captureFactory(options) {
    hooks = options;
    return {
      getState: () => state,
      setTarget(title) {
        operations.push(title);
        publish("resolving", null);
      },
      stop() {
        operations.push(null);
        publish("idle", null);
      }
    };
  }, resolveTarget: async () => ({ error: { kind: "ambiguous" } }) });
  return { audio, operations, publish, push: (generation, target) => {
    const pcm = Buffer.alloc(441 * 4, 1);
    hooks.onPcm({ pcm, target, generation, endedAtMs: performance.timeOrigin + performance.now() + 20 });
  } };
}

test("window leases and PCM stay inside a target generation and VC connection", async () => {
  const { audio, publish, push, operations } = harness();
  const buffer = {};
  const venue = { buffer, title: "same", live: true, fixed: true, channel: "one" };
  audio.sync(venue);
  const firstTarget = { key: "first" };
  const firstGeneration = publish("capturing", firstTarget);
  push(firstGeneration, firstTarget);
  const lease = audio.getInput(buffer);
  const firstAudio = lease.source.snapshot(performance.now() + 50);
  assert.equal(firstAudio.segments.length, 1);

  publish("ended", null, { kind: "ended" });
  assert.deepEqual(audio.getInput(buffer), { source: null, reason: "target-missing" });
  assert.equal(lease.isCurrent(), false);
  assert.equal(lease.source.isCurrent(firstAudio), false);
  const replacement = { key: "replacement" };
  const replacementGeneration = publish("capturing", replacement);
  push(firstGeneration, firstTarget);
  assert.equal(audio.getInput(buffer).source.snapshot(performance.now() + 50).segments.length, 0);
  push(replacementGeneration, replacement);
  const beforeMove = audio.getInput(buffer);
  assert.equal(beforeMove.source.snapshot(performance.now() + 50).segments.length, 1);

  audio.sync({ ...venue, channel: "two" });
  assert.equal(beforeMove.isCurrent(), false);
  assert.deepEqual(operations.slice(-2), [null, "same"]);
  publish("capturing", replacement);
  const beforeLeave = audio.getInput(buffer);
  audio.sync({ ...venue, channel: null, live: false });
  assert.deepEqual(audio.getInput(buffer), { source: null, reason: "not-available" });
  assert.equal(beforeLeave.isCurrent(), false);
  assert.equal(operations.at(-1), null);
  audio.sync(venue);
  publish("capturing", replacement);
  assert.equal(audio.getInput(buffer).source.snapshot(performance.now() + 50).segments.length, 0);
  audio.sync(null);
  assert.equal(operations.at(-1), null);
});

test("fixed photography skips ambiguous targets and survives a loopback error with the same target", async () => {
  const { audio, publish } = harness();
  const venue = { buffer: {}, title: "same", live: true, fixed: true, channel: null };
  audio.sync(venue);
  const calls = [];
  let release;
  const photograph = audio.guardCapture(async (title, options) => {
    calls.push({ title, target: options?.target });
    if (calls.length === 1) await new Promise((resolve) => { release = resolve; });
    return { jpegBase64: "AQ==", windowIdentity: options?.target?.key };
  });
  publish("failed", null, { kind: "ambiguous" });
  assert.equal((await photograph("same")).error.kind, "notFound");
  assert.equal(calls.length, 0);

  const target = { key: "selected" };
  publish("capturing", target);
  const pending = photograph("same");
  await setImmediate();
  publish("failed", target, { kind: "failed" });
  release();
  const imageDuringFailure = await pending;
  assert.equal(imageDuringFailure.windowIdentity, "selected");
  assert.equal(imageDuringFailure.isCurrent(), true);
  assert.deepEqual(audio.getInput(venue.buffer), { source: null, reason: "capture-failed" });
  const workingImage = await photograph("same");
  assert.equal(workingImage.windowIdentity, "selected");
  assert.equal(workingImage.isCurrent(), true);
  assert.equal(calls.at(-1).target, target);

  audio.sync({ ...venue, fixed: false });
  assert.equal(workingImage.isCurrent(), true);
  assert.equal((await photograph("same")).error, undefined);
  assert.equal(calls.at(-1).target, undefined);
  audio.sync(venue);
  publish("capturing", target);
  const beforeDisappearance = await photograph("same");
  publish("ended", null, { kind: "ended" });
  assert.equal(beforeDisappearance.isCurrent(), false);
  audio.sync({ ...venue, live: false });
  assert.equal(workingImage.isCurrent(), false);
  assert.equal((await photograph("same")).error.kind, "notFound");
  assert.equal(calls.length, 4);
});
