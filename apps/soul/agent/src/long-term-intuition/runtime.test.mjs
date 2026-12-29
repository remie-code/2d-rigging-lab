import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createLongTermRuntime } from "./runtime.mjs";

const opening = ["一", "二", "三", "四", "五", "六", "七", "八"];

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = { time: 1000, active: true, instances: [], occurrences: [], diagnostics: [], calls: [],
    revision: "a".repeat(64) };
  function createIndex({ onStatus }) {
    const instance = {
      onStatus,
      closed: false,
      refreshes: 0,
      probes: 0,
      async refresh() {
        this.refreshes++;
        return state.build ? state.build(this) : { ok: true };
      },
      async needsRefresh() { this.probes++; return this.changed; },
      async isCurrent() { return state.check ? state.check() : true; },
      async match(_, input) {
        state.calls.push(input);
        return { ok: true, candidates: [{ experienceId: state.revision[0], fragmentId: "f",
          revision: state.revision, sentenceStart: 0, similarity: .7, z: 9 }] };
      },
      async readPassage() {
        if (state.read) await state.read();
        return { date: "2026-12-01", source: "private", excerpt: "記録。本文。" };
      },
      close() { this.closed = true; }
    };
    state.instances.push(instance);
    return instance;
  }
  const now = () => state.time;
  const options = {
    venue: "stream", roleId: "alpha", generation: 1, place: { roleId: "alpha", dir: "here" },
    buffer: createTranscriptBuffer({ nowImpl: now }), isActive: () => state.active,
    onOccurrence: o => state.occurrences.push(o)
  };
  const runtime = createLongTermRuntime({ createIndex, now, pollMs: 100, retryMs: 10,
    onDiagnostic: e => state.diagnostics.push(e) });
  t.after(() => runtime.close());
  async function say(...texts) {
    for (const text of texts) options.buffer.append({ text, speaker: "you", startMs: 1, endMs: 2 });
    await nextTurn();
  }
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await nextTurn();
  }
  return { state, runtime, options, say, tick };
}

test("start is synchronous, cold input is not replayed, only the issued frozen reference is live", async t => {
  const { runtime, state, options, say } = fixture(t);
  const build = Promise.withResolvers();
  state.build = () => build.promise;
  assert.equal(runtime.start(options), true);
  assert.equal(state.instances.length, 0);
  await say("準備中", "もう一行");
  assert.equal(state.calls.length, 0);
  build.resolve({ ok: true });
  await nextTurn();
  await say("開始", ...opening.slice(0, 6));
  assert.equal(state.calls.length, 0);
  await say("続き");
  assert.equal(state.occurrences.length, 1);
  const occurrence = state.occurrences[0];
  assert.equal(Object.isFrozen(occurrence), true);
  assert.equal(runtime.isActive(occurrence), true);
  assert.equal(await runtime.isCurrent(occurrence), true);
  assert.equal(runtime.isActive({ ...occurrence }), false);
  assert.equal(await runtime.isCurrent({ ...occurrence }), false);
  state.check = () => false;
  assert.equal(await runtime.isCurrent(occurrence), false);
  assert.equal(runtime.isActive(occurrence), false);
  assert.ok(!/記録|private|alpha|開始/.test(JSON.stringify(state.diagnostics)));
});

test("only the same role and directory reuse a ready worker, with a fresh window", async t => {
  const { runtime, state, options, say } = fixture(t);
  runtime.start(options);
  await nextTurn();
  await say(...opening);
  const first = state.occurrences[0];
  const check = Promise.withResolvers();
  state.check = () => check.promise;
  const pending = runtime.isCurrent(first);
  runtime.start({ ...options, generation: 2, venue: "discord" });
  check.resolve(true);
  assert.equal(await pending, false);
  assert.equal(runtime.isActive(first), false);
  await nextTurn();
  const second = opening.map(text => "別" + text);
  await say(...second);
  assert.equal(state.instances.length, 1);
  assert.equal(state.instances[0].refreshes, 2);
  assert.deepEqual(state.calls[1].utterances.map(u => u.text), second);
  assert.equal(state.occurrences[1].generation, 2);
  runtime.start({ ...options, generation: 3, roleId: "beta", place: { roleId: "beta", dir: "there" } });
  assert.equal(state.instances[0].closed, true);
  await nextTurn();
  assert.equal(state.instances.length, 2);
  runtime.stop();
  assert.equal(state.instances[1].closed, true);
  assert.equal(runtime.start(options), true);
  await nextTurn();
  assert.equal(state.instances.length, 3);
  runtime.close();
  assert.equal(runtime.start(options), false);
  assert.equal(state.instances[2].closed, true);
});

test("unchanged HEAD costs only a probe, updates revoke issued passages before refresh finishes", async t => {
  const { runtime, state, options, say, tick } = fixture(t);
  runtime.start(options);
  await nextTurn();
  await say(...opening);
  const [worker] = state.instances;
  const occurrence = state.occurrences[0];
  await tick(100);
  assert.equal(worker.probes, 1);
  assert.equal(worker.refreshes, 1);
  assert.equal(runtime.isActive(occurrence), true);
  const build = Promise.withResolvers();
  worker.changed = true;
  state.build = () => build.promise;
  await tick(100);
  assert.equal(runtime.isActive(occurrence), false);
  assert.equal(await runtime.isCurrent(occurrence), false);
  await tick(500);
  await say("更新中");
  assert.equal(worker.refreshes, 2);
  assert.equal(state.calls.length, 1);
  build.resolve({ ok: true });
  await nextTurn();
  assert.equal(runtime.isActive(occurrence), false);
  state.time += 10_000;
  await say("更新後");
  assert.equal(state.calls.length, 2);
  assert.equal(state.occurrences.length, 1);
  assert.equal(state.diagnostics.at(-1).reason, "habituation");
  assert.ok(state.calls[1].utterances.every(row => row.text !== "更新中"));
  state.revision = "b".repeat(64);
  await tick(100);
  await say("改訂後");
  assert.equal(state.occurrences.length, 2);
  assert.equal(state.occurrences[1].revision, state.revision);
});

test("model and worker failures back off, recover and stop polling when disabled", async t => {
  const { runtime, state, options, say, tick } = fixture(t);
  state.build = worker => {
    if (worker.refreshes > 2) return { ok: true };
    worker.onStatus({ kind: "worker", state: "failed", reason: "model-unavailable", path: "private" });
    worker.onStatus({ kind: "index", state: "failed", reason: "index-failed" });
    return { ok: false };
  };
  runtime.start(options);
  await nextTurn();
  const [worker] = state.instances;
  await tick(9);
  assert.equal(worker.refreshes, 1);
  await tick(1);
  await tick(19);
  assert.equal(worker.refreshes, 2);
  await tick(1);
  await say(...opening);
  assert.equal(worker.refreshes, 3);
  assert.equal(state.occurrences.length, 1);
  worker.onStatus({ kind: "worker", state: "failed", reason: "worker-unavailable" });
  assert.equal(runtime.isActive(state.occurrences[0]), false);
  await tick(10);
  assert.equal(worker.refreshes, 4);
  state.active = false;
  await tick(100);
  assert.equal(worker.closed, true);
  await tick(500);
  assert.equal(worker.refreshes, 4);
  assert.ok(!JSON.stringify(state.diagnostics).includes("private"));
});

test("old preparations and pending matches cannot reconnect or deliver after stop", async t => {
  const { runtime, state, options, say, tick } = fixture(t);
  const build = Promise.withResolvers();
  state.build = () => build.promise;
  runtime.start(options);
  await nextTurn();
  state.build = null;
  runtime.start({ ...options, generation: 2 });
  assert.equal(state.instances[0].closed, true);
  build.resolve({ ok: true });
  await nextTurn();
  const read = Promise.withResolvers();
  state.read = () => read.promise;
  await say(...opening);
  assert.equal(state.calls.length, 1);
  runtime.stop();
  read.resolve();
  await say("三", "四");
  await tick(500);
  assert.equal(state.occurrences.length, 0);
  assert.equal(state.calls.length, 1);
  assert.deepEqual(state.instances.map(w => w.probes), [0, 0]);
});

test("unavailable place and rejected refresh are isolated and cancelled on close", async t => {
  const { runtime, state, options, tick } = fixture(t);
  runtime.start({ ...options, place: null });
  await nextTurn();
  assert.equal(state.instances.length, 0);
  assert.equal(state.diagnostics[0].reason, "memory-unavailable");
  state.build = () => { throw new Error("private"); };
  runtime.start(options);
  await nextTurn();
  await tick(10);
  assert.equal(state.instances[0].refreshes, 2);
  assert.ok(!JSON.stringify(state.diagnostics).includes("private"));
  runtime.close();
  await tick(1000);
  assert.equal(state.instances[0].refreshes, 2);
});
