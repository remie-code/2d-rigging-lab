import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createFireOrchestrator } from "./fire-orchestrator.mjs";
import { createLlmSession } from "./llm-session.mjs";
import { prepareVisionInput } from "./vision-input.mjs";
import { TurnInterruptedError } from "./turn-interrupted.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createFakeSpeechChannel, createFakeVoiceEngine } from "../test-support/fake-voice-engine.mjs";
import { createFakeStreamPlayer } from "../test-support/fake-stream-player.mjs";

function snapshot(isCurrent = () => true) {
  return {
    isCurrent,
    frames: ["A", "B", "C"].map((letter, index) => ({
      tick: index * 10, width: 320, height: 180, capturedAtMs: 10000 + index * 1000,
      offsetMs: (index - 2) * 1000, jpegBase64: Buffer.from(letter).toString("base64")
    }))
  };
}

function setup(t, { reply = () => "<silent>", prepare = () => {}, ...options } = {}) {
  const buffer = createTranscriptBuffer();
  const say = (text) => buffer.append({ startMs: 0, endMs: 1, text });
  const inputs = [], records = [], states = [], sent = [], replies = [], latencies = [], requests = [];
  const engine = createFakeVoiceEngine();
  const player = createFakeStreamPlayer({ autoStart: true, autoEnd: true });
  const session = {
    conversationKey: () => "persistent",
    async ask(content, opts) {
      await prepare();
      const { input, included } = prepareVisionInput(content, opts.visionInput);
      opts.visionInput?.onDispatch(included);
      inputs.push(input);
      const replyText = await reply(opts, inputs.length);
      return { replyText, usage: { input_tokens: 10 } };
    }
  };
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, session, progressivePlayback: true,
    channel: createFakeSpeechChannel(), player, engine,
    captureImpl: () => { throw new Error("unexpected foreground capture"); },
    onState: (state) => states.push(state), onAskRecord: (record) => records.push(record),
    onVisionCaptured: (info) => sent.push(info), onSoulTranscript: (entry) => replies.push(entry),
    onRecallRequest: (r) => requests.push(r), onLocalTaskRequest: (r) => requests.push(r),
    onLatency: (value) => latencies.push(value), ...options
  });
  t.after(() => orch.dispose());
  const think = (canSpeakForIntuition = () => true, intuition = snapshot()) =>
    orch.fire({ intuition, intuitionOnly: true, canSpeakForIntuition, cause: { type: "visual-intuition" } });
  return { orch, think, buffer, say, inputs, records, player, states, sent, replies, latencies, requests, engine };
}

test("無言の場でも直感を時系列で渡し、黙ったあと同じ会話の新着に返事する", async (t) => {
  const f = setup(t, { reply: (_, n) => n === 1 ? "<silent>" : "うん、見たよ。" });
  const result = await f.think();
  assert.equal(result.reason, "intentional-silence");
  assert.equal(result.vision, true);
  const blocks = f.inputs[0];
  assert.deepEqual(blocks.slice(0, 3).map((b) => Buffer.from(b.source.data, "base64").toString()), ["A", "B", "C"]);
  assert.match(blocks[3].text, /あなた自身の直感.*最初の画像.*\[0, 1000, 2000\].*自然に話して.*黙って/);
  assert.doesNotMatch(blocks[3].text, /区画|攻撃|しきい値/);
  assert.deepEqual(f.states, ["thinking", "idle"]);
  assert.deepEqual(f.player.calls, []);
  assert.equal(f.latencies[0].spoken, false);
  assert.deepEqual(f.buffer.all(), []);
  f.say("あの攻撃さ。");
  assert.equal((await f.orch.fire()).replyText, "うん、見たよ。");
  assert.equal(f.inputs[1], "you: あの攻撃さ。");
  assert.deepEqual(f.records.map((r) => r.windowMode), ["full", "delta"]);
  assert.deepEqual(f.records.map((r) => r.windowSeqs), [[], [0]]);
});

for (const canSpeak of [true, false]) {
  test("記憶の場を未接続の単独視覚では、従来どおり発話可のときだけ検索する canSpeak=" + canSpeak, async (t) => {
    const recalls = [], diagnostics = [];
    const f = setup(t, {
      reply: () => "<recall 白銀の城 前回どこまで>",
      onRecallRequest: (info) => recalls.push(info),
      onDiagnostic: (event) => diagnostics.push(event.type)
    });
    const result = await f.think(() => canSpeak);
    assert.match(f.inputs[0].at(-1).text, canSpeak ? /自然に話して.*黙って/ : /声に出さず.*<silent> だけ/);
    assert.equal(result.fired, false);
    assert.equal(result.reason, canSpeak ? "intentional-silence" : "empty-reply");
    assert.deepEqual(diagnostics, canSpeak ? [] : ["fireEmptyReply"]);
    assert.deepEqual(recalls, canSpeak ? [{ request: "白銀の城 前回どこまで", fireId: result.fireId }] : []);
    assert.deepEqual(f.requests, [], "別の担当へは渡さない");
    assert.deepEqual(f.engine.requests, []);
    assert.deepEqual(f.player.calls, []);
    assert.deepEqual(f.replies, []);
    assert.deepEqual(f.buffer.all(), []);
    assert.deepEqual(f.latencies.map(({ spoken }) => spoken), [false]);
  });
}

for (const mode of ["unavailable", "search", "mixed", "expired"]) {
  test("発話不可の単独視覚で有効な記憶検索だけを通す " + mode, async t => {
    let current = true;
    const tasks = [];
    const f = setup(t, {
      getRecallScope: () => mode === "unavailable" ? null : {
        venue: "discord", generation: 1, roleId: "test", isCurrent: () => current, canSpeak: () => false
      },
      reply: () => {
        if (mode === "expired") current = false;
        return mode === "mixed" ? "言わない。<recall 前回><local_task 資料>" : "<recall 前回>";
      },
      onLocalTaskRequest: info => tasks.push(info)
    });
    const result = await f.think(() => false);
    const instruction = f.inputs[0].at(-1).text;
    if (mode === "unavailable") assert.doesNotMatch(instruction, /<recall/);
    else assert.match(instruction, /声に出さず.*<silent>.*<recall/);
    if (mode === "search" || mode === "mixed") {
      assert.equal(result.reason, mode === "mixed" ? "intuition-muted" : "intentional-silence");
      assert.deepEqual(f.requests.map(r => r.request), ["前回"]);
      assert.equal(f.requests[0].recallContext.canSpeak(), false);
    } else assert.deepEqual(f.requests, []);
    assert.deepEqual(tasks, []);
    assert.deepEqual(f.engine.requests, []);
    assert.deepEqual(f.replies, []);
  });
}

test("記憶の場を未接続で発話不可のときは検索と併記した local_task も渡さない", async (t) => {
  const tasks = [];
  const f = setup(t, {
    reply: () => "<recall 前回><local_task 資料>",
    onLocalTaskRequest: (info) => tasks.push(info)
  });
  assert.equal((await f.think(() => false)).reason, "empty-reply");
  assert.deepEqual(f.requests, []);
  assert.deepEqual(tasks, []);
  assert.deepEqual(f.engine.requests, []);
  assert.deepEqual(f.buffer.all(), []);
});

test("単独の直感は保留中の日記写真を消費せず、次の会話だけに添付する", async (t) => {
  const f = setup(t);
  const bytes = Buffer.from("past-venue");
  f.orch.deferInstruction("保留した思い出", "recall", [{ id: "photo:" + "a".repeat(64), bytes }]);
  await f.think(() => false);
  assert.equal(f.inputs[0].filter(block => block.type === "image").length, 3);
  assert.doesNotMatch(JSON.stringify(f.inputs[0]), /保留した思い出|日記の写真/);
  f.say("覚えてる？");
  await f.orch.fire();
  assert.match(f.inputs[1][0].text, /保留した思い出/);
  assert.equal(f.inputs[1].at(-1).source.data, bytes.toString("base64"));
  await f.orch.fire();
  assert.equal(typeof f.inputs[2], "string");
  assert.equal(f.sent.length, 1);
});

test("自発OFFは合図を強制し、指示に反する本文・依頼・発話モーションも外に出さない", async (t) => {
  const motion = [];
  const engine = createFakeVoiceEngine({ kind: "elevenlabs" });
  const f = setup(t, {
    engine,
    acquireFireResources: () => ({ speechSentencePlayback: {
      isActive: () => true, releaseCurrent() {}, retireGeneration() {},
      prepare: async () => { motion.push("prepare"); }, start: () => motion.push("start")
    } }),
    reply: (opts, n) => {
      if (n > 1) return "<silent>";
      const text = "頭の中だけ。<recall 前回><local_task 資料>";
      opts.onTextDelta(text);
      opts.onTextDone();
      return text;
    }
  });
  f.say("今の話");
  f.orch.deferInstruction("次の会話だけ");
  const result = await f.think(() => false);
  assert.equal(result.reason, "intuition-muted");
  assert.equal(result.fired, false);
  assert.match(f.inputs[0].at(-1).text, /今の話.*\n.*声に出さず.*<silent>/);
  assert.doesNotMatch(f.inputs[0].at(-1).text, /話したい|次の会話だけ/);
  assert.deepEqual(f.states, ["thinking", "idle"]);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.engine.requests, []);
  assert.deepEqual(motion, []);
  assert.deepEqual(f.replies, []);
  assert.equal(f.records[0].usage.input_tokens, 10);
  assert.doesNotMatch(JSON.stringify([result, f.records, f.latencies]), /頭の中だけ/);
  f.say("次の発言");
  await f.orch.fire();
  assert.match(f.inputs[1], /声に出ていません.*\n\n次の会話だけ\n\nyou: 次の発言/);
  assert.doesNotMatch(f.inputs[1], /今の話|頭の中だけ/);
  await f.orch.fire();
  assert.doesNotMatch(f.inputs[2], /声に出ていません|次の会話だけ/);
});

test("資源取得後に新着を巻き込まず、直感推論中の発話取り消しは次回の会話を妨げない", async (t) => {
  const ready = Promise.withResolvers();
  let allowed = true;
  const f = setup(t, {
    acquireFireResources: async () => { await ready.promise; return {}; },
    reply: (opts, n) => {
      if (n > 1) return "続きをどうぞ。";
      opts.onTextDelta("言いかけ。");
      opts.onTextDone();
      allowed = false;
      return "言いかけ。";
    }
  });
  f.say("先の話");
  const thinking = f.think(() => allowed);
  f.say("後から来た質問");
  ready.resolve();
  assert.equal((await thinking).reason, "intuition-muted");
  assert.doesNotMatch(f.inputs[0].at(-1).text, /後から来た質問/);
  assert.deepEqual(f.engine.requests, []);
  assert.equal((await f.orch.fire()).fired, true);
  assert.match(f.inputs[1], /後から来た質問/);
  assert.deepEqual(f.records.map((r) => r.windowSeqs), [[0], [1]]);
});

test("合流は通常の一回分の指示と音声開始を維持し、直感の自発制限をかけない", { timeout: 3000 }, async (t) => {
  const start = Promise.withResolvers(), finish = Promise.withResolvers();
  const f = setup(t, {
    async reply(opts) {
      opts.onTextDelta("一言。");
      start.resolve();
      await finish.promise;
      opts.onTextDelta("次。");
      return "一言。次。";
    }
  });
  f.say("返事して");
  const speaking = f.orch.fire({ vision: "preferred", instruction: "相槌の指示", intuition: snapshot(),
    intuitionOnly: false, canSpeakForIntuition: () => false });
  await start.promise;
  await nextTurn();
  assert.ok(f.states.includes("speaking"));
  assert.deepEqual(f.engine.requests.map((r) => r.text), ["一言。"]);
  assert.match(f.inputs[0].at(-1).text, /^相槌の指示\n\nyou: 返事して\n.*直感.*会話への返事を優先/);
  finish.resolve();
  assert.equal((await speaking).replyText, "一言。次。");
  assert.equal(f.replies.length, 1);
  assert.equal(f.inputs.length, 1);
});

for (const only of [true, false]) {
  test("準備中の失効で古い画像と教示を送らない only=" + only, async (t) => {
    let current = true;
    const f = setup(t, { prepare: () => { current = false; }, reply: () => "返事。" });
    f.say("一言");
    const result = await f.orch.fire({ intuition: snapshot(() => current), intuitionOnly: only, instruction: "通常指示" });
    assert.deepEqual(f.sent, []);
    if (only) {
      assert.equal(result.reason, "intuition-stale");
      assert.deepEqual(f.inputs, []);
      assert.deepEqual(f.records, []);
      assert.deepEqual(f.replies, []);
      await f.orch.fire();
      assert.equal(f.inputs[0], "you: 一言");
    } else {
      assert.equal(result.fired, true);
      assert.equal(result.vision, false);
      assert.deepEqual(f.inputs[0], [{ type: "text", text: "通常指示\n\nyou: 一言" }]);
    }
  });
}

test("単独は送信直前の自発OFFを教示にも反映し、発話を再開しない", async (t) => {
  let allowed = true;
  const f = setup(t, { prepare: () => { allowed = false; }, reply: () => { allowed = true; return "今の！"; } });
  assert.equal((await f.think(() => allowed)).reason, "intuition-muted");
  assert.match(f.inputs[0].at(-1).text, /声に出さず/);
  assert.deepEqual(f.engine.requests, []);
});

test("単独は合成待ち中に声が取り消されれば再生も発話行も作らない", async (t) => {
  let allowed = true;
  const engine = createFakeVoiceEngine({
    async *synthesizeImpl() {
      allowed = false;
      yield { type: "format", sampleRate: 24000, channels: 1 };
      yield { type: "audio", pcm: new Uint8Array(480) };
      yield { type: "end" };
    }
  });
  const f = setup(t, { engine, reply: () => "今の見た？" });
  assert.equal((await f.think(() => allowed)).reason, "intuition-muted");
  assert.deepEqual(f.player.calls, []);
  assert.deepEqual(f.replies, []);
  assert.deepEqual(f.states, ["thinking", "idle"]);
});

test("単独は器の受理待ち中に後着の発言があればプレイヤーを開かない", async (t) => {
  let allowed = true;
  const channel = createFakeSpeechChannel({ reply(op) { if (op === "open") allowed = false; } });
  const f = setup(t, { channel, reply: () => "あのさ。" });
  assert.equal((await f.think(() => allowed)).reason, "intuition-muted");
  assert.deepEqual(f.player.calls, []);
  assert.deepEqual(f.replies, []);
  assert.deepEqual(f.states, ["thinking", "idle"]);
});

test("単独の発話許可が続くときだけ、生成の完了後に一度再生する", async (t) => {
  const f = setup(t, {
    async reply(opts) {
      opts.onTextDelta("ねえ。");
      await nextTurn();
      assert.deepEqual(f.engine.requests, []);
      return "ねえ。今の見た？";
    }
  });
  assert.equal((await f.think()).fired, true);
  assert.deepEqual(f.engine.requests.map(({ text }) => text), ["ねえ。", "今の見た？"]);
  assert.deepEqual(f.replies.map(({ text }) => text), ["ねえ。今の見た？"]);
  assert.deepEqual(f.latencies.map(({ spoken }) => spoken), [true]);
});

for (const reason of ["turn-interrupted", "disposed", "killed-inflight"]) {
  test("単独の推論中の中断を沈黙や発話成功にしない " + reason, async (t) => {
    const f = setup(t, {
      async reply(opts) {
        opts.onTextDelta("声にしない。");
        if (reason === "turn-interrupted") throw new TurnInterruptedError();
        if (reason === "disposed") f.orch.dispose();
        else { await f.orch.kill(); f.orch.revive(); }
        return "声にしない。";
      }
    });
    assert.equal((await f.think()).reason, reason);
    assert.deepEqual(f.engine.requests, []);
    assert.deepEqual(f.replies, []);
    assert.equal(f.orch.getState(), "idle");
  });
}

test("受理時に既に失効した直感でも合流先の通常の会話は一度だけ続ける", async (t) => {
  const f = setup(t, { reply: () => "はい。" });
  f.say("呼んだよ");
  const expired = snapshot(() => false);
  assert.equal((await f.think(() => true, expired)).reason, "intuition-stale");
  assert.equal(f.inputs.length, 0);
  const result = await f.orch.fire({ vision: "preferred", intuition: expired, instruction: "返事して" });
  assert.equal(result.fired, true);
  assert.deepEqual(f.inputs, ["返事して\n\nyou: 呼んだよ"]);
  assert.equal(f.replies.length, 1);
});

test("失敗前の直感の断片を再生せず、通常会話の再開まで再試行しない", async (t) => {
  const f = setup(t, {
    reply(opts, n) {
      if (n > 1) return "そうだね。";
      opts.onTextDelta("断片。");
      throw new Error("test failure");
    }
  });
  f.say("直前");
  assert.equal((await f.think()).reason, "error");
  await nextTurn();
  assert.equal(f.inputs.length, 1);
  assert.deepEqual(f.engine.requests, []);
  assert.equal((await f.orch.fire()).fired, true);
  assert.equal(f.inputs[1], "you: 直前");
});

test("Claude も常駐セッションに直感の画像と教示を渡し、自発OFFでも通常会話は発声", async (t) => {
  const seen = [];
  async function* queryImpl({ prompt }) {
    for await (const { message } of prompt) {
      seen.push(message.content);
      yield { type: "result", result: seen.length === 1 ? "言わない。" : "はい。" };
    }
  }
  const session = createLlmSession({ skipEnvGuard: true, queryImpl });
  t.after(() => session.dispose());
  const f = setup(t, { session, acquireFireResources: () => ({ configuration: { brain: "claude" } }) });
  assert.equal((await f.think(() => false)).reason, "intuition-muted");
  f.say("どうだった？");
  assert.equal((await f.orch.fire()).replyText, "はい。");
  assert.equal(seen.length, 2);
  assert.equal(seen[0][0].type, "image");
  assert.match(seen[0].at(-1).text, /声に出さず/);
  assert.match(seen[1], /どうだった/);
});
