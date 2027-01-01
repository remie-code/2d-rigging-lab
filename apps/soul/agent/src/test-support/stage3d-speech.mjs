import { setTimeout as wait } from "node:timers/promises";
import { createLazyChannel, resolveFireChannel } from "../channel/cockpit-channel.mjs";
import { createCockpitServer } from "../cockpit/cockpit-server.mjs";
import { createDiscordStreamPlayer } from "../discord/discord-stream-player.mjs";
import { createFireOrchestrator } from "../mind/fire-orchestrator.mjs";
import { createSpeechSentencePlayback } from "../mind/speech-sentence-playback.mjs";
import { createFakeDiscordAudio, fakeSubscribe } from "./fake-discord-audio.mjs";
import { createFakeStreamPlayer } from "./fake-stream-player.mjs";

const durationMs = 2400;
const timeline = [
  { timeMs: 0, vowel: "a", s: 0.95 }, { timeMs: 340, vowel: "i", s: 0.55 },
  { timeMs: 720, vowel: "u", s: 0.8 }, { timeMs: 1100, vowel: "u", s: 0 },
  { timeMs: 1350, vowel: "e", s: 0.65 }, { timeMs: 1720, vowel: "o", s: 0.9 },
  { timeMs: 2100, vowel: "o", s: 0 }, { timeMs: 2300, vowel: "o", s: 0 }
];
const engine = {
  kind: "elevenlabs",
  onStatus: () => () => {}, dispose() {},
  async *synthesize() {
    yield { type: "format", sampleRate: 24000, channels: 1 };
    yield { type: "timeline", entries: timeline };
    yield { type: "audio", pcm: new Uint8Array(24000 * 2 * durationMs / 1000) };
    yield { type: "end" };
  }
};

// Real Cockpit HTTP, Fire, sentence delivery, stream protocol and optional Discord
// conversion. No model, TTS service, audio device, microphone or Discord client.
export async function runStage3dSpeech(url, venue, scenario, emit, { judge } = {}) {
  const target = new URL(url);
  if (target.protocol !== "ws:" || target.hostname !== "127.0.0.1" || !target.port ||
      target.username || target.password || target.pathname !== "/channel" || target.hash ||
      !target.searchParams.get("token") || target.searchParams.size !== 1 ||
      !["stream", "discord"].includes(venue) || !["normal", "interrupt", "kill", "all"].includes(scenario)) {
    throw new Error("Expected a loopback Player Channel and a speech scenario.");
  }
  const epochMs = Date.now();
  const start = performance.now();
  const log = (event, fields = {}) => emit({ event, venue, atMs: Math.round(performance.now() - start), ...fields });
  log("start", { epochMs, scenario, durationMs, timeline });
  let current, orchestrator, buffer, replyText, started;
  const requests = new Map();
  const accepted = [];
  const channel = createLazyChannel(target.href, {
    onTrace(event, fields) {
      const { requestId, kind, op, result } = fields;
      if (kind !== "intent.speechStream" && kind !== "intent.set") return;
      if (event === "channel.request.send") {
        const entry = { ...current, requestId, kind, op: op ?? "set" };
        requests.set(requestId, entry);
        log("request", entry);
      } else if (event === "channel.request.reply") {
        const entry = requests.get(requestId);
        if (result === "accepted") accepted.push(entry.op);
        log("reply", { ...entry, result });
      }
    },
    createMotion: options => createSpeechSentencePlayback({
      ...options, recordSection: async () => {},
      judge: judge ?? (async () => ({ answers: {
        speech_sentence_performance: { type: "choice", choice: "none" },
        speech_sentence_attention: { type: "choice", choice: "unknown" }
      } }))
    })
  });
  const audio = venue === "discord" ? createFakeDiscordAudio() : null;
  const player = audio ? createDiscordStreamPlayer({
    voice: audio, connection: { state: { status: "ready" }, subscribe(p) { return fakeSubscribe(this, p); } }
  }) : createFakeStreamPlayer({ autoStart: true });
  // Advance 20ms Discord frames against the monotonic clock, even on coarse Windows timers.
  let frames = 0;
  const clock = audio && setInterval(() => {
    const due = Math.floor((performance.now() - start) / 20);
    audio.step(due - frames);
    frames = due;
  }, 20);
  let endTimer;
  player.onEvent(({ type, id }) => {
    log("player", { ...current, op: type, playbackId: id });
    if (type === "started") {
      started.resolve();
      if (!audio) endTimer = setTimeout(() => player.emit("ended", id), durationMs);
    } else if (type === "stopped") clearTimeout(endTimer);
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
    experiences: { discord: {
      prepareEntrance: () => ({ ok: true, plan: {}, voiceKind: "elevenlabs" }),
      async openEntrance(_plan, context) {
        buffer = context.transcriptBuffer;
        const ears = context.createEars();
        ears.add("fixture", { async dispose() {} });
        return { ok: true, ears };
      },
      abortEntrance() {}, closeEntrance() {}, afterOpen() {}, foldAfterOpen() {}, busyMessage: () => "busy"
    } },
    fireOrchestratorFactory(callbacks) {
      orchestrator = createFireOrchestrator({
        ...callbacks, session, player, channel, progressivePlayback: true,
        acquireFireResources() {
          const scene = server.venueGeneration();
          return { ...resolveFireChannel({ body: true, channel }), session, engine, player,
            speechSentencePlayback: channel.speechSentencePlayback(), speechMotionScene: scene,
            isSpeechMotionVenueActive: () => server.venueGeneration() === scene && server.streamStatus().phase === "open" };
        },
        onTrace(trace) {
          callbacks.onTrace?.(trace);
          if (trace.event !== "speech.playback.activating") return;
          const [, generation, number] = /^fire-(\d+):sentence-(\d+)$/.exec(trace.jobId);
          current = { generation: Number(generation), sectionIndex: Number(number) - 1, playbackId: trace.playbackId };
          log("sentence", current);
        }
      });
      return orchestrator;
    }
  });
  try {
    const base = await server.listen(0);
    async function post(path, body = {}) {
      const response = await fetch(base + "/api/" + path, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        redirect: "error", signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error("Cockpit rejected " + path);
      return response.json();
    }
    await post("stream/start", { experience: venue, device: "fixture", ttsEngine: "elevenlabs" });
    async function fire(mode) {
      const stop = mode === "interrupt" || mode === "kill";
      replyText = mode === "retry" ? "もう一度話します。" : "あいうえお。もう一文話します。";
      buffer.append({ startMs: 0, endMs: 1, text: "話してください。" });
      started = Promise.withResolvers();
      accepted.length = 0;
      const result = post("fire");
      if (stop) {
        await Promise.race([started.promise, result.then(() => { throw new Error("No playback"); })]);
        await wait(1000);
        log("control", { ...current, op: mode });
        const interrupted = mode === "kill" ? (await post("kill", { killed: true })).killed
          : (await orchestrator.interrupt()).interrupted;
        log("control-result", { ...current, op: mode, result: interrupted });
        if (!interrupted) throw new Error("Interruption failed");
      }
      const outcome = await result;
      log("fire", { ...current, op: mode, result: outcome.fired, reason: outcome.reason });
      const expected = mode === "normal" ? "open,append,end,open,append,end"
        : stop ? "open,append,end,set" : "open,append,end";
      if (accepted.join() !== expected || outcome.fired !== !stop) throw new Error("Unexpected speech outcome");
      if (mode === "kill") await post("kill", { killed: false });
    }
    for (const mode of scenario === "all" ? ["normal", "interrupt", "kill"] : [scenario]) {
      await fire(mode);
      if (mode !== "normal") {
        await wait(600); // Observe the 400ms mouth release before speaking again.
        await fire("retry");
      }
    }
    await post("stream/stop");
    log("done", { result: "ok" });
  } finally {
    clearInterval(clock);
    clearTimeout(endTimer);
    await server.close();
    await channel.close();
    player.dispose();
  }
}
