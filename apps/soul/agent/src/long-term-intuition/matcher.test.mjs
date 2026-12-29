import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { observeLongTermConversation } from "../mind/long-term-conversation.mjs";
import { createLongTermMatcher } from "./matcher.mjs";

const scope = { venue: "stream", roleId: "fixture", generation: 3 };
const passage = { date: "2026-12-23", source: "private.md#L2-L2", excerpt: "春だ。雪がとけた。" };
const hit = (experienceId, z = 4, sentenceStart = 0, revision = experienceId.repeat(64)) =>
  ({ experienceId, fragmentId: "f" + experienceId, revision, sentenceStart, z, similarity: .25 });
const row = (seq, appendedAtMs = seq * 1000, speaker = "you") =>
  ({ ...scope, seq, appendedAtMs, speaker, text: "voice-" + seq });
const raw = (candidates, zeroVariance = false) => ({
  ok: true, candidates, zeroVariance, encoded: 1, reused: 1, encodeMs: 1.2, dtwMs: 3.4
});

function setup(options = {}) {
  const state = { now: 0, result: raw([hit("a"), hit("b")]), windows: [], deliveries: [], events: [] };
  const index = {
    match: async (_, { utterances }) => {
      state.windows.push(utterances.map(u => u.seq));
      return state.result;
    },
    readPassage: async (_, ref) => ({ ...passage, score: 5, reason: "ignored", ref })
  };
  const matcher = createLongTermMatcher({
    ...scope, index, place: { roleId: scope.roleId }, now: () => state.now, threshold: .6,
    onDiagnostic: event => state.events.push(event), onOccurrence: o => state.deliveries.push(o),
    ...options
  });
  return { state, index, matcher, send: u => { state.now = u.appendedAtMs; return matcher.observe(u); } };
}

async function prime(send, time = 0) {
  for (let i = 0; i < 7; i++) {
    const result = await send(row(i, time));
    assert.equal(result.reason, "insufficient-input");
    assert.equal(result.count, i + 1);
  }
}

test("real transcript observer keeps appending while a lookup is pending and close drops it", async () => {
  const { state, index, matcher } = setup();
  const buffer = createTranscriptBuffer({ nowImpl: () => 0 });
  const pending = Promise.withResolvers();
  const results = [];
  const windows = [];
  index.match = async (_, { utterances }) => {
    windows.push(utterances.map(u => u.text));
    return pending.promise;
  };
  const stop = observeLongTermConversation({ ...scope, buffer,
    onUtterance: u => results.push(matcher.observe(u)) });
  function append(speaker, text) {
    buffer.append({ startMs: 1, endMs: 2, speaker, text });
  }
  const first = ["朝。", "うん。", "見て。", "あ。", "花。", "ええ。", "きれい。"];
  for (const text of first) append("you", text);
  append("event", "入室");
  append("soul", "春だね。<recall 花>");
  await nextTurn();
  append("viewer", "桜だね。");
  await nextTurn();
  assert.deepEqual(windows, [[...first, "春だね。"]]);
  assert.equal(results.length, 9);
  stop();
  matcher.close();
  pending.resolve(state.result);
  assert.deepEqual((await Promise.all(results)).map(r => r.reason),
    [...Array(7).fill("insufficient-input"), "disabled", "disabled"]);
  assert.equal(state.deliveries.length, 0);
});

test("combined score, one checked excerpt, public diagnostics and private aggregates", async () => {
  const { send, state } = setup();
  await prime(send);
  const result = await send(row(7, 1000, "viewer"));
  assert.equal(result.reason, "accepted");
  assert.equal(result.score, .625);
  assert.equal(result.acceptedId, "a");
  assert.equal(result.topId, "a");
  assert.equal(result.times.dtwMs, 3.4);
  assert.ok(result.times.totalMs >= 0);
  assert.deepEqual(result.contributors.map(c => c.contribution), [.5, .125]);
  assert.deepEqual(state.deliveries, [{ ...scope, ...passage, seq: 7, occurrenceId: 8,
    observedAtMs: 1000, matchedAtMs: 1000, experienceId: "a", fragmentId: "fa", revision: "a".repeat(64) }]);
  for (const text of [passage.source, passage.excerpt, "voice-", "fixture"]) {
    assert.ok(!JSON.stringify([result, state.events]).includes(text));
  }
  assert.ok(state.events.some(e => e.kind === "occurred"));
  assert.ok(state.events.every(e => !Object.hasOwn(e, "experienceId")));
});

test("latest eight rows, gaps in sequence, duplicate, regressing time and wrong scope", async () => {
  const { state, send } = setup();
  await send(row(0, 0));
  await send(row(4, 20));
  assert.equal((await send(row(4, 20))).reason, "duplicate");
  assert.equal((await send(row(5, 19))).reason, "expired");
  assert.equal((await send({ ...row(6), generation: 8 })).reason, "venue-changed");
  assert.equal((await send({ ...row(6), roleId: "other" })).reason, "role-changed");
  assert.equal((await send(row(6, 500, "game"))).reason, "failed");
  assert.equal((await send({ ...row(6), text: " " })).reason, "failed");
  for (let i = 7; i <= 11; i++) await send(row(i, 30_000));
  assert.deepEqual(state.windows, []);
  await send(row(12, 119_999));
  await send(row(13, 119_999, "viewer"));
  assert.deepEqual(state.windows, [[0, 4, 7, 8, 9, 10, 11, 12], [4, 7, 8, 9, 10, 11, 12, 13]]);
});

test("exactly 120s excludes the oldest row and a long pause requires eight new rows", async () => {
  const { state, send } = setup();
  await send(row(0, 0));
  for (let i = 1; i < 7; i++) await send(row(i, 1));
  const eighth = await send(row(7, 120_000));
  assert.equal(eighth.count, 7);
  assert.equal(eighth.reason, "insufficient-input");
  await send(row(8, 120_000));
  for (let i = 9; i <= 16; i++) await send(row(i, 240_000));
  assert.deepEqual(state.windows, [[1, 2, 3, 4, 5, 6, 7, 8], [9, 10, 11, 12, 13, 14, 15, 16]]);
});

test("empty, constant, negative, malformed and rejected results cannot trigger even at zero", async () => {
  const { state, send, index } = setup({ threshold: 0 });
  await prime(send);
  for (const [seq, candidates, reason] of [[1, [], "no-candidates"], [2, [hit("a", 0)], "zero-variance"],
    [3, [hit("a", -1)], "below-threshold"], [4, [hit("a"), hit("a")], "failed"]]) {
    state.result = raw(candidates, seq === 2);
    assert.equal((await send(row(seq + 6))).reason, reason);
  }
  let seq = 11;
  for (const invalid of [{ sentenceStart: undefined }, { sentenceStart: -1 }, { sentenceStart: .5 },
    { sentenceStart: Number.MAX_SAFE_INTEGER + 1 }, { revision: "broken" }]) {
    state.result = raw([{ ...hit("a"), ...invalid }]);
    assert.equal((await send(row(seq++))).reason, "failed");
  }
  index.match = async () => { throw new Error("private fault"); };
  assert.equal((await send(row(seq))).reason, "failed");
  assert.equal(state.deliveries.length, 0);
  assert.ok(!JSON.stringify(state.events).includes("private fault"));
});

test("at most three contributors, habituation spans different text, recovery and interval boundary", async () => {
  const { state, send } = setup({ threshold: .4 });
  await prime(send);
  state.result = raw(["a", "b", "c", "d"].map(id => hit(id)));
  const first = await send(row(7, 0));
  assert.equal(first.score, .6875);
  assert.equal(first.contributors.length, 3);
  state.result = raw([hit("d")]);
  assert.equal((await send(row(8, 9999))).reason, "interval");
  assert.equal((await send(row(9, 10_000))).reason, "accepted");
  state.result = raw([hit("a")]);
  const half = await send(row(10, 30_000));
  assert.equal(half.reason, "habituation");
  assert.equal(half.score, .5 * (1 - .375));
  const recovered = await send(row(11, 59_999));
  assert.equal(recovered.reason, "accepted");
  assert.ok(Math.abs(recovered.score - .5 * (1 - .1875)) < .00001);
});

test("habituation follows sentence positions in either direction only within the same file revision", async () => {
  for (const [offset, expected] of [[0, .3125], [1, .34375], [-1, .34375], [5, .46875],
    [-5, .46875], [6, .5], [-6, .5]]) {
    const { send, state } = setup({ threshold: .5 });
    await prime(send);
    state.result = raw([hit("a", 4, 6)]);
    assert.equal((await send(row(7, 0))).reason, "accepted");
    state.result = raw([hit(offset ? "b" : "a", 4, 6 + offset, "a".repeat(64))]);
    const after = await send(row(8, 30_000));
    assert.equal(after.unadjustedScore, .5);
    assert.equal(after.score, expected);
    assert.equal(after.reason, expected === .5 ? "accepted" : "habituation");
    state.result = raw([hit("c", 4, 6)]);
    assert.equal((await send(row(9, 40_000))).score, .5);
  }
});

test("strongest decayed overlap wins, even when it is not the most recent", async () => {
  for (const [offset, expected] of [[5, .40625], [1, .34375]]) {
    const { send, state } = setup({ threshold: .3 });
    await prime(send);
    state.result = raw([hit("a")]);
    assert.equal((await send(row(7, 0))).reason, "accepted");
    state.result = raw([hit("b", 4, offset, "a".repeat(64))]);
    assert.equal((await send(row(8, 30_000))).reason, "accepted");
    state.result = raw([hit("a")]);
    assert.equal((await send(row(9, 60_000))).score, expected);
  }
});

test("a non-winning contributor also habituates its neighbors, a fourth candidate does not", async () => {
  const { send, state } = setup({ threshold: .4 });
  await prime(send);
  state.result = raw(["a", "b", "c", "d"].map(id => hit(id)));
  assert.equal((await send(row(7, 0))).acceptedId, "a");
  state.result = raw([hit("e", 4, 1, "c".repeat(64)), hit("d")]);
  const after = await send(row(8, 30_000));
  assert.equal(after.acceptedId, "d");
  assert.deepEqual(after.contributors.map(c => c.score), [.5, .34375]);
});

test("raw leader and adjusted leader may differ, a self reply cannot start a chain", async () => {
  const { state, send } = setup({ threshold: .4 });
  state.result = raw([hit("a")]);
  await prime(send);
  assert.equal((await send(row(7, 1000, "soul"))).reason, "accepted");
  state.result = raw([hit("a"), hit("b", 3.9)]);
  assert.equal((await send(row(8, 11_000, "soul"))).reason, "self-loop");
  const next = await send(row(9, 11_001, "viewer"));
  assert.equal(next.topId, "a");
  assert.equal(next.acceptedId, "b");
  assert.equal(state.deliveries[1].fragmentId, "fb");
  await send(row(10, 50_000, "soul"));
  assert.equal((await send(row(11, 51_000, "soul"))).reason, "self-loop");
});

test("30s result expiry is checked on dequeue, after matching and after reading", async () => {
  for (const stage of ["queue", "match", "read"]) {
    for (const delay of [29_999, 30_000]) {
      const { state, index, send, matcher } = setup();
      await prime(send);
      const calls = [];
      if (stage === "queue") state.now = delay;
      index.match = async () => {
        calls.push("match");
        if (stage === "match") state.now = delay;
        return state.result;
      };
      index.readPassage = async () => {
        calls.push("read");
        if (stage === "read") state.now = delay;
        return passage;
      };
      const result = await matcher.observe(row(7, 0));
      assert.equal(result.reason, delay < 30_000 ? "accepted" : "expired");
      assert.equal(state.deliveries.length, delay < 30_000 ? 1 : 0);
      assert.deepEqual(calls, delay < 30_000 || stage === "read" ? ["match", "read"]
        : stage === "match" ? ["match"] : []);
      if (delay === 30_000) assert.equal((await send(row(8, delay))).reason, "accepted");
    }
  }
});

test("disabled, closed and changed diary during lookup cannot deliver", async () => {
  for (const reason of ["disabled", "closed", "stale-source"]) {
    let active = true;
    const { state, index, send, matcher } = setup({ isActive: () => active });
    await prime(send);
    index.readPassage = async () => {
      if (reason === "closed") matcher.close();
      if (reason === "disabled") active = false;
      return reason === "stale-source" ? false : passage;
    };
    assert.equal((await send(row(7))).reason, reason === "closed" ? "disabled" : reason);
    assert.equal(state.deliveries.length, 0);
  }
});

test("non-awaited calls finish in order and a failed check creates no exposure", async () => {
  const { index, matcher, state } = setup();
  let reads = 0;
  index.readPassage = async () => ++reads > 1 ? passage : false;
  state.now = 8000;
  const results = await Promise.all(Array.from({ length: 9 }, (_, i) => matcher.observe(row(i))));
  assert.deepEqual(results.map(r => r.reason), [...Array(7).fill("insufficient-input"), "stale-source", "accepted"]);
  assert.deepEqual(state.windows, [[0, 1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 7, 8]]);
});

test("independent thresholds share raw rankings without sharing exposures or changing windows", async () => {
  let pending, previousInput, calls = 0;
  const shared = {
    match(_, input) {
      if (pending) assert.deepEqual(input, previousInput);
      else {
        previousInput = input;
        calls++;
        pending = Promise.resolve(raw([hit("a"), hit("b")]));
      }
      return pending;
    },
    readPassage: async () => passage
  };
  const low = setup({ index: shared }), high = setup({ index: shared, threshold: .7 });
  await prime(low.send);
  await prime(high.send);
  for (const event of [row(7), row(8, 14_000, "soul"), row(9, 30_000)]) {
    pending = null;
    const a = await low.send(event), b = await high.send(event);
    if (event.seq === 7) assert.deepEqual([a.accepted, b.accepted], [true, false]);
    if (event.seq === 8) {
      assert.deepEqual([a.reason, b.reason], ["self-loop", "below-threshold"]);
      assert.ok(a.score < b.score);
    }
  }
  assert.equal(calls, 3);
});
