import assert from "node:assert/strict";
import { test } from "node:test";
import { connectChannel } from "./channel-client.mjs";
import { createLazyChannel } from "./cockpit-channel.mjs";
import { createSpeechSentencePlayback } from "../mind/speech-sentence-playback.mjs";
import { createChannelServerDouble } from "../test-support/ws-double.mjs";
import { MinimalWebSocket } from "../test-support/ws-client.mjs";

const supportedKinds = ["intent.speech", "intent.envelope", "intent.speechStream", "intent.motion"];
const empty = { performances: {}, attentionTargets: {}, pairs: [] };
function catalog(body, ids) {
  const descriptions = { nod: "頷く", wink: "片目を閉じる", wave: "手を振る" };
  return {
    performances: Object.fromEntries(ids.map(id => [id, descriptions[id]])),
    attentionTargets: { partner: "相手" },
    pairs: ids.map(performanceId => ({ performanceId, attentionTargetId: "partner", clipId: body + "-" + performanceId })),
    definitionArchive: { directory: "archive", definitions: Object.fromEntries(ids.map(id =>
      [id, { status: "saved", sha256: body[0].repeat(64) }])) }
  };
}
const twoD = catalog("2d", ["nod", "wink"]);
const threeD = catalog("3d", ["nod", "wave"]);
const section = sectionIndex => ({ kind: "sentence", sceneId: "scene", utteranceId: "one",
  generation: 7, sectionIndex, sectionId: "s" + sectionIndex });

async function fixture(t, { legacy = false, beforeDecision, onMotion } = {}) {
  const readyKinds = legacy ? supportedKinds : [...supportedKinds, "intent.gaze"];
  const server = createChannelServerDouble({
    supportedKinds: readyKinds, speechMotions: twoD, bodyRevision: legacy ? undefined : 0,
    onMotion: onMotion ?? (() => ({ result: "accepted" }))
  });
  const choices = [], records = [], notifications = [];
  const lazy = createLazyChannel(await server.listen(), {
    connectImpl: (url, options) => connectChannel(url, { ...options, WebSocketImpl: MinimalWebSocket }),
    createMotion: options => createSpeechSentencePlayback({
      ...options,
      async judge({ questions, input }) {
        choices.push(questions[0].choices.map(choice => choice.value));
        await beforeDecision?.();
        return { answers: {
          speech_sentence_performance: { type: "choice", choice: JSON.parse(input).sentence },
          speech_sentence_attention: { type: "choice", choice: "partner" }
        } };
      },
      async recordSection(record) { records.push(record); }
    })
  });
  t.after(async () => { await lazy.close(); await server.close(); });
  lazy.onSpeechMotionAccepted(event => notifications.push(event));
  await lazy.connect();
  const motion = lazy.speechSentencePlayback();
  return {
    lazy, server, motion, choices, records, notifications,
    requests: () => server.received.filter(m => m.kind === "intent.motion").map(m => m.payload),
    async update(bodyRevision, speechMotions, barrier = () => lazy.sendSpeech([{ timeMs: 0, vowel: "a", s: 0.5 }])) {
      server.sendServerEvent({ v: 1, kind: "server.capabilities",
        payload: { protocol: 1, supportedKinds: speechMotions === empty ? supportedKinds : readyKinds,
          bodyRevision, speechMotions } });
      // The next reply on this socket follows the update. No timing assumptions.
      assert.equal((await barrier()).result, "accepted");
      assert.equal(lazy.connectionGeneration(), 1);
      assert.equal(lazy.speechSentencePlayback(), motion);
    },
    start(index, sentence = "nod") {
      const part = section(index);
      void motion.prepare(part, { sentence, recentConversation: [], precedingSentences: [] });
      return motion.start(part).playback;
    }
  };
}

test("one speech stream survives 2D → empty → 3D → empty → 2D while old gaze and motion expire", async t => {
  const pending = Promise.withResolvers();
  const h = await fixture(t, { onMotion(payload, message) {
    if (payload.op !== "play" || payload.bodyRevision !== 0) return { result: "accepted" };
    pending.resolve(message.id);
    return { result: "pending" };
  } });
  const timeline = [..."aiueo"].map((vowel, index) => ({ timeMs: index * 100, vowel, s: (index + 1) / 5 }));
  const append = index => h.lazy.appendSpeech("one", [timeline[index]]);
  assert.equal((await h.lazy.openSpeech("one")).result, "accepted");
  assert.equal((await append(0)).result, "accepted");
  const oldGaze = h.lazy.gazeTarget();
  const old = h.start(0, "wink");
  const replyTo = await pending.promise;
  await h.update(1, empty, () => append(1));
  await h.motion.finish(section(0), { interrupted: true });
  assert.equal(h.lazy.gazeTarget(), null);
  assert.equal((await h.start(1)).kind, "no-motion");
  await h.update(2, threeD, () => append(2));
  const threeDGaze = h.lazy.gazeTarget();
  assert.equal((await h.start(2, "wave")).kind, "accepted");
  await h.motion.finish(section(2));
  await h.update(3, empty, () => append(3));
  assert.equal(h.lazy.gazeTarget(), null);
  assert.equal((await h.start(3)).kind, "no-motion");
  await h.update(4, twoD, () => append(4));
  h.server.sendServerEvent({ v: 1, replyTo, result: "accepted" });
  assert.equal((await old).reason, "body-changed");
  for (const stale of [oldGaze, threeDGaze]) {
    assert.equal(await stale({ op: "clear", generation: 1, seq: 1 }), "undelivered");
  }
  assert.equal(typeof h.lazy.gazeTarget(), "function");
  assert.equal((await h.start(4, "wink")).kind, "accepted");
  await h.motion.finish(section(4));
  assert.equal((await h.lazy.endSpeech("one")).result, "accepted");
  assert.deepEqual(h.notifications.map(n => n.performanceId), ["wave", "wink"]);
  assert.deepEqual(h.choices, [["nod", "wink", "none"], ["nod", "wave", "none"], ["nod", "wink", "none"]]);
  assert.deepEqual(h.requests().map(m => m.bodyRevision), [0, 0, 2, 2, 2, 4, 4, 4]);
  assert.equal(h.server.received.some(m => m.kind === "intent.gaze" || m.kind === "intent.speech"), false);
  assert.deepEqual(h.server.received.filter(m => m.kind === "intent.speechStream").map(m => m.payload), [
    { op: "open", utteranceId: "one" },
    ...timeline.map(frame => ({ op: "append", utteranceId: "one", timeline: [frame] })),
    { op: "end", utteranceId: "one" }
  ]);
});

test("same connection replaces 2D, empty, 3D and retrofitted 2D choices, with all four motion ops pinned", async t => {
  const h = await fixture(t);
  assert.equal((await h.start(0)).kind, "accepted");
  await h.motion.finish(section(0));
  await h.update(1, threeD);
  assert.equal((await h.start(1)).kind, "accepted"); // same pair on a new body must play again
  await h.motion.finish(section(1), { interrupted: true });
  await h.update(2, empty);
  assert.equal((await h.start(2)).kind, "no-motion");
  await h.update(3, catalog("2d", ["nod", "wink", "wave"]));
  await h.update(1, threeD);
  await h.update(3, empty);
  await h.update(3.5, empty);
  assert.equal((await h.start(3, "wave")).kind, "accepted");
  await h.motion.finish(section(3));
  assert.equal((await h.start(4, "wave")).reason, "consecutive-motion");
  assert.deepEqual(h.choices, [
    ["nod", "wink", "none"], ["nod", "wave", "none"],
    ["nod", "wave", "wink", "none"], ["nod", "wave", "wink", "none"]
  ]);
  assert.deepEqual(h.requests().map(({ op, bodyRevision }) => [op, bodyRevision]), [
    ["begin", 0], ["play", 0], ["end", 0], ["begin", 1], ["play", 1], ["cancel", 1],
    ["begin", 3], ["play", 3], ["end", 3]
  ]);
  await h.update(4, { ...threeD, pairs: null });
  assert.equal((await h.start(5)).kind, "no-motion");
  assert.equal(h.choices.length, 4);
});

test("a decision crossing a switch keeps the original clip and archive without starting motion", async t => {
  const judging = Promise.withResolvers(), release = Promise.withResolvers();
  const h = await fixture(t, { beforeDecision() { judging.resolve(); return release.promise; } });
  const started = h.start(0);
  await judging.promise;
  await h.update(1, threeD);
  release.resolve();
  assert.equal((await started).reason, "body-changed");
  await h.motion.finish(section(0));
  await h.motion.finalize(section(0));
  assert.deepEqual(h.requests(), []);
  assert.equal(h.records[0].bodyRevision, 0);
  assert.equal(h.records[0].definition.clipId, "2d-nod");
  assert.equal(h.records[0].definition.sha256, "2".repeat(64));
  assert.equal(h.records[0].decision.kind, "selected");
  assert.equal((await h.start(1)).kind, "accepted");
});

for (const held of ["begin", "play"]) {
  test("a late " + held + " cannot play, notify or suppress the next body", async t => {
    const pending = Promise.withResolvers();
    const h = await fixture(t, { onMotion(payload, message) {
      if (payload.op !== held || payload.bodyRevision !== 0) return { result: "accepted" };
      pending.resolve(message.id);
      return { result: "pending" };
    } });
    const old = h.start(0);
    const replyTo = await pending.promise;
    await h.update(1, threeD);
    if (held === "play") {
      await h.motion.finish(section(0), { interrupted: true });
      assert.equal((await h.start(1)).kind, "accepted");
    }
    h.server.sendServerEvent({ v: 1, replyTo, result: "accepted" });
    assert.equal((await old).reason, "body-changed");
    if (held === "begin") {
      await h.motion.finish(section(0));
      assert.equal((await h.start(1)).kind, "accepted");
    }
    assert.deepEqual(h.notifications, [{ performanceId: "nod", attentionTargetId: "partner" }]);
    assert.deepEqual(h.requests().filter(m => m.bodyRevision === 0).map(m => m.op),
      held === "play" ? ["begin", "play"] : ["begin"]);
  });
}

test("legacy hello keeps unversioned 2D motion and speech stream on one socket without gaze", async t => {
  const h = await fixture(t, { legacy: true });
  await h.update(1, threeD);
  await h.lazy.openSpeech("u");
  await h.lazy.appendSpeech("u", [{ timeMs: 0, vowel: "i", s: 0.7 }]);
  assert.equal((await h.start(0, "wink")).kind, "accepted");
  await h.motion.finish(section(0));
  await h.lazy.endSpeech("u");
  assert.deepEqual(h.requests().map(m => m.op), ["begin", "play", "end"]);
  assert.ok(h.requests().every(m => !Object.hasOwn(m, "bodyRevision")));
  assert.deepEqual(h.server.received.filter(m => m.kind === "intent.speechStream").map(m => m.payload.op),
    ["open", "append", "end"]);
  assert.equal(h.server.received.some(m => m.kind === "intent.gaze"), false);
});

test("a new connection takes its own hello even when the previous body's revision was higher", async t => {
  const h = await fixture(t);
  await h.update(8, threeD);
  await h.lazy.close();
  await h.lazy.connect();
  const next = h.lazy.speechSentencePlayback();
  assert.equal(h.motion.isActive(), false);
  const part = section(0);
  await next.prepare(part, { sentence: "wink", recentConversation: [], precedingSentences: [] });
  assert.equal((await next.start(part).playback).kind, "accepted");
  assert.deepEqual(h.choices, [["nod", "wink", "none"]]);
  assert.deepEqual(h.requests().map(m => m.bodyRevision), [0, 0]);
});
