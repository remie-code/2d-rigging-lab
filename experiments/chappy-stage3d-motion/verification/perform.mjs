// Fixed judgments, PCM and player clock. Cockpit, Fire, delivery, and the Channel client are real.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createLazyChannel, resolveFireChannel } from "../../../apps/soul/agent/src/channel/cockpit-channel.mjs";
import { createCockpitServer } from "../../../apps/soul/agent/src/cockpit/cockpit-server.mjs";
import { createFireOrchestrator } from "../../../apps/soul/agent/src/mind/fire-orchestrator.mjs";
import { createSpeechSentencePlayback } from "../../../apps/soul/agent/src/mind/speech-sentence-playback.mjs";
import { createFakeStreamPlayer } from "../../../apps/soul/agent/src/test-support/fake-stream-player.mjs";
import { scenes, catalogScenes } from "./representatives.mjs";

const emit = (event, fields) => console.log(JSON.stringify({ event, ...fields, epochMs: Date.now() }));
async function run(url, fast, full) {
  assert(/^ws:\/\/127\.0\.0\.1:\d+\/channel\?token=[A-Za-z0-9_-]+$/.test(url));
  const player = createFakeStreamPlayer({ autoStart: true });
  const records = [], plays = [], expected = [];
  let scene, buffer, replyText, timer;
  const actionFor = text => {
    const action = scene.actions.find(entry => entry.text === text.trim());
    assert(action, "Unexpected sentence");
    return action;
  };
  const channel = createLazyChannel(url, {
    createMotion: options => createSpeechSentencePlayback({
      ...options,
      judge: async request => {
        const selection = actionFor(JSON.parse(request.input).sentence);
        return { answers: {
          speech_sentence_performance: { type: "choice", choice: selection.performanceId },
          speech_sentence_attention: { type: "choice", choice: selection.attentionTargetId }
        } };
      },
      recordSection: async row => {
        const { generation, sectionIndex, bodyRevision, definition, motionPlayback } = row;
        records.push(row);
        emit("section", { generation, sectionIndex, bodyRevision, clipId: definition?.clipId,
          result: motionPlayback.result });
      }
    })
  });
  channel.onSpeechMotionAccepted(pair => {
    plays.push(pair);
    emit("play", { ...pair, scene: scene.name });
  });
  const engine = {
    kind: "elevenlabs", onStatus: () => () => {}, dispose() {},
    async *synthesize(text) {
      const { durationMs } = actionFor(text);
      const timeline = [];
      const step = fast ? 60 : 200;
      for (let i = 0; i * step < durationMs - step; i++) {
        timeline.push({ timeMs: i * step, vowel: "aiueo"[i % 5], s: [.9, .65, .8, .6, .85][i % 5] });
      }
      timeline.push({ timeMs: durationMs - 20, vowel: "o", s: 0 });
      yield { type: "format", sampleRate: 24000, channels: 1 };
      yield { type: "timeline", entries: timeline };
      yield { type: "audio", pcm: new Uint8Array(durationMs * 48) };
      yield { type: "end" };
    }
  };
  let index;
  player.onEvent(({ type, id }) => {
    if (type !== "started") return;
    const action = scene.actions[index++];
    emit("started", { scene: scene.name, sectionIndex: index-1, take: action.take, durationMs: action.durationMs });
    timer = setTimeout(() => player.emit("ended", id), action.durationMs);
  });
  const session = { async ask(_, callbacks) {
    callbacks.onTextDelta(replyText);
    return { replyText };
  } };
  const server = createCockpitServer({
    selfFireInitialEnabled: false, commentGuard: () => ({ pass: false }),
    channelStatus: () => ({ body: true, connection: channel.connectionStatus() }),
    streamHooks: { connectBody: () => channel.connect(), closeBody: () => channel.close() },
    pipelineFactory(options) {
      buffer = options.transcriptBuffer;
      return { async start() {}, async dispose() {} };
    },
    fireOrchestratorFactory(callbacks) {
      return createFireOrchestrator({
        ...callbacks, session, player, channel, progressivePlayback: true,
        acquireFireResources() {
          const generation = server.venueGeneration();
          return { ...resolveFireChannel({ body: true, channel }), session, engine, player,
            speechSentencePlayback: channel.speechSentencePlayback(), speechMotionScene: generation,
            isSpeechMotionVenueActive: () => server.venueGeneration() === generation && server.streamStatus().phase === "open" };
        }
      });
    }
  });
  try {
    const base = await server.listen(0);
    async function post(path, body = {}) {
      const response = await fetch(base + "/api/" + path, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        redirect: "error", signal: AbortSignal.timeout(25000)
      });
      assert(response.ok, "Cockpit rejected " + path);
      return response.json();
    }
    await post("stream/start", { experience: "stream", device: "fixture", ttsEngine: "elevenlabs" });
    const phrases = { 10: "何かあったの。", 11: "もっと近くで見てみよう。", 19: "あはは、面白いね。",
      34: "びっくりしたよ。", 45: "どうしてだろう。", 47: "それはちょっと困ったね。" };
    for (scene of (full ? catalogScenes(fast) : scenes(fast))) {
      index = 0;
      replyText = scene.actions.map(entry => entry.text = full
        ? "演技" + entry.take + "番の" + entry.attentionTargetId + "です。" : phrases[entry.take]).join("");
      expected.push(...scene.actions);
      buffer.append({ startMs: 0, endMs: 1, text: "話してください。" });
      assert((await post("fire")).fired);
      assert.equal(index, scene.actions.length);
      assert.equal(plays.length, expected.length);
      if (!fast && !scene.name.startsWith("repeat")) {
        await channel.speechSentencePlayback().releaseCurrent();
        await delay(1350);
      }
    }
    await delay(500);
    await post("stream/stop");
    assert.deepEqual(plays, expected.map(({ performanceId, attentionTargetId }) => ({ performanceId, attentionTargetId })));
    assert.deepEqual(records.map(row => row.definition?.clipId), expected.map(entry => entry.clipId));
    for (const row of records) {
      assert.equal(row.motionPlayback.result, "accepted");
      assert.deepEqual(row.motionPlayback.requests.map(r => [r.op, r.status]),
        ["begin", "play", "end"].map(op => [op, "accepted"]));
    }
    emit("done", { result: "ok" });
  } finally {
    clearTimeout(timer);
    await server.close();
    await channel.close();
    player.dispose();
  }
}

try {
  let url = "";
  for await (const chunk of process.stdin) { url += chunk; assert(url.length <= 4096); }
  await run(url.trim(), process.argv[2].startsWith("check"), process.argv[2].endsWith("-all"));
} catch (error) {
  emit("failed", { kind: error.name, line: Number(/perform\.mjs:(\d+)/.exec(error.stack)?.[1]) });
  process.exitCode = 1;
}
