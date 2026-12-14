import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadDistributionSpeechMotionCatalog } from "../test-support/distribution-speech-motion-catalog.mjs";
import { createSpeechSentencePlayback } from "./speech-sentence-playback.mjs";
import { createSpeechSentenceRecorder } from "./speech-sentence-recorder.mjs";
import { createSpeechSentenceDelivery } from "./speech-sentence-delivery.mjs";
import { createSpeechSentenceMotionInput, decideSpeechSentenceMotion } from "./speech-sentence-motion.mjs";

const catalog = await loadDistributionSpeechMotionCatalog();
const section = {
  kind: "sentence", sceneId: "scene", utteranceId: "utterance", generation: 1, sectionId: "sentence-0", sectionIndex: 0
};
const context = { recentConversation: [{ speaker: "partner", text: "文脈" }], gameScreenShared: false };
const decisionInput = createSpeechSentenceMotionInput(context)("なるほど。");
const { gameScreenShared, ...judgeInput } = decisionInput;

const answer = (choice) => ({ type: "choice", choice });
function answers(performance, attention) {
  return {
    speech_sentence_performance: performance,
    speech_sentence_attention: attention
  };
}

test("one decision request uses two independent questions and preserves both selections", async () => {
  const outcomes = [
    ["none", "unknown", "unsupported", "unsupported-performance"],
    ["receive", "unknown", "unsupported", "unknown-attention-target"],
    ["ask", "viewers", "unsupported", "unproduced-pair"],
    ["startled-recoil", "partner", "unsupported", "unproduced-pair"],
    ["invalid", "game", "failure", "shape"]
  ];
  const requests = [];
  for (const [performanceId, attentionTargetId, kind, reason] of outcomes) {
    const result = await decideSpeechSentenceMotion(decisionInput, async (request) => {
      requests.push(request);
      return { answers: answers(answer(performanceId), answer(attentionTargetId)), latencyMs: 5 };
    }, catalog);
    assert.deepEqual(result, { kind, reason, performanceId, attentionTargetId, latencyMs: 5,
      ...(kind === "failure" ? {} : { effectiveAttentionTargetId: attentionTargetId === "unknown" ? null : attentionTargetId }) });
  }
  assert.equal(requests.length, outcomes.length);
  for (const { input, questions } of requests) {
    assert.deepEqual(JSON.parse(input), judgeInput);
    assert.deepEqual(questions.map(({ choices }) => choices.map(({ value }) => value)), [
      [...Object.keys(catalog.performances).sort(), "none"],
      ["partner", "game", "viewers", "unknown"]
    ]);
  }
  assert.deepEqual(await decideSpeechSentenceMotion(decisionInput, async () => ({
    answers: answers(answer("receive"), { type: "refusal" }), latencyMs: 5
  }), catalog), { kind: "failure", reason: "refusal", performanceId: "receive", attentionTargetId: null, latencyMs: 5 });
  assert.deepEqual(await decideSpeechSentenceMotion(decisionInput, async () => {
    throw Object.assign(new Error("test"), { kind: "network", latencyMs: 7 });
  }, catalog), { kind: "failure", reason: "network", latencyMs: 7 });
  let called = false;
  assert.deepEqual(await decideSpeechSentenceMotion({ ...decisionInput, sentence: " \n " }, () => { called = true; }),
    { kind: "skipped", reason: "empty-text" });
  assert.equal(called, false);
});

test("all six search nuances remain independent choices with only game produced", async () => {
  const nuances = [
    ["search", "場所を探す"], ["discern", "一か所を見極める"], ["compare", "関係を見比べる"],
    ["recheck", "状態・残りを確認する"], ["follow-cue", "相方の気づきに追いつく"],
    ["cautious", "安全を確かめながらうかがう"]
  ];
  const expectedIds = nuances.map(([id]) => `search-nuances--${id}`);
  for (const performanceId of expectedIds) {
    for (const attentionTargetId of ["game", "partner", "viewers", "unknown"]) {
      let calls = 0;
      const result = await decideSpeechSentenceMotion(decisionInput, async ({ input, questions, cachedPrefix }) => {
        calls++;
        assert.deepEqual(JSON.parse(input), judgeInput);
        const [performance, attention] = questions;
        const searchChoices = performance.choices.filter(({ value }) => value.startsWith("search-nuances"));
        assert.deepEqual(searchChoices.map(({ value }) => value), [...expectedIds].sort());
        for (const [id, meaning] of nuances) {
          const line = cachedPrefix.split("\n").find(value => value.startsWith("search-nuances--" + id + "\t"));
          assert.ok(line.includes("探す・確かめる"));
          assert.ok(line.includes(meaning));
        }
        assert.equal(performance.choices.at(-1).value, "none");
        assert.deepEqual(attention.choices.map(({ value }) => value), ["partner", "game", "viewers", "unknown"]);
        return { answers: answers(answer(performanceId), answer(attentionTargetId)), latencyMs: 5 };
      }, catalog);
      assert.equal(calls, 1);
      assert.deepEqual(result, {
        performanceId, attentionTargetId, latencyMs: 5,
        effectiveAttentionTargetId: attentionTargetId === "unknown" ? null : attentionTargetId,
        ...(attentionTargetId === "game" ? { kind: "selected" } : {
          kind: "unsupported",
          reason: attentionTargetId === "unknown" ? "unknown-attention-target" : "unproduced-pair"
        })
      });
    }
  }
});

test("an unresolved decision cannot block start or play after reset", async () => {
  const decision = Promise.withResolvers();
  const requests = [];
  const motion = createSpeechSentencePlayback({
    channel: { async sendMotion(request) { requests.push(request); return { result: "accepted" }; } },
    getCatalog: () => catalog,
    judge: () => decision.promise
  });
  const prepared = motion.prepare(section, decisionInput);
  assert.equal(motion.prepare({ ...section }, decisionInput), prepared);
  const started = motion.start(section);
  assert.equal(motion.start({ ...section }), started);
  assert.deepEqual(requests, []);
  await motion.reset();
  decision.resolve({ answers: answers(answer("receive"), answer("partner")), latencyMs: 50 });
  assert.equal((await prepared).kind, "selected");
  assert.deepEqual(await started.playback, { kind: "skipped" });
  assert.deepEqual(requests, []);
});

test("unsupported sentences are saved after both decision and finalization, in either order", async () => {
  const judgeReplies = [];
  const records = [];
  const motion = createSpeechSentencePlayback({
    channel: { sendMotion() { assert.fail("no motion for unsupported sentences"); } },
    getCatalog: () => catalog,
    async recordSection(record) { records.push(record); return "fixture.json"; },
    judge() {
      const reply = Promise.withResolvers();
      judgeReplies.push(reply);
      return reply.promise;
    }
  });
  const following = { ...section, sectionIndex: 1, sectionId: "sentence-1" };
  const none = { answers: answers(answer("none"), answer("unknown")), latencyMs: 12 };
  const early = motion.prepare(section, decisionInput);
  await new Promise(setImmediate);
  judgeReplies[0].resolve(none);
  assert.equal((await early).kind, "unsupported");
  assert.equal(records.length, 0);
  await motion.start(section).playback;
  const nextInput = { ...decisionInput, sentence: "次の文。", precedingSentences: [decisionInput.sentence] };
  void motion.prepare(following, nextInput);
  motion.start(following);
  assert.deepEqual(await motion.finalize(section), { kind: "saved", path: "fixture.json" });
  assert.equal(records[0].finalPlaybackState, "superseded");
  assert.equal(records[0].decisionPlaybackState, "pending");

  const late = motion.finalize(following);
  assert.equal(records.length, 1);
  await motion.finish(following);
  judgeReplies[1].resolve(none);
  assert.deepEqual(await late, { kind: "saved", path: "fixture.json" });
  assert.equal(records[1].finalPlaybackState, "playing");
  assert.equal(records[1].decisionPlaybackState, "ended");
  assert.equal(records.length, 2);
  for (const [index, record] of records.entries()) {
    const input = [decisionInput, nextInput][index];
    assert.deepEqual(record.decisionInput, input);
    assert.equal(record.text, input.sentence);
    assert.deepEqual(record.motionPlayback.requests, []);
    assert.deepEqual(record.decision, {
      kind: "unsupported", reason: "unsupported-performance", performanceId: "none",
      attentionTargetId: "unknown", effectiveAttentionTargetId: null, latencyMs: 12
    });
  }
});

test("persists a sentence interrupted before decision and playback", async () => {
  const records = [];
  const motion = createSpeechSentencePlayback({
    channel: { sendMotion() { assert.fail("no request before playback"); } },
    getCatalog: () => catalog,
    judge() { assert.fail("no decision after interruption"); },
    async recordSection(record) { records.push(record); return "fixture.json"; }
  });
  const finished = Promise.withResolvers();
  const delivery = createSpeechSentenceDelivery({ motion, ...section, context,
    trace(event, fields) {
      if (event === "intent.recording.completed") finished.resolve(fields);
    }
  });
  delivery.text(decisionInput.sentence, 0);
  delivery.interrupt();
  const terminal = { index: 0, playbackId: "p", cause: "interrupted", started: false, ended: false, playerOpened: false };
  delivery.terminal(terminal);
  delivery.terminal(terminal);
  delivery.retire();
  assert.equal((await finished.promise).kind, "saved");
  assert.equal(records.length, 1);
  const [recorded] = records;
  assert.equal(recorded.text, decisionInput.sentence);
  assert.deepEqual(recorded.decisionInput, decisionInput);
  assert.deepEqual(recorded.decision, { kind: "undecided", reason: "interrupted-before-decision" });
  assert.equal(recorded.finalPlaybackState, "interrupted-before-start");
  assert.deepEqual(recorded.motionPlayback, { result: "not-requested", reason: null, visibility: "unobserved", requests: [] });
  assert.deepEqual(recorded.audioPlayback, { ranges: [{ start: 0, end: decisionInput.sentence.length,
    playbackId: "p", cause: "interrupted", state: "not-started" }] });
});

test("records an ambiguous play reply and preserves the version from the decision's connection", async () => {
  const recordWritten = Promise.withResolvers();
  const playSent = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const oldDefinition = { sha256: "a".repeat(64), status: "pending" };
  const newDefinition = { sha256: "b".repeat(64), status: "saved" };
  const withArchive = (entry) => ({
    ...catalog,
    definitionArchive: { directory: "archive", definitions: { ask: entry } },
    pairs: catalog.pairs.map((pair) => ({ ...pair, clipId: "fixture-clip" }))
  });
  let advertised = withArchive(oldDefinition);
  const motion = createSpeechSentencePlayback({
    getCatalog: () => advertised,
    channel: {
      sendMotion({ op }) {
        if (op !== "play") return Promise.resolve({ result: "accepted" });
        playSent.resolve();
        return reply.promise;
      }
    },
    async judge() {
      return { answers: answers(answer("ask"), answer("partner")) };
    },
    async recordSection(record) { recordWritten.resolve(record); return "fixture.json"; }
  });
  await motion.prepare(section, decisionInput);
  motion.start(section);
  await playSent.promise;
  await motion.finish(section);
  const finalized = motion.finalize(section);
  assert.strictEqual(motion.finalize(section), finalized);
  advertised = withArchive(newDefinition);
  await motion.retire();
  reply.reject(Object.assign(new Error("fixture connection loss"), { code: "channel_closed" }));
  assert.deepEqual(await finalized, { kind: "saved", path: "fixture.json" });
  const record = await recordWritten.promise;
  assert.deepEqual(record.definition, {
    sha256: oldDefinition.sha256, archiveStatus: "pending", archiveDirectory: "archive", clipId: "fixture-clip"
  });
  assert.equal(record.text, decisionInput.sentence);
  assert.deepEqual(record.motionPlayback, {
    result: "failure", reason: "channel_closed", visibility: "unobserved",
    requests: [{ op: "begin", status: "accepted", reason: undefined },
      { op: "play", status: "reply-unknown", reason: "channel_closed" },
      { op: "end", status: "accepted", reason: undefined }]
  });
});

test("preserves a known performance version for an unproduced pair and handles legacy hello", async () => {
  const recorded = [];
  const sha256 = "c".repeat(64);
  const versions = [
    { catalog: { ...catalog, definitionArchive: { directory: "archive", definitions: { ask: { sha256, status: "failed" } } } },
      definition: { sha256, archiveDirectory: "archive", archiveStatus: "failed", clipId: null } },
    { catalog, definition: { sha256: null, archiveDirectory: null, archiveStatus: "unavailable", clipId: null } }
  ];
  for (const [index, item] of versions.entries()) {
    const motion = createSpeechSentencePlayback({
      channel: { async sendMotion() { return { result: "accepted" }; } },
      getCatalog: () => item.catalog,
      async judge() { return { answers: answers(answer("ask"), answer("viewers")) }; },
      async recordSection(record) { recorded.push(record); return "fixture.json"; }
    });
    const current = { ...section, sectionIndex: index };
    await motion.prepare(current, decisionInput);
    await motion.finalize(current);
    assert.deepEqual(recorded[index].definition, item.definition);
    assert.equal(recorded[index].decision.reason, "unproduced-pair");
  }
});

test("sentence recorder publishes a single complete file for concurrent duplicate records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "all-motion-recording-"));
  try {
    const write = createSpeechSentenceRecorder({ directory });
    const record = { ...section, decisionInput, text: decisionInput.sentence, decision: { kind: "selected" } };
    const [path, duplicate] = await Promise.all([write(record), write(record)]);
    assert.equal(path, duplicate);
    assert.equal((await readdir(directory)).length, 1);
    const { recordedAt, ...stored } = JSON.parse(await readFile(path, "utf8"));
    assert.ok(Number.isFinite(Date.parse(recordedAt)));
    assert.deepEqual(stored, { version: 2, ...record });
    await write({ ...record, decision: { kind: "error" } });
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { recordedAt, ...stored });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
