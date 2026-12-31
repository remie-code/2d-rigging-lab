import { test } from "node:test";
import assert from "node:assert/strict";
import { createFireOrchestrator } from "./fire-orchestrator.mjs";
import { createLlmSession } from "./llm-session.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createFakeSpeechChannel, createFakeVoiceEngine } from "../test-support/fake-voice-engine.mjs";
import { createFakeStreamPlayer } from "../test-support/fake-stream-player.mjs";
import { countSpokenEntries } from "./venue-memory-recorder.mjs";
import { transcriptCut } from "./speech-reading.mjs";
import { NG_WORDS } from "./ng-words.mjs";

function fixture(session, { brain = "codex", body = true } = {}) {
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 0, endMs: 1, speaker: "you", text: "そうそう。" });
  const channel = createFakeSpeechChannel();
  const engine = createFakeVoiceEngine({ kind: "elevenlabs" });
  const player = createFakeStreamPlayer({ autoStart: true, autoEnd: true });
  const effects = [], states = [], diagnostics = [], records = [], traces = [], latencies = [], requests = [];
  const decisions = [], terminals = [], oneShot = [];
  const motion = {
    isActive: () => true, retireGeneration() {}, releaseCurrent() {},
    async prepare(section, input) { effects.push("prepare"); decisions.push({ section, input }); },
    start() { effects.push("start"); },
    async finish() { effects.push("finish"); },
    async finalize() { effects.push("finalize"); }
  };
  const orch = createFireOrchestrator({
    session, getBuffer: () => buffer, channel, player, engine, body, progressivePlayback: true,
    acquireFireResources: () => ({ configuration: { brain }, speechSentencePlayback: motion }),
    getVisionTarget: () => "ゲーム",
    captureImpl: async () => ({ jpegBase64: "AAAA", width: 1, height: 1, elapsedMs: 1 }),
    speakImpl: async (text) => { effects.push("speak"); oneShot.push(text); },
    onProgressiveTerminal: (outcome) => terminals.push(outcome),
    onState: (s) => states.push(s),
    onDiagnostic: (d) => diagnostics.push(d),
    onTrace: (event) => traces.push(event),
    onAskRecord: (r) => records.push(r),
    onProgressiveSentence: ({ text }) => effects.push(text),
    onLatency: (l) => latencies.push(l),
    onSoulTranscript: () => effects.push("transcript"),
    onRecallRequest: ({ request }) => requests.push(request),
    onLocalTaskRequest: ({ request }) => requests.push(request)
  });
  const verifyQuiet = () => {
    assert.deepEqual(effects, []);
    assert.deepEqual(channel.sent, []);
    assert.deepEqual(engine.requests, []);
    assert.deepEqual(player.calls, []);
    assert.equal(orch.getState(), "idle");
    assert.ok(!states.includes("speaking"));
    assert.deepEqual(buffer.all().map(({ speaker }) => speaker), ["you"]);
    assert.ok(latencies.every((record) => record.spoken === false));
  };
  return { orch, verifyQuiet, states, diagnostics, traces, records, latencies, requests, engine, buffer,
    effects, decisions, terminals, oneShot, player, channel };
}

test("匿名の13件の末尾は履歴に残し、後続を待たず最初の一文だけを発声・演技する", async (t) => {
  let replyText;
  const f = fixture({
    async ask(_, { onTextDelta }) {
      const before = f.engine.requests.length;
      onTextDelta("またね。");
      assert.equal(f.engine.requests.length, before + 1);
      onTextDelta(replyText.slice("またね。".length));
      return { replyText };
    }
  });
  t.after(() => f.orch.dispose());
  const tails = [" 😄", " 😄", " 😊", " 😊", " 😅", " 😂", " 🥹", " 🥹", " 🥹💕", " 😭", " 😍", " 😊👋🏻", " 👋😊"];
  for (const tail of tails) {
    replyText = "またね。" + tail;
    const result = await f.orch.fire();
    assert.equal(result.fired, true);
    assert.equal(result.replyText, replyText);
    assert.equal(f.buffer.all().at(-1).text, replyText);
    assert.equal(result.progressive.completedSentenceCount, 1);
    assert.equal(result.progressive.enqueuedSentenceCount, 1);
  }
  assert.deepEqual(f.engine.requests.map(r => r.text), tails.map(() => "またね。"));
  assert.deepEqual(f.decisions.map(d => d.input.sentence), tails.map(() => "またね。"));
  assert.equal(f.traces.filter(r => r.event === "progressive.sentence.skipped").length, tails.length);
  assert.deepEqual(f.diagnostics, []);
});

test("分割受信の複合絵文字を音声だけから除き、依頼・文番号・意図・履歴を保つ", async (t) => {
  const first = "A👨‍👩‍👧‍👦あ🏳️‍🌈👍🏾🇯🇵1️⃣#️⃣*️⃣❤️。";
  const second = "日本語、English 0123456789 # * 3.14！";
  const replyText = first + "<local_task 検索🔍><recall 記憶😊>" + second;
  const f = fixture({
    async ask(_, { onTextDelta }) {
      for (const unit of replyText.split("")) onTextDelta(unit);
      return { replyText };
    }
  });
  t.after(() => f.orch.dispose());
  const result = await f.orch.fire();
  assert.equal(result.replyText, first + second);
  assert.deepEqual(f.requests, ["検索🔍", "記憶😊"]);
  assert.deepEqual(f.engine.requests.map(r => r.text), ["Aあ。", second]);
  assert.deepEqual(f.decisions.map(({ section, input }) =>
    [section.sectionIndex, input.sentence, input.precedingSentences]), [[0, first, []], [1, second, [first]]]);
  assert.deepEqual(f.terminals[0].playedChunks.map(r => [r.index, r.text]), [[0, first], [1, second]]);
  assert.equal(f.buffer.all().at(-1).text, first + second);
});

for (const brain of ["codex", "claude"]) {
  test("絵文字だけの本文は会話に残し、無音で完了する " + brain, async (t) => {
    const replyText = " 👋🏻 🧑🏽‍💻 🇯🇵 1️⃣ ";
    const f = fixture({
      async ask(_, { onTextDelta }) {
        if (brain === "codex") onTextDelta(replyText);
        return { replyText };
      }
    }, { brain });
    t.after(() => f.orch.dispose());
    const result = await f.orch.fire();
    assert.equal(result.fired, false);
    assert.equal(result.reason, "intentional-silence");
    assert.deepEqual(f.effects, ["transcript"]);
    assert.equal(f.buffer.all().at(-1).text, replyText);
    assert.equal(f.buffer.all().at(-1).spoken, false);
    assert.equal(countSpokenEntries(f.buffer.all()), 1);
    assert.deepEqual(f.engine.requests, []);
    assert.deepEqual(f.player.calls, []);
    assert.deepEqual(f.channel.sent, []);
    assert.deepEqual(f.diagnostics, []);
    assert.ok(!f.states.includes("speaking"));
    assert.equal(f.latencies.at(-1).spoken, false);
  });
}

test("メッセージ締め・制御要求をまたぐキーキャップは合成も演技も行わない", async (t) => {
  for (const base of ["1", "#", "*"]) {
    for (const tag of ["", "<recall 依頼>", "<local_task 調査>"]) {
      for (const join of ["\uFE0F\u20E3", "\u20E3"]) {
        const f = fixture({
          async ask(_, { onTextDelta, onTextDone }) {
            onTextDelta(base + tag);
            if (!tag) onTextDone();
            for (const unit of join) {
              onTextDelta(unit);
              onTextDone();
            }
            return { replyText: base + tag + join };
          }
        });
        t.after(() => f.orch.dispose());
        const result = await f.orch.fire();
        assert.equal(result.reason, "intentional-silence");
        assert.deepEqual(f.effects, ["transcript"]);
        assert.deepEqual(f.engine.requests, []);
        assert.deepEqual(f.player.calls, []);
        assert.deepEqual(f.requests, tag ? [tag.includes("recall") ? "依頼" : "調査"] : []);
        assert.equal(f.buffer.all().at(-1).text, base + join);
        assert.equal(f.terminals[0].playedChars, 0);
      }
    }
  }
});

test("キーキャップ候補のまま終わる通常の数字や記号は確定後に一度だけ読む", async (t) => {
  for (const replyText of ["同点 1", "No.#", "式は 2*", "123<recall 依頼>"]) {
    const f = fixture({
      async ask(_, { onTextDelta, onTextDone }) {
        onTextDelta(replyText);
        onTextDone();
        return { replyText };
      }
    });
    t.after(() => f.orch.dispose());
    const result = await f.orch.fire();
    assert.equal(result.fired, true);
    assert.deepEqual(f.engine.requests.map(r => r.text), [replyText.split("<")[0]]);
  }
});

test("締め・依頼をまたぐ絵文字の結合記号や修飾子を後続の音声に残さない", async (t) => {
  for (const [left, right] of [["👨", "\u200D👩‍👧‍👦"], ["❤", "\uFE0F"], ["👋", "🏻"], ["🏴", "\u{E0067}\u{E007F}"]]) {
    for (const tag of ["", "<recall 依頼>"]) {
      const f = fixture({
        async ask(_, { onTextDelta, onTextDone }) {
          onTextDelta("前" + left + tag);
          if (!tag) onTextDone();
          onTextDelta(right + "後。");
          return { replyText: "前" + left + tag + right + "後。" };
        }
      });
      t.after(() => f.orch.dispose());
      const result = await f.orch.fire();
      assert.equal(result.replyText, "前" + left + right + "後。");
      assert.deepEqual(f.engine.requests.map(r => r.text), ["前", "後。"]);
      assert.deepEqual(f.decisions.map(r => r.section.sectionIndex), [0, 1]);
      assert.equal(result.progressive.playedChars, 3);
      assert.equal(f.terminals[0].playedText, result.replyText);
    }
  }
});

test("途中の無音メッセージは次の発声が完了した時に履歴に含め、演技の文番号を進めない", async (t) => {
  const f = fixture({
    async ask(_, { onTextDelta, onTextDone }) {
      onTextDelta("前。👋🏻");
      onTextDone();
      onTextDelta("後😊。");
      return { replyText: "前。👋🏻後😊。" };
    }
  });
  t.after(() => f.orch.dispose());
  const result = await f.orch.fire();
  assert.equal(result.progressive.completedSentenceCount, 2);
  assert.deepEqual(f.engine.requests.map(r => r.text), ["前。", "後。"]);
  assert.deepEqual(f.decisions.map(({ section, input }) =>
    [section.sectionIndex, input.sentence]), [[0, "前。"], [1, "後😊。"]]);
  assert.deepEqual(f.terminals[0].playedChunks.map(r => [r.index, r.text]), [[0, "前。"], [1, "👋🏻後😊。"]]);
  assert.equal(f.terminals[0].playedText, "前。👋🏻後😊。");
});

test("一括読み上げでも本文・読み上げを分け、中断時に複合絵文字を切らない", async (t) => {
  const replyText = "あ👋🏻いうえ";
  const f = fixture({ async ask() { return { replyText }; } }, { brain: "claude", body: false });
  t.after(() => f.orch.dispose());
  assert.equal((await f.orch.fire()).replyText, replyText);
  assert.deepEqual(f.oneShot, ["あいうえ"]);
  assert.equal(f.buffer.all().at(-1).text, replyText);
  const cut = transcriptCut(replyText, [{ timeMs: 0 }, { timeMs: 100 }], 50);
  assert.equal(cut.charsSpoken, 2);
  assert.equal(cut.prefix, "あ👋🏻い");
});

test("絵文字の除去でつながるNG語は逐次でも読み上げない", async (t) => {
  const replyText = NG_WORDS[0].split("").join("😊") + "。";
  const f = fixture({ async ask(_, { onTextDelta }) { onTextDelta(replyText); return { replyText }; } });
  t.after(() => f.orch.dispose());
  assert.equal((await f.orch.fire()).reason, "ng-blocked");
  assert.deepEqual(f.engine.requests, []);
});

for (const body of [true, false]) {
  test("沈黙の合図は分割・メッセージの締め・余白をまたいでも発声しない body=" + body, async () => {
    let reply, split;
    const f = fixture({
      async ask(_, { onTextDelta, onTextDone }) {
        onTextDelta(reply.slice(0, split));
        onTextDone();
        onTextDelta(reply.slice(split));
        onTextDone();
        return { replyText: reply, usage: { input_tokens: 7 } };
      }
    }, { body });
    try {
      for (reply of ["<silent>", "\n\u200b < s\u200diLe\ufeffnt >　", "＜ＳＩＬＥＮＴ＞\u2060"]) {
        for (split = 0; split <= reply.length; split++) {
          const result = await f.orch.fire({ cause: { type: "speak-now", choice: "backchannel" } });
          assert.equal(result.fired, false);
          assert.equal(result.reason, "intentional-silence");
          assert.equal(f.records.at(-1).usage.input_tokens, 7);
          assert.equal(f.traces.at(-1).reason, result.reason);
          assert.equal(f.latencies.at(-1).fireId, result.fireId);
        }
      }
      f.verifyQuiet();
      assert.deepEqual(f.diagnostics, []);
      assert.equal(f.states.length, 2 * f.records.length);
      assert.equal(f.latencies.length, f.records.length);
    } finally { f.orch.dispose(); }
  });
}

for (const streamed of [true, false]) {
  test("補助面の不可視文字と合図の断片・句読点を読み上げない streamed=" + streamed, async () => {
    let replyText;
    const f = fixture({
      async ask(_, { onTextDelta, onTextDone }) {
        if (streamed) {
          // サロゲートペアの間でもメッセージが締まる条件。
          for (const unit of replyText.split("")) {
            onTextDelta(unit);
            onTextDone();
          }
        }
        return { replyText };
      }
    }, { brain: streamed ? "codex" : "claude" });
    try {
      for (replyText of ["<s\u{E0100}ilent>", "\u{E0100}<silent>", "<silent>\u{E0100}"]) {
        assert.equal((await f.orch.fire()).reason, "intentional-silence", replyText);
      }
      assert.deepEqual(f.diagnostics, []);
      for (replyText of ["<silent><s", "<silent>\n<", "<silent>。", "…<silent>！", "<silent>！？<s", "<silent>\u{E0100}、"]) {
        assert.equal((await f.orch.fire()).reason, "empty-reply", replyText);
        assert.equal(f.diagnostics.at(-1).type, "fireEmptyReply");
      }
      f.verifyQuiet();
      for (replyText of ["a<s", "1 <"]) {
        const before = f.engine.requests.length;
        assert.equal((await f.orch.fire()).replyText, replyText);
        assert.equal(f.engine.requests.slice(before).map(({ text }) => text).join(""), replyText);
      }
    } finally { f.orch.dispose(); }
  });
}

for (const streamed of [true, false]) {
  test("検索だけなら空警告なしで無言。壊れた目印や別の依頼には広げない streamed=" + streamed, async (t) => {
    let reply;
    const f = fixture({
      async ask(_, { onTextDelta, onTextDone }) {
        if (streamed) {
          for (const ch of reply) {
            onTextDelta(ch);
            onTextDone();
          }
        }
        // 逐次の依頼を最終本文に再掲しない場合も、配送と空判定は同じ入力を見る。
        return { replyText: streamed ? "" : reply };
      }
    }, { brain: streamed ? "codex" : "claude" });
    t.after(() => f.orch.dispose());
    reply = " \n<recall 白銀の城 前回>　";
    assert.equal((await f.orch.fire()).reason, "intentional-silence");
    assert.deepEqual(f.requests, ["白銀の城 前回"]);
    assert.deepEqual(f.diagnostics, []);
    const invalid = ["<recall >", "<recall \u200b>", "<recall 未完", "<recall:誤り>", "<local_task 資料>",
      "<recall 依頼><local_task 別件>", "<silent><recall 前回>", "<recall 次><recall>"];
    for (reply of invalid) assert.equal((await f.orch.fire()).reason, "empty-reply", reply);
    assert.deepEqual(f.diagnostics.map(({ type }) => type), invalid.map(() => "fireEmptyReply"));
    assert.deepEqual(f.requests, ["白銀の城 前回", "資料", "依頼", "別件", "前回", "次"]);
    f.verifyQuiet();
  });
}

test("空・不完全・重複・依頼との混在は単独の沈黙と区別し、有効な依頼だけを渡す", async () => {
  const replies = ["", " \u200b\n", " \u200b<", "<s", "<si", "<silent", "<silent/>", "</silent>",
    "<silent><silent>", "<silent><recall 前の話><local_task 資料>"];
  const f = fixture({
    async ask(_, { onTextDelta }) {
      const replyText = replies.shift();
      for (const ch of replyText) onTextDelta(ch);
      return { replyText };
    }
  });
  while (replies.length) {
    assert.equal((await f.orch.fire()).reason, "empty-reply");
    assert.equal(f.diagnostics.at(-1).type, "fireEmptyReply");
  }
  f.verifyQuiet();
  assert.deepEqual(f.requests, ["前の話", "資料"]);
  f.orch.dispose();
});

test("通常文は返事の完了前に再生し、混在した目印だけを除いて後続の文と依頼を残す", { timeout: 3000 }, async () => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const first = "一言。<si";
  const next = "lent>次だね。<recall 前の話><local_task 資料>";
  const f = fixture({
    async ask(_, { onTextDelta, onTextDone }) {
      onTextDelta(first);
      onTextDone();
      started.resolve();
      await finish.promise;
      onTextDelta(next);
      return { replyText: first + next };
    }
  }, { body: false });
  const firing = f.orch.fire();
  await started.promise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(f.states.includes("speaking"));
  assert.deepEqual(f.engine.requests.map(({ text }) => text), ["一言。"]);
  finish.resolve();
  assert.equal((await firing).replyText, "一言。次だね。");
  assert.deepEqual(f.engine.requests.map(({ text }) => text), ["一言。", "次だね。"]);
  assert.deepEqual(f.requests, ["前の話", "資料"]);
  assert.equal(f.buffer.all().at(-1).text, "一言。次だね。");
  f.orch.dispose();
});

for (const reason of ["error", "killed-inflight", "disposed"]) {
  test("合図を受信しても完了前の " + reason + " は沈黙の成功にしない", async () => {
    const f = fixture({
      async ask(_, { onTextDelta, onTextDone }) {
        onTextDelta("<silent>");
        onTextDone();
        if (reason === "error") throw new Error("turn failed");
        if (reason === "disposed") f.orch.dispose();
        else { await f.orch.kill(); f.orch.revive(); }
        return { replyText: "<silent>" };
      }
    });
    assert.equal((await f.orch.fire({ vision: true })).reason, reason);
    assert.equal(f.diagnostics.some(({ type }) => type === "fireError"), reason === "error");
    f.verifyQuiet();
    f.orch.dispose();
  });
}

for (const brain of ["claude", "claude-opus-55"]) {
  test(brain + " は一括でも沈黙でき、SDK 失敗を読み上げず同じセッションを使い続ける", async () => {
    const seen = [];
    async function* queryImpl({ prompt }) {
      for await (const { message } of prompt) {
        seen.push(message.content);
        if (seen.length === 1) yield { type: "result", result: "  <silent>\u200b" };
        if (seen.length === 2) yield { type: "result", is_error: true, result: "失敗の詳細" };
        if (seen.length === 3) {
          yield { type: "assistant", error: "invalid_request", message: { content: [{ type: "text", text: "<silent>" }] } };
          yield { type: "result", is_error: false };
        }
        if (seen.length === 4) yield { type: "result", subtype: "error_max_turns", is_error: false, result: "<silent>" };
        if (seen.length === 5) yield { type: "result", terminal_reason: "aborted_streaming", result: "<silent>" };
        if (seen.length === 6) yield { type: "result", terminal_reason: "completed", result: "見てたよ。" };
      }
    }
    const session = createLlmSession({ skipEnvGuard: true, queryImpl });
    const f = fixture(session, { brain });
    try {
      assert.equal((await f.orch.fire({ vision: true })).reason, "intentional-silence");
      assert.equal((await f.orch.fire()).reason, "error");
      assert.equal((await f.orch.fire()).reason, "error");
      assert.equal((await f.orch.fire()).reason, "error");
      assert.equal((await f.orch.fire()).reason, "turn-interrupted");
      f.verifyQuiet();
      assert.doesNotMatch(JSON.stringify(f.diagnostics), /失敗の詳細|silent/);
      assert.equal((await f.orch.fire()).replyText, "見てたよ。");
      assert.equal(seen.length, 6);
      assert.equal(seen[0][0].type, "image");
      assert.deepEqual(f.engine.requests.map(({ text }) => text), ["見てたよ。"]);
    } finally {
      f.orch.dispose();
      await session.dispose();
    }
  });
}
