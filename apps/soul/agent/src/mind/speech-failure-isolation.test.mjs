import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDiscordStreamPlayer } from "../discord/discord-stream-player.mjs";
import { createFakeDiscordAudio, fakeSubscribe } from "../test-support/fake-discord-audio.mjs";
import { createSessionUsageLog, speechUsageRecord } from "./session-usage-log.mjs";
import { createFireDiagnostics } from "./fire-diagnostics.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createFakeStreamPlayer } from "../test-support/fake-stream-player.mjs";
import { createFakeSpeechChannel, createFakeVoiceEngine, defaultFakeChunks } from "../test-support/fake-voice-engine.mjs";
import { createFireOrchestrator, PROGRESSIVE_CONTINUITY_INSTRUCTION, PROGRESSIVE_INTERRUPTION_NOTE } from "./fire-orchestrator.mjs";
import { createSpeechSentencePlayback } from "./speech-sentence-playback.mjs";

// 合成、再生、演技判定、記録先をすべてメモリ内で制御する。LLM は明示的に返すまで生成中。
function fixture(t, { body = true, syncFailure = false, failWhilePlaying = false } = {}) {
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 0, endMs: 1, text: "聞いてるよ。" });
  const player = createFakeStreamPlayer();
  const channel = createFakeSpeechChannel();
  const inputs = [], motions = [], records = [], visible = [], terminals = [], controls = [], enqueued = [];
  const speech = [];
  const fail = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const engine = createFakeVoiceEngine({
    kind: "elevenlabs",
    synthesizeImpl(text) {
      if (syncFailure) throw new Error("非公開の詳細");
      return (async function* () {
        if (text === "失敗。") {
          if (failWhilePlaying) yield* defaultFakeChunks(text).slice(0, -1);
          await fail.promise;
        }
        yield* defaultFakeChunks(text);
      })();
    }
  });
  channel.sendMotion = async ({ op, generation, sectionIndex }) => {
    motions.push([generation, sectionIndex, op]);
    return { result: "accepted" };
  };
  const motion = createSpeechSentencePlayback({
    channel,
    getCatalog: () => ({
      performances: { nod: "うなずく", wave: "手を振る" },
      attentionTargets: { partner: "相手" },
      pairs: ["nod", "wave"].map((performanceId) => ({ performanceId, attentionTargetId: "partner" }))
    }),
    async judge({ input }) {
      const id = JSON.parse(input).sentence === "二。" ? "wave" : "nod";
      return { answers: {
        speech_sentence_performance: { type: "choice", choice: id },
        speech_sentence_attention: { type: "choice", choice: "partner" }
      } };
    },
    async recordSection(record) { records.push(record); }
  });
  let append;
  let middle = "";
  const first = syncFailure ? "失敗。後続。" : failWhilePlaying ? "一。失敗。後続。" : "一👋🏻。二。失敗。後続。";
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, channel, player, engine, body, progressivePlayback: true,
    acquireFireResources: () => ({ speechSentencePlayback: motion }),
    session: {
      async ask(input, { onTextDelta }) {
        inputs.push(input);
        if (inputs.length > 1) {
          onTextDelta("次。");
          return { replyText: "次。" };
        }
        append = (text) => { middle += text; onTextDelta(text); };
        onTextDelta(first);
        const tail = await finish.promise;
        onTextDelta(tail);
        return { replyText: first + middle + tail };
      }
    },
    onProgressiveSentence: ({ text }) => enqueued.push(text),
    onProgressiveTerminal: (outcome) => terminals.push(outcome),
    onSpeechRecord: (record) => speech.push(record),
    onSoulTranscript: ({ text }) => visible.push(text),
    onLocalTaskRequest: ({ request }) => controls.push(request)
  });
  t.after(() => orch.dispose());
  const firing = orch.fire();
  const history = () => buffer.all().filter((row) => row.speaker === "soul").map((row) => row.text);
  return { orch, player, channel, engine, inputs, motions, records, visible, terminals, controls, history, enqueued, speech,
    firing, fail, finish, append: (text) => append(text) };
}

for (const body of [false, true]) {
  test(`第1文が同期に失敗した直後と遅れて届く文は、合成も演技も準備しない（体あり=${body}）`, async (t) => {
    const f = fixture(t, { body, syncFailure: true });
    await tick();
    f.finish.resolve("遅着。<local_task 調べる>");
    const result = await f.firing;
    assert.equal(result.reason, "error");
    assert.equal(result.message, "progressive speech delivery failed (prepare-failed).");
    assert.deepEqual(f.controls, ["調べる"]);
    assert.deepEqual(f.engine.requests.map(({ text }) => text), ["失敗。"]);
    assert.deepEqual(f.enqueued, ["失敗。"]);
    assert.deepEqual(f.history(), []);
    assert.deepEqual(f.player.calls, []);
    assert.deepEqual(f.motions, []);
    assert.deepEqual(f.records.map((r) => r.sectionIndex), body ? [0] : []);
    assert.deepEqual(f.terminals[0].synthesisFailure, { index: 0, code: "voice_synthesis_failed" });
  });
}

test("同じ演技を続けている第2文自身の合成失敗で、口と継続中の演技を解除する", async (t) => {
  const f = fixture(t, { failWhilePlaying: true });
  f.finish.resolve("");
  await tick();
  f.player.emitFor("started", 0);
  await tick();
  f.player.emitFor("ended", 0);
  await tick();
  f.player.emitFor("started", 1);
  await tick();
  assert.deepEqual(f.motions, [[1, 0, "begin"], [1, 0, "play"], [1, 0, "end"]]);
  f.fail.reject(new Error("合成失敗"));
  const result = await f.firing;
  assert.equal(result.reason, "progressive-delivery-failed");
  assert.deepEqual(f.history(), ["一。\n" + PROGRESSIVE_INTERRUPTION_NOTE]);
  assert.equal(f.player.stops, 1);
  assert.equal(f.channel.ops().at(-1), "set");
  assert.deepEqual(f.motions.slice(3), [[1, 0, "cancel"]]);
});

for (const [action, cause] of [
  ["完走", "prepare-failed"], ["kill", "killed"], ["割り込み", "barge-in"], ["場の終了", "disposed"],
  ["LLM故障", "llm-failed"], ["再生器故障", "error"]
]) {
  test(`第3文の合成失敗後、先行文を待つ間の${action}と後始末`, { timeout: 5000 }, async (t) => {
    const f = fixture(t);
    await tick();
    f.player.emitFor("started", 0);
    await tick();
    f.fail.reject(Object.assign(new Error("非公開の詳細"), { code: "tts_test_failure" }));
    await tick();
    assert.equal(f.player.stops, 0);
    assert.deepEqual(f.motions, [[1, 0, "begin"], [1, 0, "play"]]);
    assert.deepEqual(f.terminals, []);
    f.append("遅い。");
    assert.deepEqual(f.enqueued, ["一👋🏻。", "二。", "失敗。", "後続。"]);
    // 明示停止と再生器故障は LLM が返った後の delivery.finish() 待ちに割り込ませる。
    const tail = "さらに遅い。<local_task 調べる>";
    const waitingForPlayback = action !== "LLM故障" && action !== "完走";
    if (waitingForPlayback) f.finish.resolve(tail);
    f.player.emitFor("ended", 0);
    await tick();
    f.player.emitFor("started", 1);
    await tick();
    assert.deepEqual(f.history(), []);
    if (action === "完走") f.player.emitFor("ended", 1);
    if (action === "kill") { await f.orch.kill(); f.orch.revive(); }
    if (action === "割り込み") assert.equal((await f.orch.interrupt()).interrupted, true);
    if (action === "場の終了") f.orch.dispose();
    if (action === "再生器故障") f.player.emitFor("error", 1);
    if (action === "LLM故障") f.finish.reject(new Error("生成失敗"));
    await tick();
    f.player.emitFor("ended", 1);
    if (action === "完走") f.finish.resolve(tail);
    const result = await f.firing;
    const natural = action === "完走";
    const played = natural ? "一👋🏻。二。" : "一👋🏻。";
    assert.equal(f.orch.getState(), "idle");
    assert.equal(f.terminals.length, 1);
    assert.equal(f.terminals[0].terminalCause, cause);
    if (waitingForPlayback) assert.equal(f.terminals[0].llmCompleted, true);
    assert.deepEqual(f.terminals[0].synthesisFailure, { index: 2, code: "tts_test_failure" });
    assert.equal(f.speech.length, 1);
    assert.equal(f.speech[0].terminalCause, cause);
    assert.equal(f.speech[0].failedSectionIndex, 2);
    assert.equal(f.speech[0].failureCode, "voice_synthesis_failed");
    assert.equal(f.speech[0].playbackFailedSectionIndex, action === "再生器故障" ? 1 : null);
    assert.equal(f.speech[0].playbackFailureCode, action === "再生器故障" ? "player_error" : null);
    assert.equal(f.speech[0].completedSentenceCount, natural ? 2 : 1);
    assert.equal(f.terminals[0].playedChars, natural ? 4 : 2);
    assert.equal(f.terminals[0].completedSentenceCount, natural ? 2 : 1);
    assert.deepEqual(f.history(), [played + "\n" + PROGRESSIVE_INTERRUPTION_NOTE]);
    assert.deepEqual(f.visible, f.history());
    assert.equal(f.player.stops, natural ? 0 : 1);
    assert.equal(f.player.listenerCount(), 0);
    assert.equal(f.channel.ops().filter((op) => op === "set").length, natural ? 0 : 1);
    assert.deepEqual(f.engine.requests.map(({ text }) => text), ["一。", "二。", "失敗。", "後続。"]);
    assert.ok(f.engine.requests.every(({ signal }) => signal.aborted));
    assert.deepEqual(f.motions, [[1, 0, "begin"], [1, 0, "play"], [1, 0, "end"],
      [1, 1, "begin"], [1, 1, "play"], [1, 1, natural ? "end" : "cancel"]]);
    assert.deepEqual(f.records.sort((a, b) => a.sectionIndex - b.sectionIndex).map((record) =>
      [record.sectionIndex, record.audioPlayback.ranges[0].state, record.interrupted]),
    [[0, "completed", false], [1, natural ? "completed" : "started-incomplete", !natural],
      [2, "not-started", true], [3, "not-started", true]]);
    if (natural) {
      assert.equal(result.reason, "progressive-delivery-failed");
      assert.deepEqual(f.controls, ["調べる"]);
    }
    if (action === "場の終了") {
      assert.equal((await f.orch.fire()).reason, "disposed");
      return;
    }
    const next = f.orch.fire();
    await tick();
    assert.ok(f.inputs[1].includes(PROGRESSIVE_CONTINUITY_INSTRUCTION));
    f.player.emitFor("ended", 1);
    f.player.emitFor("started", 2);
    f.player.emitFor("ended", 2);
    assert.equal((await next).replyText, "次。");
    assert.equal(f.terminals[1].synthesisFailure, null);
    assert.deepEqual(f.history(), [played + "\n" + PROGRESSIVE_INTERRUPTION_NOTE, "次。"]);
  });
}

for (const discord of [false, true]) for (const kind of ["aivis", "elevenlabs"]) {
  for (const device of ["器なし", "口のみ", "演技対応"]) for (const completed of [0, 1, 2]) {
    test(`${discord ? "Discord" : "配信"} ${kind} ${device} 完了${completed}/2文の表示・口・演技・診断`, { timeout: 5000 }, async (t) => {
      const body = device !== "器なし";
      const audio = createFakeDiscordAudio();
      const player = discord ? createDiscordStreamPlayer({
        voice: audio, connection: { state: { status: "ready" }, subscribe(p) { return fakeSubscribe(this, p); } }
      }) : createFakeStreamPlayer();
      t.after(() => player.dispose());
      const channel = createFakeSpeechChannel();
      const buffer = createTranscriptBuffer();
      buffer.append({ startMs: 0, endMs: 1, text: "こんにちは。" });
      const notices = [], sections = [], moves = [], visible = [], playerEvents = [];
      player.onEvent(({ type }) => playerEvents.push(type));
      channel.sendMotion = async ({ op, sectionIndex }) => {
        moves.push([sectionIndex, op]);
        return { result: "accepted" };
      };
      const motion = createSpeechSentencePlayback({
        channel,
        getCatalog: () => device === "演技対応" ? {
          performances: { nod: "頷く", wave: "手を振る" }, attentionTargets: { partner: "相手" },
          pairs: ["nod", "wave"].map((performanceId) => ({ performanceId, attentionTargetId: "partner" }))
        } : null,
        async judge({ input }) {
          return { answers: {
            speech_sentence_performance: { type: "choice", choice: JSON.parse(input).sentence === "二。" ? "wave" : "nod" },
            speech_sentence_attention: { type: "choice", choice: "partner" }
          } };
        },
        async recordSection(section) { sections.push(section); }
      });
      const code = kind === "aivis" ? "tts_synthesis_failed" : "elevenlabs_tts_server_error";
      const engine = createFakeVoiceEngine({ kind, chunksFor(text, index) {
        if (index === completed) throw Object.assign(new Error("非公開の詳細"), { code });
        return defaultFakeChunks(text);
      } });
      const replyText = "一👋。二。";
      const orch = createFireOrchestrator({
        getBuffer: () => buffer, channel, player, engine, body, progressivePlayback: true,
        acquireFireResources: () => ({ speechSentencePlayback: motion, speechMotionScene: 8 }),
        session: { async ask(_, { onTextDelta }) { onTextDelta(replyText); return { replyText }; } },
        onSpeechRecord: (record) => notices.push(record),
        onSoulTranscript: ({ text }) => visible.push(text)
      });
      t.after(() => orch.dispose());
      const firing = orch.fire();
      await tick();
      if (discord) {
        for (let n = 0; n < 60 && !notices.length; n++) { audio.step(1); await tick(); }
      } else {
        for (let n = 0; n < completed; n++) {
          player.emitFor("started", n);
          await tick();
          player.emitFor("ended", n);
          await tick();
        }
      }
      const result = await firing;
      await tick();
      assert.equal(result.fired, completed === 2);
      assert.deepEqual(visible, [[], ["一👋。\n" + PROGRESSIVE_INTERRUPTION_NOTE], [replyText]][completed]);
      assert.deepEqual(buffer.all().filter((r) => r.speaker === "soul").map((r) => r.text), visible);
      const indices = Array.from({ length: completed }, (_, i) => i);
      assert.deepEqual(playerEvents, indices.flatMap(() => ["started", "ended"]));
      assert.deepEqual(channel.ops(), body ? indices.flatMap(() => ["open", "append", "end"]) : []);
      const withSections = body && kind === "elevenlabs";
      assert.deepEqual(moves, withSections && device === "演技対応"
        ? indices.flatMap((i) => [[i, "begin"], [i, "play"], [i, "end"]]) : []);
      assert.equal(notices.length, 1);
      const [record] = notices;
      assert.match(record.sceneId, /:8$/);
      assert.deepEqual(record, {
        type: "speech", sceneId: record.sceneId, utteranceId: "fire-1", fireId: 1, voiceEngine: kind,
        failureCode: completed < 2 ? code : null, failedSectionIndex: completed < 2 ? completed : null,
        playbackFailedSectionIndex: null, playbackFailureCode: null,
        terminalCause: completed < 2 ? "prepare-failed" : "completed",
        completedSentenceCount: completed, playedChars: completed * 2, skippedEmojiOnly: 0
      });
      assert.equal(sections.length, withSections ? Math.min(completed + 1, 2) : 0);
      if (withSections && completed < 2) {
        assert.equal(sections.filter((s) => s.sceneId === record.sceneId && s.utteranceId === record.utteranceId &&
          s.sectionIndex === record.failedSectionIndex && s.audioPlayback.ranges[0].state === "not-started").length, 1);
      }
    });
  }
}

test("通常診断5回を過ぎても一括・逐次の合成失敗と絵文字の正常スキップを本文なしで追える", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "soul-speech-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = createSessionUsageLog({ dir, nowImpl: () => 123456 });
  const detail = createFireDiagnostics({ dir });
  const paths = [];
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 0, endMs: 1, text: "非公開の話題" });
  let brain = "claude", replyText = "非公開の返答。";
  const traces = [];
  const engine = createFakeVoiceEngine({ kind: "aivis", chunksFor(text, index) {
    if (index < 2) throw Object.assign(new Error("非公開のエラー"), {
      name: "PrivateName123", code: "PrivateKey123", diagnosticStage: "PrivateStage123"
    });
    return defaultFakeChunks(text);
  } });
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, engine, body: false, progressivePlayback: true,
    player: createFakeStreamPlayer({ autoStart: true, autoEnd: true }),
    acquireFireResources: () => ({ configuration: { brain } }),
    session: { async ask(_, { onTextDelta }) {
      if (brain === "codex") onTextDelta(replyText);
      return { replyText };
    } },
    onSpeechRecord: (record) => log.append(record),
    onFire: ({ accepted }) => { if (accepted && paths.length < 4) paths.push(detail.begin().path); },
    onTrace(trace) {
      traces.push(trace);
      const { event, ...fields } = trace;
      if (event === "fire.failed") detail.fail(fields.stage, { name: fields.failureName, code: fields.failureCode });
      else if (event === "fire.completed") detail.finish();
      else detail.record(event, fields);
    }
  });
  t.after(() => orch.dispose());
  assert.equal((await orch.fire()).reason, "error");
  replyText = "👋";
  assert.equal((await orch.fire()).reason, "intentional-silence");
  brain = "codex";
  assert.equal((await orch.fire()).reason, "intentional-silence");
  replyText = "非公開の返答。";
  assert.equal((await orch.fire()).reason, "error");
  replyText += " 👋";
  for (let i = 0; i < 7; i++) assert.equal((await orch.fire()).fired, true);
  await log.flush();
  await detail.flush();
  for (const path of [paths[0], paths[3]]) {
    const lines = await readFile(path, "utf8");
    assert.match(lines, /voice\.synthesis\.failed/);
    assert.match(lines, /speech\.job\.terminal/);
    assert.match(lines, /fire\.failed/);
    assert.doesNotMatch(lines, /Private(Name|Key|Stage)123|非公開/);
  }
  const raw = await readFile(log.path, "utf8");
  assert.doesNotMatch(raw, /非公開|PrivateKey123|👋|pcm|timeline/);
  assert.doesNotMatch(JSON.stringify(traces), /Private(Name|Key|Stage)123|非公開のエラー/);
  for (const event of ["voice.synthesis.failed", "speech.job.terminal"]) {
    assert.equal(traces.filter((r) => r.event === event && r.failureCode === "voice_synthesis_failed").length, 2);
  }
  const rows = raw.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(rows.length, 11);
  assert.ok(rows.every((row, i) => row.wallTimeMs === 123456 && row.fireId === i + 1 &&
    row.utteranceId === `fire-${i + 1}` && row.sceneId === rows[0].sceneId && row.voiceEngine === "aivis"));
  assert.deepEqual(rows.filter((r) => r.failureCode).map((r) => [r.fireId, r.failedSectionIndex, r.failureCode]),
    [[1, 0, "voice_synthesis_failed"], [4, 0, "voice_synthesis_failed"]]);
  assert.deepEqual(rows.map((r) => r.skippedEmojiOnly), [0, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(rows.map((r) => r.completedSentenceCount), [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1]);
});

test("外部値を保存せず、診断の書き込みが投げても次の会話まで継続する", async (t) => {
  const secret = "PrivateKey123";
  const record = speechUsageRecord({ sceneId: secret, utteranceId: secret, voiceEngine: secret,
    outcome: { terminalCause: secret, synthesisFailure: { code: secret, index: 1 },
      playbackFailure: { code: secret, index: 0 }, playedText: secret } });
  assert.ok(!JSON.stringify(record).includes(secret));
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 0, endMs: 1, text: "こんにちは。" });
  let attempts = 0;
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, engine: createFakeVoiceEngine({ kind: "aivis" }), body: false, progressivePlayback: true,
    player: createFakeStreamPlayer({ autoStart: true, autoEnd: true }),
    session: { async ask(_, { onTextDelta }) { onTextDelta("返答。"); return { replyText: "返答。" }; } },
    onSpeechRecord() {
      if (++attempts === 1) throw new Error("記録不可");
      return Promise.reject(new Error("非同期の記録失敗"));
    }
  });
  t.after(() => orch.dispose());
  assert.equal((await orch.fire()).fired, true);
  assert.equal((await orch.fire()).fired, true);
  assert.equal(attempts, 2);
});

test("差分のない一括返答を文に分けて合成するときも、空の列を含めず1行で記録する", async (t) => {
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 0, endMs: 1, text: "こんにちは。" });
  const speech = [], sections = [];
  const channel = createFakeSpeechChannel();
  const motion = createSpeechSentencePlayback({
    channel, getCatalog: () => null, async recordSection(section) { sections.push(section); }
  });
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, channel, body: true, progressivePlayback: true,
    engine: createFakeVoiceEngine({ kind: "elevenlabs", chunksFor(text, index) {
      if (index === 1) throw Object.assign(new Error("失敗"), { code: "elevenlabs_tts_disconnected" });
      return defaultFakeChunks(text);
    } }),
    player: createFakeStreamPlayer({ autoStart: true, autoEnd: true }),
    acquireFireResources: () => ({ speechSentencePlayback: motion }),
    session: { async ask() { return { replyText: "一。二。" }; } },
    onSpeechRecord(record) { speech.push(record); }
  });
  t.after(() => orch.dispose());
  assert.equal((await orch.fire()).reason, "progressive-delivery-failed");
  await tick();
  assert.equal(speech.length, 1);
  assert.equal(speech[0].completedSentenceCount, 1);
  assert.equal(speech[0].failedSectionIndex, 1);
  assert.equal(speech[0].failureCode, "elevenlabs_tts_disconnected");
  assert.equal(sections.find((r) => r.sectionIndex === 1).utteranceId, speech[0].utteranceId);
});

for (const [index, code] of [[0, "player_error"], [1, "player_error"], [0, "speech_rejected"]]) {
  test(`合成成功後の障害を区別する 第${index + 1}文 ${code}`, async (t) => {
    const buffer = createTranscriptBuffer();
    buffer.append({ startMs: 0, endMs: 1, text: "こんにちは。" });
    const speech = [];
    const player = createFakeStreamPlayer();
    const channel = createFakeSpeechChannel({
      reply: (op) => op === "open" && code === "speech_rejected" ? { result: "rejected" } : undefined
    });
    const orch = createFireOrchestrator({
      getBuffer: () => buffer, channel, player, body: true, progressivePlayback: true,
      engine: createFakeVoiceEngine({ kind: "elevenlabs" }),
      session: { async ask(_, { onTextDelta }) { onTextDelta("一。二。"); return { replyText: "一。二。" }; } },
      onSpeechRecord(record) { speech.push(record); }
    });
    t.after(() => orch.dispose());
    const firing = orch.fire();
    await tick();
    if (code === "player_error") {
      for (let i = 0; i <= index; i++) {
        player.emitFor("started", i);
        player.emitFor(i === index ? "error" : "ended", i);
        await tick();
      }
    }
    await firing;
    assert.equal(speech.length, 1);
    assert.equal(speech[0].failedSectionIndex, null);
    assert.equal(speech[0].failureCode, null);
    assert.equal(speech[0].playbackFailedSectionIndex, index);
    assert.equal(speech[0].playbackFailureCode, code);
    assert.equal(speech[0].completedSentenceCount, index);
  });
}
