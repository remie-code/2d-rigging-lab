// Child process for the Player endurance tests. Production Channel, sentence
// delivery and concurrent external slot writes. No provider, audio device or session files.
import assert from "node:assert/strict";
import { createLazyChannel } from "../channel/cockpit-channel.mjs";
import { MOUTH_CLOSE_SLOT_ID, MOUTH_CLOSE_TTL_MS } from "../mind/barge-in.mjs";
import { sendOverlappingEnvelopes } from "./channel-overlap-fixture.mjs";
import { createSpeechSentencePlayback } from "../mind/speech-sentence-playback.mjs";
import { createSpeechSentenceDelivery } from "../mind/speech-sentence-delivery.mjs";

const gestures = [];
const accepted = [];
let pair;
let generation = 0;
let active;
let recording;
const channel = createLazyChannel(process.argv[2], {
  createMotion: options => createSpeechSentencePlayback({
    ...options,
    judge: async () => ({
      latencyMs: 0,
      answers: {
        speech_sentence_performance: { type: "choice", choice: pair.performanceId },
        speech_sentence_attention: { type: "choice", choice: pair.attentionTargetId }
      }
    }),
    recordSection: async section => { recording = section; }
  })
});
channel.onNeutralGesture(event => gestures.push(event));
channel.onSpeechMotionAccepted(event => accepted.push(event));

async function start(command) {
  pair = command.pair;
  generation++;
  const utteranceId = "synthetic-" + generation;
  const playback = Promise.withResolvers();
  const finished = Promise.withResolvers();
  const delivery = createSpeechSentenceDelivery({
    motion: channel.speechSentencePlayback(), sceneId: "endurance", utteranceId, generation,
    context: { recentConversation: [], gameScreenShared: true },
    isVenueActive: () => true,
    trace(event, fields) {
      if (event === "intent.motion.reply") playback.resolve(fields);
      if (event === "intent.recording.completed") finished.resolve(fields);
    }
  });
  const info = { index: 0, playbackId: utteranceId, atMs: command.time };
  active = { info, delivery, finished };
  delivery.text("ここを見て。", info.index);
  delivery.started(info);
  const responses = await Promise.all([
    channel.openSpeech(utteranceId),
    channel.appendSpeech(utteranceId, ["a", "i", "u", "e", "o"].map((vowel, i) =>
      ({ timeMs: i * 200, vowel, s: 0.7 }))),
    channel.endSpeech(utteranceId),
    ...sendOverlappingEnvelopes(channel)
  ]);
  for (const reply of responses) assert.equal(reply.result, "accepted");
  const result = await playback.promise;
  assert.equal(result.kind, "accepted", JSON.stringify(result));
  const { performanceId, attentionTargetId } = pair;
  assert.deepEqual(accepted.shift(), { performanceId, attentionTargetId });
  return result.kind;
}

async function run(command) {
  switch (command.op) {
    case "connect":
      await channel.connect();
      return channel.connectionGeneration();
    case "set":
      return (await channel.sendNeutral(command)).result;
    case "play":
      return start(command);
    case "finish": {
      const { info, delivery, finished } = active;
      const { interrupted } = command;
      recording = undefined;
      delivery.terminal({ ...info, started: true, ended: !interrupted, playerOpened: true,
        cause: interrupted ? "interrupted" : "completed" });
      if (interrupted) {
        const closed = await channel.sendSet({ slotId: MOUTH_CLOSE_SLOT_ID, value: 0, ttlMs: MOUTH_CLOSE_TTL_MS });
        assert.equal(closed.result, "accepted");
      }
      assert.equal((await finished.promise).kind, "saved");
      assert.equal(recording.definition.clipId, pair.clipId);
      assert.deepEqual(recording.motionPlayback.requests.map(({ op, status }) => [op, status]),
        [["begin", "accepted"], ["play", "accepted"], [interrupted ? "cancel" : "end", "accepted"]]);
      return recording.definition.clipId;
    }
    case "clear":
      // The reply follows all prior gesture frames on this same socket.
      assert.equal((await channel.sendNeutral(command)).result, "accepted");
      return gestures.splice(0);
    case "close":
      await channel.close();
      return "closed";
    default:
      throw new Error("Unknown endurance command");
  }
}

process.on("message", async command => {
  try {
    process.send({ result: await run(command) });
  } catch (error) {
    process.send({ error: error.message });
  }
});
