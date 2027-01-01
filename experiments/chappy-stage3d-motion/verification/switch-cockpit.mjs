// One loopback Cockpit venue, session and Channel connection. stdin: URL, then one ACK per action.
// Only fixed scenario labels, counters and checked outcomes go to the parent's JSONL recorder.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { connectChannel } from "../../../apps/soul/agent/src/channel/channel-client.mjs";
import { createLazyChannel, resolveFireChannel } from "../../../apps/soul/agent/src/channel/cockpit-channel.mjs";
import { createCockpitServer } from "../../../apps/soul/agent/src/cockpit/cockpit-server.mjs";
import { createFireOrchestrator } from "../../../apps/soul/agent/src/mind/fire-orchestrator.mjs";
import { createSpeechSentencePlayback } from "../../../apps/soul/agent/src/mind/speech-sentence-playback.mjs";
import { createFakeStreamPlayer } from "../../../apps/soul/agent/src/test-support/fake-stream-player.mjs";

const emit = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields, epochMs: Date.now() }));
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
const input = lines[Symbol.asyncIterator]();
async function readLine(ms) {
  let timer;
  try {
    const { value, done } = await Promise.race([input.next(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Input timeout")), ms);
    })]);
    assert(!done && value.length <= 4096);
    return value;
  } finally { clearTimeout(timer); }
}

async function run() {
  const url = await readLine(10000);
  assert(/^ws:\/\/127\.0\.0\.1:\d{1,5}\/channel\?token=[A-Za-z0-9_-]+$/.test(url));
  const reviewed = JSON.parse(await readFile(new URL(
    "../../../discussion/ai-cohost/experiments/motion-library-astra-63/reviewed.json", import.meta.url), "utf8"));
  const pairs = reviewed.flatMap(({ performanceId, targets, clipId }) =>
    targets.map(attentionTargetId => ({ performanceId, attentionTargetId, clipId })));
  const sorted = items => items.map(({ performanceId, attentionTargetId, clipId }) =>
    JSON.stringify([performanceId, attentionTargetId, clipId])).sort();
  assert.equal(pairs.length, 63);
  const player = createFakeStreamPlayer({ autoStart: true });
  const catalogs = [], sections = [], plays = [];
  let socket, source, current, buffer, timer, failure;
  const pending = new Map();
  // Observe the actual connection. The regular client refuses stale requests locally,
  // so inject the negative probe below directly on that same socket.
  class ObservedSocket extends WebSocket {
    constructor(endpoint) {
      assert(!socket && endpoint === url);
      super(endpoint);
      socket = this;
      this.addEventListener("message", ({ data }) => {
        try {
          const { kind, payload, replyTo, result, error } = JSON.parse(data);
          if (kind === "server.hello" || kind === "server.capabilities") {
            const { bodyRevision, speechMotions } = payload;
            assert.equal(kind, catalogs.length ? "server.capabilities" : "server.hello");
            assert(Number.isSafeInteger(bodyRevision) && bodyRevision > (catalogs.at(-1)?.bodyRevision ?? -1));
            const count = speechMotions.pairs.length;
            if (count) {
              assert.deepEqual(sorted(speechMotions.pairs), sorted(pairs));
              assert.equal(Object.keys(speechMotions.performances).length, 44);
            } else {
              assert.deepEqual(speechMotions.performances, {});
              assert.deepEqual(speechMotions.attentionTargets, {});
            }
            catalogs.push({ bodyRevision, count });
            emit(kind === "server.hello" ? "hello" : "capabilities", { bodyRevision, pairs: count });
          } else if (pending.has(replyTo)) {
            const request = pending.get(replyTo);
            pending.delete(replyTo);
            if (request.probe) {
              assert.equal(result, "rejected");
              assert.equal(error?.code, "invalidPayload");
              emit("stale", { op: request.op, bodyRevision: request.bodyRevision, result, omitted: request.bodyRevision === undefined });
            } else {
              assert.equal(result, "accepted");
              current.accepted++;
            }
          }
        } catch (error) { failure ??= error; }
      });
    }
    send(data) {
      const { kind, payload, id } = JSON.parse(data);
      if (kind === "intent.speechStream") {
        current.stream.push(payload);
        pending.set(id, payload);
      }
      super.send(data);
    }
  }
  const channel = createLazyChannel(url, {
    async connectImpl(endpoint, options) {
      source = await connectChannel(endpoint, { ...options, WebSocketImpl: ObservedSocket });
      return source;
    },
    createMotion: options => createSpeechSentencePlayback({
      ...options,
      judge: async () => ({ answers: {
        speech_sentence_performance: { type: "choice", choice: current.pair.performanceId },
        speech_sentence_attention: { type: "choice", choice: current.pair.attentionTargetId }
      } }),
      recordSection: async row => { sections.push(row); }
    })
  });
  channel.onSpeechMotionAccepted(pair => plays.push(pair));
  const session = { async ask(_, callbacks) {
    const replyText = current.switching ? "お話を続けるね。" : "あはは、面白いね。";
    callbacks.onTextDelta(replyText);
    return { replyText };
  } };
  // Keep the stream open and its timeline ahead of the playback clock during recovery.
  const engine = {
    kind: "elevenlabs", onStatus: () => () => {}, dispose() {},
    async *synthesize() {
      const turn = current;
      yield { type: "format", sampleRate: 24000, channels: 1 };
      let ms = 0;
      while (ms < turn.duration) {
        const i = ms / 200;
        yield { type: "timeline", entries: [{ timeMs: ms, vowel: "aiueo"[i % 5], s: [.9, .65, .8, .6, .85][i % 5] }] };
        yield { type: "audio", pcm: new Uint8Array(200 * 48) };
        ms += 200;
        if (ms >= 800) {
          await turn.started.promise;
          await delay(Math.max(0, turn.start + ms - 600 - Date.now()));
        }
      }
      yield { type: "timeline", entries: [{ timeMs: ms - 20, vowel: "o", s: 0 }] };
      timer = setTimeout(() => player.emit("ended", turn.id), Math.max(0, turn.start + ms - Date.now()));
      yield { type: "end" };
    }
  };
  player.onEvent(({ type, id }) => {
    if (type === "started") {
      current.id = id;
      current.start = Date.now();
      current.started.resolve();
      emit("started", { op: current.op, switching: current.switching, bodyRevision: source.bodyRevision });
    }
  });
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
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
    async function post(path, body = {}) {
      const response = await fetch(base + "/api/" + path, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        redirect: "error", signal: AbortSignal.timeout(45000)
      });
      assert(response.ok);
      return response.json();
    }
    await post("stream/start", { experience: "stream", device: "fixture", ttsEngine: "elevenlabs" });
    await channel.connect();
    const venue = server.venueGeneration();
    const definitions = () => Object.fromEntries(Object.entries(source.speechMotions.definitionArchive.definitions)
      .map(([id, entry]) => [id, entry.sha256]));
    const two = definitions();
    let three;
    assert.equal(Object.keys(two).length, 44);
    async function fire(op, switching) {
      if (failure) throw failure;
      const pair = pairs.find(p => p.performanceId === (switching ? "interest" : "shared-laughter") &&
        p.attentionTargetId === "partner");
      const before = source.bodyRevision, hash = definitions()[pair.performanceId];
      const index = sections.length, offset = catalogs.length;
      current = { op, switching, pair, started: Promise.withResolvers(), duration: switching ? 40000 : 1400,
        stream: [], accepted: 0 };
      buffer.append({ startMs: 0, endMs: 1, text: "話してください。" });
      const fired = post("fire");
      await Promise.race([current.started.promise, fired.then(() => { throw new Error("No audio"); })]);
      if (switching) {
        await delay(500);
        assert.equal(plays.length, index + 1);
        emit("action", { op, bodyRevision: before });
        assert.equal(await readLine(35000), op);
        current.duration = Math.ceil((Date.now() - current.start + 1000) / 200) * 200;
        if (failure) throw failure;
        assert(catalogs.slice(offset).some(c => c.count === 0));
        assert.equal(catalogs.at(-1).count, 63);
        assert.equal(source.bodyRevision, catalogs.at(-1).bodyRevision);
        assert.deepEqual(sorted(source.speechMotions.pairs), sorted(pairs));
        if (op === "three") {
          three = definitions();
          assert.equal(Object.keys(three).length, 44);
          for (const id of Object.keys(two)) assert.notEqual(three[id], two[id]);
        }
        assert.deepEqual(definitions(), op === "two" ? two : three);
        emit("resumed", { op, bodyRevision: source.bodyRevision, durationMs: current.duration });
        for (const [i, bodyRevision] of [before, undefined].entries()) {
          const id = "stale-" + op + "-" + i;
          const payload = { op: "begin", generation: index + 1, sectionIndex: 0, bodyRevision };
          pending.set(id, { probe: true, op, bodyRevision });
          socket.send(JSON.stringify({ v: 1, id, kind: "intent.motion", payload }));
        }
      }
      assert((await fired).fired);
      for (let i = 0; i < 100 && (pending.size || sections.length <= index); i++) await delay(20);
      if (failure) throw failure;
      assert.equal(pending.size, 0);
      assert.equal(channel.connectionGeneration(), 1);
      assert.equal(server.venueGeneration(), venue);
      assert.equal(player.stops, 0);
      assert.equal(player.opened.length, index + 1);
      assert.equal(sections.length, index + 1);
      const row = sections[index];
      assert.equal(row.bodyRevision, before);
      assert.equal(row.definition?.sha256, hash);
      assert.equal(row.definition?.clipId, pair.clipId);
      assert.equal(row.motionPlayback.result, "accepted");
      assert.deepEqual(row.motionPlayback.requests.map(r => [r.op, r.status]),
        (switching ? ["begin", "play"] : ["begin", "play", "end"]).map(name => [name, "accepted"]));
      assert.equal(plays.length, index + 1);
      assert.deepEqual(plays[index], { performanceId: pair.performanceId, attentionTargetId: pair.attentionTargetId });
      const { stream, accepted, duration } = current;
      assert.equal(accepted, stream.length);
      assert.equal(stream[0].op, "open");
      assert.equal(stream.at(-1).op, "end");
      assert(stream.every(p => p.utteranceId === current.id));
      assert(stream.slice(1, -1).every(p => p.op === "append"));
      const timeline = stream.slice(1, -1).flatMap(p => p.timeline);
      assert.equal(timeline.length, duration / 200 + 1);
      assert.equal(timeline.at(-1).timeMs, duration - 20);
      emit("section", { op, switching, generation: row.generation, bodyRevision: before, clipId: pair.clipId,
        result: "accepted", requests: row.motionPlayback.requests.length });
      emit("ended", { op, switching, durationMs: duration, accepted, connection: channel.connectionGeneration() });
    }
    for (const op of ["three", "disconnect", "crash", "two"]) {
      await fire(op, true);
      await fire(op, false);
    }
    await post("stream/stop");
  } finally {
    if (current) { current.duration = 0; current.started.resolve(); }
    clearTimeout(timer);
    await server.close();
    await channel.close();
    player.dispose();
  }
}

try {
  await run();
  emit("done", { result: "ok" });
} catch (error) {
  emit("failed", { line: Number(/switch-cockpit\.mjs:(\d+)/.exec(error.stack)?.[1]) });
  process.exitCode = 1;
} finally {
  lines.close();
  process.stdin.pause();
}
