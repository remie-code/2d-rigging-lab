import test from "node:test";
import assert from "node:assert/strict";

import { createDirectAudioHistory } from "../ears/direct-audio-history.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { wavDurationSec } from "../voice/wav-duration.mjs";
import { createFireOrchestrator } from "./fire-orchestrator.mjs";

const sampleRate = 1_000;
const pcm = (ms, value = 1) => Buffer.alloc(ms * 2, value);

function setup({ ask, continuous = true, maxDurationMs, getInput, ...options } = {}) {
  let now = 0;
  let generation = 0;
  const source = createDirectAudioHistory({ sampleRate, continuous, now: () => now });
  source.configure({ enabled: true, maxDurationMs });
  const newBuffer = () => {
    const buffer = createTranscriptBuffer();
    buffer.append({ startMs: 0, endMs: 100, text: "文字起こし" });
    return buffer;
  };
  let buffer = newBuffer();
  const calls = [];
  const traces = [];
  const errors = [];
  const session = {
    async ask(content, opts) {
      calls.push({ content, opts });
      return ask ? await ask(content, opts) : accept(opts);
    }
  };
  const fire = createFireOrchestrator({
    session,
    getBuffer: () => buffer,
    getDirectAudioInput: getInput ?? (() => {
      const acceptedGeneration = generation;
      return { source, isCurrent: () => acceptedGeneration === generation };
    }),
    body: false,
    onTrace: (trace) => traces.push(trace),
    onDiagnostic: (error) => errors.push(error),
    acquireFireResources: () => ({ session, configuration: { serviceTier: "priority" } }),
    ...options
  });
  return {
    fire, source, calls, traces, errors,
    get buffer() { return buffer; },
    push(ms, value) { now += ms; source.pushStream(pcm(ms, value)); },
    pushAt(end, ms, id, name) { now = end; source.pushSpeaker(pcm(ms), id, name); },
    changeVenue() { buffer = newBuffer(); },
    changeVc() { generation += 1; source.reset(); },
    restartAudio() {
      generation += 1;
      source.configure({ enabled: false });
      source.configure({ enabled: true });
    },
    get input() { return traces.filter(({ event }) => event === "llm.audio.input"); },
    get outcomes() { return traces.filter(({ event }) => event === "llm.audio.outcome").map(({ status }) => status); }
  };
}

function accept(opts, fallback = null, replyText = "") {
  const audioInput = opts.audioClips ? {
    status: fallback ?? (opts.isAudioInputCurrent() ? "sent" : "invalidated"),
    clipCount: fallback || !opts.isAudioInputCurrent() ? 0 : opts.audioClips.length
  } : undefined;
  opts.onTurnStarted?.({ serviceTier: "priority", audioInput });
  return { replyText, audioInput, serviceTier: "priority" };
}

test("直感単独は音声を消費せず、次の通常応答に合流したときは画像と音声を一緒に渡す", async () => {
  const h = setup({ ask: (_, opts) => accept(opts, null, "<silent>") });
  const intuition = { frames: [{ tick: 0, jpegBase64: "AAAA", width: 1, height: 1, capturedAtMs: 10, offsetMs: 0 }],
    isCurrent: () => true };
  h.push(1000);
  try {
    await h.fire.fire({ intuition, intuitionOnly: true, canSpeakForIntuition: () => false });
    assert.equal("audioClips" in h.calls[0].opts, false);
    assert.equal(h.source.snapshot().segments.length, 1);
    await h.fire.fire({ intuition, vision: "preferred" });
    assert.equal(h.calls[1].content[0].type, "image");
    assert.equal(h.calls[1].opts.audioClips.length, 1);
    assert.equal(wavDurationSec(h.calls[1].opts.audioClips[0].wav), 1);
    assert.deepEqual(h.outcomes, ["acknowledged"]);
    assert.equal(h.source.snapshot().segments.length, 0);
  } finally { h.fire.dispose(); }
});

test("手動と自発 Fire の差分が2分の連続音声を含み、新着は次の Fire へ進む", { timeout: 5000 }, async () => {
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  const latencies = [];
  const h = setup({
    onLatency: (row) => latencies.push(row),
    async ask(_content, opts) {
      const result = accept(opts);
      waiting.resolve();
      await release.promise;
      return result;
    }
  });
  h.push(2_000, 9);
  h.push(118_000, 0);
  const first = h.fire.fire();
  await waiting.promise;
  assert.equal(h.input[0].seconds, 120);
  assert.equal(h.source.snapshot().segments.length, 1, "受理だけでは進めない");
  const [clip] = h.calls[0].opts.audioClips;
  assert.equal(clip.wav[44], 9);
  assert.equal(wavDurationSec(clip.wav), 120);
  assert.match(h.calls[0].content, /文字起こし/);
  assert.equal(h.calls[0].opts.serviceTier, "priority");
  h.push(3_000, 7);
  release.resolve();
  const firstResult = await first;
  assert.deepEqual(h.outcomes, ["acknowledged"]);
  assert.equal(latencies[0].serviceTier, "priority");
  assert.equal(h.source.snapshot().segments[0].pcm[0], 7);
  const secondResult = await h.fire.fire({ cause: { type: "turn-end" } });
  assert.equal(h.input[1].seconds, 3);
  assert.equal(h.source.snapshot().segments.length, 0);
  const thirdResult = await h.fire.fire();
  assert.equal(h.input[2].status, "empty");
  assert.equal("audioClips" in h.calls[2].opts, false);
  assert.deepEqual(h.input.map(({ fireId }) => fireId), [
    firstResult.fireId, secondResult.fireId, thirdResult.fireId
  ]);
  assert.deepEqual(
    h.traces.filter(({ event }) => event === "llm.audio.outcome").map(({ fireId }) => fireId),
    [firstResult.fireId, secondResult.fireId]
  );
  assert.ok(h.input.every(({ fireId }) => Number.isInteger(fireId)));
});

test("保持上限を超えると新しいPCMだけを渡す", { timeout: 5000 }, async () => {
  const h = setup({ maxDurationMs: 180_000 });
  h.push(5_000, 9);
  h.push(180_000, 1);
  await h.fire.fire();
  const { status, seconds, retentionLimited } = h.input[0];
  assert.deepEqual({ status, seconds, retentionLimited }, { status: "sent", seconds: 180, retentionLimited: true });
  assert.equal(h.calls[0].opts.audioClips[0].wav[44], 1);
});

test("Discord の重なりと話者順を共通時刻で渡し、画像と OCR を同じ Fire に残す", { timeout: 5000 }, async () => {
  const h = setup({
    continuous: false,
    getVisionTarget: () => "ゲーム",
    captureImpl: async () => ({ jpegBase64: "AAAA", width: 1, height: 1, elapsedMs: 1 })
  });
  h.pushAt(4_000, 4_000, "private-a", "話者A");
  h.pushAt(5_000, 3_000, "private-b", "話者B");
  h.source.breakSpeaker("private-a");
  h.pushAt(6_000, 1_000, "private-a", "話者A");
  const now = Date.now();
  h.buffer.addGameScreen({ text: "OCRの文字", displayOrder: 0, startedAt: now, lastSeenAt: now, closedAt: now, closeReason: "replaced" });
  const result = await h.fire.fire({ vision: "preferred", cause: { type: "turn-end" } });
  const [{ content, opts }] = h.calls;
  assert.equal(content[0].type, "image");
  assert.match(JSON.stringify(content), /OCRの文字/);
  assert.match(JSON.stringify(content), /文字起こし/);
  assert.deepEqual(opts.audioClips.map(({ label }) => label), [
    '音声 | Discord 話者 1（"話者A"） | 共通時刻 +0.000〜+4.000 秒',
    '音声 | Discord 話者 2（"話者B"） | 共通時刻 +2.000〜+5.000 秒',
    '音声 | Discord 話者 1（"話者A"） | 共通時刻 +5.000〜+6.000 秒'
  ]);
  assert.deepEqual(opts.audioClips.map(({ wav }) => wavDurationSec(wav)), [4, 3, 1]);
  assert.deepEqual(h.input[0], {
    event: "llm.audio.input", status: "sent", seconds: 8, speakerCount: 2, clipCount: 3, retentionLimited: false,
    fireId: result.fireId
  });
  assert.doesNotMatch(JSON.stringify(h.traces), /private-[ab]|話者[AB]|共通時刻/);
});

test("準備失敗や設定の理由を診断し、文字と画像の ask は維持する", { timeout: 5000 }, async (t) => {
  for (const reason of ["disabled", "unsupported-model", "not-available", "preparation-failed"]) {
    await t.test(reason, async () => {
      const h = setup({
        getInput: () => reason === "preparation-failed" ? {
          source: { snapshot() { throw new Error("C:/secret/private.wav"); } }, isCurrent: () => true
        } : { source: null, reason },
        getVisionTarget: () => "ゲーム",
        captureImpl: async () => ({ jpegBase64: "AAAA", width: 1, height: 1, elapsedMs: 1 })
      });
      await h.fire.fire({ vision: true });
      assert.equal(h.input[0].status, reason);
      assert.equal(h.calls[0].content[0].type, "image");
      assert.match(JSON.stringify(h.calls[0].content), /文字起こし/);
      assert.equal("audioClips" in h.calls[0].opts, false);
      assert.doesNotMatch(JSON.stringify(h.traces), /secret/);
    });
  }

  const h = setup({ ask: (_content, opts) => accept(opts, "preparation-failed") });
  h.push(1);
  await h.fire.fire();
  assert.equal(h.input[0].status, "preparation-failed");
  assert.equal(h.source.snapshot().segments.length, 1);
});

test("送信後の推論失敗は履歴を保ち、エラーに含まれるパスやラベルを伏せる", { timeout: 5000 }, async () => {
  let attempt = 0;
  const h = setup({
    ask(_content, opts) {
      const reply = accept(opts);
      if (++attempt === 1) {
        throw Object.assign(new Error("C:/secret/private.wav 配信マイク"), { code: "private.wav" });
      }
      return reply;
    }
  });
  h.push(1_000);
  const failed = await h.fire.fire();
  assert.equal(failed.reason, "error");
  assert.equal(h.input[0].status, "sent");
  assert.deepEqual(h.outcomes, ["inference-failed"]);
  assert.doesNotMatch(JSON.stringify([failed, h.traces, h.errors]), /private\.wav|配信マイク/);
  h.push(2_000);
  await h.fire.fire();
  assert.equal(h.input[1].seconds, 3);
});

test("撮影中の場・VC・OFF世代の切替後に古い Fire が新着音声を採らない", { timeout: 5000 }, async (t) => {
  for (const change of ["changeVenue", "changeVc", "restartAudio"]) {
    await t.test(change, async () => {
      const waiting = Promise.withResolvers();
      const release = Promise.withResolvers();
      const h = setup({
        getVisionTarget: () => "ゲーム",
        async captureImpl() {
          waiting.resolve();
          await release.promise;
          return { jpegBase64: "AAAA", width: 1, height: 1, elapsedMs: 1 };
        }
      });
      h.push(10, 1);
      const old = h.fire.fire({ vision: true });
      await waiting.promise;
      h[change]();
      h.push(1, 2);
      release.resolve();
      await old;
      assert.equal(h.input[0].status, "invalidated");
      assert.equal("audioClips" in h.calls[0].opts, false);
      await h.fire.fire();
      assert.equal(h.input[1].status, "sent");
    });
  }
});

test("ask に渡した後の切替は turn/start と境界確定の双方で検査する", { timeout: 5000 }, async (t) => {
  for (const stage of ["before-start", "after-start", "source-reset"]) {
    await t.test(stage, async () => {
      const h = setup({
        ask(_content, opts) {
          if (stage === "before-start") h.changeVc();
          if (stage === "source-reset") h.source.reset();
          const result = accept(opts);
          if (stage === "after-start") h.changeVc();
          h.push(1, 3);
          return result;
        }
      });
      h.push(10);
      await h.fire.fire();
      assert.equal(h.input[0].status, stage === "after-start" ? "sent" : "invalidated");
      assert.deepEqual(h.outcomes, stage === "after-start" ? ["invalidated"] : []);
      const [current] = h.source.snapshot().segments;
      assert.deepEqual(current.pcm, pcm(1, 3));
    });
  }
});

test("推論成功時に再生を待たずに履歴を確定し、思い出し・小タスクと会話ログには文字だけを渡す", { timeout: 5000 }, async () => {
  const speaking = Promise.withResolvers();
  const release = Promise.withResolvers();
  const recalls = [];
  const tasks = [];
  const spoken = [];
  const h = setup({
    ask: (_content, opts) => accept(opts, null, "探してみるね<recall 記憶を探す><local_task 資料を読む>"),
    onRecallRequest: (request) => recalls.push(request),
    onLocalTaskRequest: (request) => tasks.push(request),
    async speakImpl(text) {
      spoken.push(text);
      speaking.resolve();
      await release.promise;
      return { timeline: [], rttMs: 0, wavDurationSec: 0, wavPath: "C:/tmp/fake.wav" };
    }
  });
  h.push(10);
  const pending = h.fire.fire();
  await speaking.promise;
  try {
    assert.deepEqual(h.outcomes, ["acknowledged"]);
    assert.equal(h.source.snapshot().segments.length, 0);
    h.push(1, 7);
  } finally {
    release.resolve();
  }
  const { fireId } = await pending;
  assert.deepEqual(spoken, ["探してみるね"]);
  assert.deepEqual(recalls, [{ request: "記憶を探す", fireId }]);
  assert.deepEqual(tasks, [{ request: "資料を読む", fireId }]);
  assert.deepEqual(h.buffer.all().map((row) => row.text), ["文字起こし", "探してみるね"]);
  assert.deepEqual(h.source.snapshot().segments[0].pcm, pcm(1, 7));
});

test("kill 後に遅れて成功しても境界を進めない", { timeout: 5000 }, async () => {
  const h = setup({
    async ask(_content, opts) {
      const result = accept(opts);
      await h.fire.kill();
      return result;
    }
  });
  h.push(10);
  await h.fire.fire();
  assert.equal(h.input[0].status, "sent");
  assert.deepEqual(h.outcomes, ["invalidated"]);
  assert.equal(h.source.snapshot().segments.length, 1);
});
