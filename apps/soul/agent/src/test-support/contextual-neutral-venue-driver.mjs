// Forked by the Player integration test. IPC drives the fixture, never the Channel protocol.
import { mock } from "node:test";
import { createLazyChannel, resolveFireChannel } from "../channel/cockpit-channel.mjs";
import { createCockpitServer } from "../cockpit/cockpit-server.mjs";
import { createStreamVenueHooks } from "../cockpit/venue/role-hooks.mjs";
import { createCommentGuard } from "../mind/comment-guard.mjs";
import { createFireOrchestrator } from "../mind/fire-orchestrator.mjs";
import { createNeutralJudge } from "../mind/neutral-judge.mjs";
import { createSpeechSentencePlayback } from "../mind/speech-sentence-playback.mjs";

const [url, epoch, mode] = process.argv.slice(2);
const body = url !== "bodyless";
let now = Number(epoch);
const nowImpl = () => now;
mock.timers.enable({ apis: ["setInterval"] });

const events = [], decisions = [], replies = [], spoken = [], asks = [], sections = [];
const channel = createLazyChannel(body ? url : null, {
  onTrace(event, fields) {
    if (event === "channel.request.reply") replies.push({ kind: fields.kind, result: fields.result });
  },
  createMotion: options => createSpeechSentencePlayback({
    ...options,
    recordSection: async section => { sections.push(section.motionPlayback?.result); },
    judge: async ({ questions }) => ({
      latencyMs: 1,
      answers: Object.fromEntries(questions.map(({ name }, index) => [
        name, { type: "choice", choice: index === 0 ? "shared-laughter" : "partner" }
      ]))
    })
  })
});
// Hold the network reply while actual voice, KILL or a new connection overtakes it.
const judge = createNeutralJudge({
  apiKeyProvider: () => ({ ok: true, apiKey: "fixture" }),
  fetchImpl: async (_url, { body, signal }) => {
    const pending = Promise.withResolvers();
    decisions.push({ input: JSON.parse(JSON.parse(body).input[1].content), signal, ...pending });
    return pending.promise;
  }
});

let notify, playbackId, fireResult, motion;
const player = {
  onEvent(fn) { notify = fn; return () => { notify = null; }; },
  open() {}, write() {}, end() {}, stop() {}
};
const engine = {
  kind: "elevenlabs",
  onStatus: () => () => {}, dispose() {},
  async *synthesize(text) {
    spoken.push(text);
    yield { type: "format", sampleRate: 24000, channels: 1 };
    yield { type: "audio", pcm: new Uint8Array(72000) };
    yield { type: "timeline", entries: [
      { timeMs: 0, vowel: "a", s: 0.7 }, { timeMs: 950, vowel: "a", s: 0.7 }, { timeMs: 1400, vowel: "i", s: 0.5 }
    ] };
    yield { type: "end" };
  }
};
const session = {
  async ask(content, callbacks) {
    asks.push(content);
    const replyText = "一緒に笑おう。";
    callbacks.onTextDelta(replyText);
    return { replyText };
  }
};
const { hooks } = createStreamVenueHooks({
  nowImpl, channel, hasBody: () => body,
  memoryPlaces: { beginStream() {}, place: () => null },
  memoryRecorder: { record: async () => "not-needed", whenIdle: async () => {}, isRecording: () => false },
  openSession() {}, closeSession() {}
});
let buffer, ears;
const server = createCockpitServer({
  nowImpl, selfFireInitialEnabled: false, streamHooks: hooks,
  channelStatus: () => ({ body, connection: channel.connectionStatus() }),
  // A previous cockpit has no neutral driver but still uses the same Channel for speech.
  neutral: mode === "legacy" ? undefined : { channel, judge, hasBody: () => body, onDiagnostic: event => events.push(event) },
  commentGuard: createCommentGuard({
    judgeQuestions: async ({ input }) => ({
      latencyMs: 1,
      answers: {
        verdict: { type: "choice", choice: input === "ここが難しい" ? "ok" : "spam" },
        hijack: { type: "predicate", probability: 0 }
      }
    })
  }),
  pipelineFactory(options) {
    buffer = options.transcriptBuffer;
    ears = [options.onVadEvent];
    return { async start() {}, async dispose() {} };
  },
  experiences: { discord: {
    prepareEntrance: () => ({ ok: true, plan: {}, voiceKind: "elevenlabs" }),
    async openEntrance(_plan, venue) {
      buffer = venue.transcriptBuffer;
      const group = venue.createEars();
      ears = ["alpha", "beta"].map(key => {
        group.add(key, { async dispose() {} });
        return group.vadMouth(key);
      });
      return { ok: true, ears: group };
    },
    abortEntrance() {}, closeEntrance() {}, afterOpen() {}, foldAfterOpen() {}, busyMessage: () => "busy"
  } },
  fireOrchestratorFactory: callbacks => createFireOrchestrator({
    ...callbacks, nowImpl, session, player, channel, progressivePlayback: true,
    acquireFireResources() {
      const scene = server.venueGeneration();
      return {
        ...resolveFireChannel({ body, channel }), session, engine, player,
        ...(body && {
          speechSentencePlayback: channel.speechSentencePlayback(), speechMotionScene: scene,
          isSpeechMotionVenueActive: () => server.venueGeneration() === scene && server.streamStatus().phase === "open"
        })
      };
    },
    onTrace(trace) {
      callbacks.onTrace?.(trace);
      if (trace.event === "speech.playback.input_completed") playbackId = trace.playbackId;
      if (trace.event === "intent.motion.reply") motion = trace.kind;
    }
  })
});
const base = await server.listen(0);
async function request(path, data) {
  const response = await fetch(base + "/api/" + path, data === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(path + ": " + JSON.stringify(result));
  return result;
}

const commands = {
  state() {},
  start: experience => request("stream/start", { experience, device: "fixture", ttsEngine: "elevenlabs" }),
  stop: () => request("stream/stop", {}),
  kill: killed => request("kill", { killed }),
  append: text => buffer.append({ text, startMs: 0, endMs: 1, speakerId: "private-speaker" }),
  screen() {
    buffer.addGameScreen({ text: "城門", displayOrder: 1, startedAt: 1, lastSeenAt: 2, closedAt: 3, closeReason: "replaced" });
    for (const text of ["除外する文", "ここが難しい"]) server.ingestChatMessage({ text });
  },
  vad: ([index, type]) => ears[index]({ type }),
  tick(ms) { now += ms; mock.timers.tick(ms); },
  decide({ index, attention, focus }) {
    const pending = decisions[index];
    if (!attention) return pending.reject(new Error("fixture unavailable"));
    pending.resolve(Response.json({ answers: [
      { type: "choice", name: "neutral_attention", choice: attention },
      { type: "choice", name: "neutral_focus", choice: focus }
    ] }));
  },
  url: next => channel.setUrl(next),
  fire() {
    playbackId = fireResult = motion = null;
    void request("fire", {}).then(result => { fireResult = result; }, error => { fireResult = { error: error.message }; });
  },
  audio(type) { notify({ type, id: playbackId, atMs: now }); }
};

process.on("message", async ({ command, value }) => {
  try {
    if (command === "close") {
      await server.close();
      await channel.close();
      for (const pending of decisions) pending.reject(new Error("Fixture closed"));
      mock.timers.reset();
      process.disconnect();
      return;
    }
    await commands[command](value);
    const { neutral, stream, selfFire } = await request("state");
    process.send({ eventsUrl: base + "/api/events", neutral, stream, selfFire, events, replies, spoken, asks,
      sections, playbackId, fireResult, motion,
      connection: channel.connectionStatus(), connectionGeneration: channel.connectionGeneration(),
      judgments: decisions.map(({ input, signal }) => ({ input, aborted: signal.aborted }))
    });
  } catch (error) {
    process.send({ error: error.stack });
  }
});
