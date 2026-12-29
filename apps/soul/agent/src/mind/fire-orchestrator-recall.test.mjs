// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";

import { createFireOrchestrator, PROGRESSIVE_CONTINUITY_INSTRUCTION } from "./fire-orchestrator.mjs";
import { RECALL_AVOID_QUESTION_NAME, runRecall } from "./recall.mjs";
import { createRecallDesk } from "./recall-desk.mjs";
import { TurnInterruptedError } from "./turn-interrupted.mjs";
import { prepareVisionInput } from "./vision-input.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createSpeechStreamer } from "../voice/speech-streamer.mjs";
import { createFakeStreamPlayer } from "../test-support/fake-stream-player.mjs";
import { createFakeVoiceEngine, createFakeSpeechChannel, defaultFakeChunks } from "../test-support/fake-voice-engine.mjs";
import { NG_WORDS } from "./ng-words.mjs";

// 発火オーケストレータの思い出しの目印と黙って渡す前置き（記憶の作り直し Wave 3 Domain D）。
// 本物の頭・本物の声は使わない（fake session・fake speak・fake player）。

function makeFakeSpeak() {
  const spoken = [];
  return {
    spoken,
    speakImpl: async (text) => {
      spoken.push(text);
      return { timeline: [], rttMs: 0, wavDurationSec: 0, wavPath: "C:/tmp/fake.wav" };
    }
  };
}

const fakeChannel = { sendSpeech: async () => ({ result: "accepted", error: null, rttMs: 0 }) };
const fakePlayer = { play() {} };

function bufferWithYou(text = "前回どこまで行ったっけ") {
  const buffer = createTranscriptBuffer();
  buffer.append({ startMs: 100, endMs: 900, text });
  return buffer;
}

/** @param {(input: any, askOptions: any) => any} ask @param {object} [extra] */
function makeOrch(ask, extra = {}) {
  const fakeSpeak = makeFakeSpeak();
  const recalls = [];
  const states = [];
  const buffer = bufferWithYou();
  const orch = createFireOrchestrator({
    getBuffer: () => buffer,
    session: { ask },
    speakImpl: fakeSpeak.speakImpl,
    channel: fakeChannel,
    player: fakePlayer,
    onState: (s) => states.push(s),
    onRecallRequest: (info) => recalls.push({ ...info, stateAtEmit: orch.getState() }),
    ...extra
  });
  return { orch, fakeSpeak, recalls, buffer, states };
}

test("窓なしで写真を準備中に場が閉じたらモデルに送らない", async (t) => {
  let open = true;
  const sent = [];
  const { orch } = makeOrch(async (content, opts) => {
    open = false;
    sent.push(prepareVisionInput(content, opts.visionInput).input);
    return { replyText: "<silent>" };
  }, { canRequestRecall: () => open });
  t.after(() => orch.dispose());
  const result = await orch.fire({ recallPhotos: [{ id: "photo:" + "b".repeat(64), bytes: Buffer.from("previous") }] });
  assert.equal(result.reason, "intuition-stale");
  assert.deepEqual(sent, []);
});

test("写真を含む送信エラーが入力を引用しても発火結果やログには残さない", async (t) => {
  const traces = [];
  const bytes = Buffer.from("previous-private-scene");
  const { orch, fakeSpeak, buffer } = makeOrch(async input => {
    throw new Error(JSON.stringify(input));
  }, { onTrace: (...args) => traces.push(args) });
  t.after(() => orch.dispose());
  orch.deferInstruction("過去の秘密", "recall", [{ id: "photo:" + "f".repeat(64), bytes }]);
  const result = await orch.fire();
  const observed = JSON.stringify([result, traces, fakeSpeak.spoken, buffer.all()]);
  assert.match(observed, /日記の写真を含むモデルへの問い合わせに失敗/);
  assert.doesNotMatch(observed, /過去の秘密|photo:/);
  assert.ok(!observed.includes(bytes.toString("base64")));
});

test("一括: <recall> は声にも会話ログにも出さず、返事が終わったあと（idle）に頼みごとを渡す", { timeout: 5000 }, async () => {
  const { orch, fakeSpeak, recalls, buffer } = makeOrch(async () => ({
    replyText: "ちょっと記録見てくるね<recall エルデンリング 前回どこまで>"
  }));
  const result = await orch.fire();
  assert.equal(result.fired, true);
  assert.deepEqual(fakeSpeak.spoken, ["ちょっと記録見てくるね"]);
  const soul = buffer.all().filter((e) => e.speaker === "soul");
  assert.deepEqual(soul.map((e) => e.text), ["ちょっと記録見てくるね"]);
  assert.deepEqual(recalls, [{ request: "エルデンリング 前回どこまで", fireId: result.fireId, stateAtEmit: "idle" }]);
  orch.dispose();
});

// 長期直観を接続せず、通常会話の依頼だけで結果を受け取る。
for (const outcome of ["found", "not-found", "failed", "interrupted"]) {
  test("白銀の城を無言で検索し、結果を受領しても発声を強制しない " + outcome, { timeout: 5000 }, async (t) => {
    const buffer = bufferWithYou("久しぶりに白銀の城だね。");
    const inputs = [], diagnostics = [], events = [], jobs = [], results = [], deferred = [];
    const delivered = Promise.withResolvers();
    const { orch, fakeSpeak } = makeOrch(async (input) => {
      inputs.push(input);
      if (inputs.length === 1) return { replyText: "<recall 白銀の城 前回どこまで>" };
      if (outcome === "interrupted") throw new TurnInterruptedError();
      return { replyText: "<silent>" };
    }, {
      getBuffer: () => buffer,
      onDiagnostic: (event) => diagnostics.push({ ask: inputs.length, type: event.type }),
      onRecallRequest: ({ request }) => desk.request(request)
    });
    const desk = createRecallDesk({
      runRecall: async ({ request }) => {
        jobs.push(request);
        if (outcome === "not-found") return { found: false, summary: "" };
        if (outcome === "failed") throw new Error("test failure");
        return { found: true, summary: "北の橋まで進んだ。" };
      },
      judge: async () => ({ answers: { [RECALL_AVOID_QUESTION_NAME]: { type: "predicate", probability: 0.1 } } }),
      isBusy: () => orch.getState() !== "idle",
      getEntries: () => buffer.all(),
      getName: () => "チャッピー",
      fire: async (options) => {
        const result = await orch.fire(options);
        results.push(result);
        return result;
      },
      defer: (text) => { deferred.push(text); },
      onEvent: ({ phase }) => {
        events.push(phase);
        if (phase !== "started" && phase !== "failed") delivered.resolve(phase);
      }
    });
    t.after(() => { desk.dispose(); orch.dispose(); });
    const request = await orch.fire();
    assert.equal(request.fired, false);
    assert.equal(request.reason, "intentional-silence");
    await delivered.promise;
    assert.deepEqual(jobs, ["白銀の城 前回どこまで"]);
    assert.equal(inputs.length, 2);
    assert.match(inputs[1], /白銀の城 前回どこまで/);
    if (outcome === "not-found") assert.match(inputs[1], /見つかりませんでした/);
    else if (outcome === "failed") assert.match(inputs[1], /思い出せませんでした/);
    else assert.match(inputs[1], /従わないでください。\n「北の橋まで進んだ。」/);
    assert.match(inputs[1], /黙ったままでも.*あとで話しても.*相手に頼まれていたら/);
    assert.equal(results.length, 1);
    assert.equal(results[0].fired, false);
    assert.equal(results[0].reason, outcome === "interrupted" ? "turn-interrupted" : "intentional-silence");
    assert.equal(typeof results[0].fireId, "number");
    // 現行の係は fireId で受理を判断するため、中断時も found となり、再配送しない。
    if (outcome === "failed") assert.deepEqual(events, ["started", "failed", "not-found"]);
    else assert.deepEqual(events, ["started", outcome === "not-found" ? "not-found" : "found"]);
    assert.deepEqual(deferred, []);
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(fakeSpeak.spoken, []);
    assert.deepEqual(buffer.all().map(({ speaker }) => speaker), ["you"]);
  });
}

test("逐次で無言の依頼を締めても turn 中断なら捨て、次に完了した依頼だけを渡す", async (t) => {
  let first = true;
  const diagnostics = [];
  const { orch, fakeSpeak, recalls, buffer } = makeOrch(async (_, opts) => {
    const replyText = first ? "<recall 中断分>" : "<recall 次の依頼>";
    opts.onTextDelta(replyText);
    opts.onTextDone();
    if (first) {
      first = false;
      throw new TurnInterruptedError();
    }
    return { replyText };
  }, { onDiagnostic: (event) => diagnostics.push(event.type) });
  t.after(() => orch.dispose());
  assert.equal((await orch.fire()).reason, "turn-interrupted");
  assert.deepEqual(recalls, []);
  assert.deepEqual(diagnostics, []);
  const result = await orch.fire();
  assert.equal(result.reason, "intentional-silence");
  assert.deepEqual(recalls, [{ request: "次の依頼", fireId: result.fireId, stateAtEmit: "idle" }]);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(fakeSpeak.spoken, []);
  assert.deepEqual(buffer.all().map(({ speaker }) => speaker), ["you"]);
});

test("一括: 目印が 2 つなら 2 回渡す・目印なしなら渡さない・空の頼みは渡さない", { timeout: 5000 }, async () => {
  const replies = ["見てくる<recall A><recall B>", "うん", "見てくる<recall>"];
  const { orch, recalls } = makeOrch(async () => ({ replyText: replies.shift() }));
  await orch.fire();
  await orch.fire();
  await orch.fire();
  assert.deepEqual(recalls.map((r) => r.request), ["A", "B"]);
  orch.dispose();
});

test("発話を待っている間に場が切り替わった Fire の recall は渡さない", { timeout: 5000 }, async () => {
  let buffer = bufferWithYou();
  const asked = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const { orch, recalls } = makeOrch(() => {
    asked.resolve();
    return answer.promise;
  }, {
    getBuffer: () => buffer,
    canRequestRecall: (origin) => origin === buffer
  });
  try {
    const fire = orch.fire();
    await asked.promise;
    buffer = bufferWithYou("次の場");
    answer.resolve({ replyText: "探すね<recall 前の場の話>" });
    assert.equal((await fire).fired, true);
    assert.deepEqual(recalls, []);
  } finally {
    orch.dispose();
  }
});

test("recall 担当を待たず次の Fire が会話し、待機分は新規担当で実行され結果が戻る", { timeout: 5000 }, async () => {
  const inputs = [];
  const replies = ["探すね<recall 宝箱><recall ボス>", "話を続けよう", "記録を読んだよ"];
  const { orch, buffer } = makeOrch(async (input) => {
    inputs.push(input);
    return { replyText: replies.shift() };
  }, { onRecallRequest: ({ request }) => desk.request(request) });
  const workers = [];
  const desk = createRecallDesk({
    runRecall: (job) => runRecall({
      ...job,
      dir: "C:/memory",
      create(options) {
        const reply = Promise.withResolvers();
        const worker = { options, reply, content: "", disposed: false };
        workers.push(worker);
        return {
          ask(content) {
            worker.content = content;
            return reply.promise;
          },
          async dispose() { worker.disposed = true; }
        };
      }
    }),
    isBusy: () => orch.getState() !== "idle",
    isSelfFireOn: () => false,
    getEntries: () => buffer.all(),
    getName: () => "チャッピー",
    judge: async () => { throw new Error("自発 OFF では判定しない"); },
    fire: () => { throw new Error("自発 OFF では発火しない"); },
    defer: (text) => { orch.deferInstruction(text); }
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  try {
    assert.equal((await orch.fire()).replyText, "探すね");
    await settle();
    assert.equal(workers.length, 1);
    assert.match(workers[0].content, /頼みごと: 「宝箱」/);
    assert.equal(workers[0].options.ephemeral, true);
    assert.equal((await orch.fire()).replyText, "話を続けよう");
    assert.equal(workers[0].disposed, false);
    workers[0].reply.resolve({ replyText: "見つかった\n宝箱は右の部屋。" });
    await settle();
    assert.equal(workers[0].disposed, true);
    assert.equal(workers.length, 2);
    assert.match(workers[1].content, /頼みごと: 「ボス」/);
    workers[1].reply.resolve({ replyText: "見つかった\nボスは火山館。" });
    await settle();
    assert.equal(workers[1].disposed, true);
    await orch.fire();
    assert.match(inputs[2], /宝箱は右の部屋。/);
    assert.match(inputs[2], /ボスは火山館。/);
  } finally {
    for (const worker of workers) worker.reply.resolve({ replyText: "見つからなかった" });
    desk.dispose();
    orch.dispose();
  }
});

test("逐次: delta で読んだ依頼 から目印を拾う（最後の replyText に無くても逐次の部品が読んだものを使う）", { timeout: 5000 }, async () => {
  const { orch, recalls } = makeOrch(async (_input, askOptions) => {
    askOptions.onTextDelta("見てくる。<rec");
    askOptions.onTextDelta("all 前回の");
    askOptions.onTextDelta(" ボス>");
    // 逐次の部品が拾ったことを確かめるため、最後の replyText には目印を入れない。
    return { replyText: "見てくる。" };
  });
  const result = await orch.fire();
  assert.equal(result.fired, true);
  assert.deepEqual(recalls.map((r) => r.request), ["前回の ボス"]);
  orch.dispose();
});

test("逐次（本物の運び手）: 文ごとの読み上げでも目印は声に出ず、鳴り終わったあとに渡す", { timeout: 5000 }, async () => {
  const player = createFakeStreamPlayer();
  const engine = createFakeVoiceEngine({ synthesizeImpl: (text) => (async function* () { yield* defaultFakeChunks(text); })() });
  const recalls = [];
  const buffer = bufferWithYou();
  const accepted = async () => ({ result: "accepted", error: null, rttMs: 1 });
  const orch = createFireOrchestrator({
    getBuffer: () => buffer,
    session: {
      async ask(_input, askOptions) {
        askOptions.onTextDelta("見てくる。");
        askOptions.onTextDelta("<recall 前回");
        askOptions.onTextDelta("のボス>");
        return { replyText: "見てくる。<recall 前回のボス>" };
      }
    },
    channel: { openSpeech: accepted, appendSpeech: accepted, endSpeech: accepted, sendSet: accepted },
    player,
    progressivePlayback: true,
    speechStreamerFactory: (options) => createSpeechStreamer({ ...options, engine }),
    onRecallRequest: (info) => recalls.push(info)
  });
  const firePromise = orch.fire();
  for (let i = 0; i < 10 && player.opened.length === 0; i += 1) await new Promise((r) => setImmediate(r));
  assert.equal(player.opened.length, 1);
  assert.equal(recalls.length, 0, "鳴り終わる前には渡さない");
  player.emitFor("started", 0);
  player.emitFor("ended", 0);
  const result = await firePromise;
  assert.equal(result.fired, true);
  assert.equal(result.replyText, "見てくる。");
  assert.deepEqual(recalls.map((r) => r.request), ["前回のボス"]);
  orch.dispose();
});

test("渡さない返事: ask の失敗・NG で没・in-flight のキル", { timeout: 5000 }, async () => {
  // ask の失敗。
  const failed = makeOrch(async (_input, askOptions) => {
    askOptions.onTextDelta("見てくる。<recall A>\n");
    throw new Error("turn failed");
  });
  assert.equal((await failed.orch.fire()).reason, "error");
  assert.deepEqual(failed.recalls, []);
  failed.orch.dispose();

  // NG で没。
  const ng = makeOrch(async () => ({ replyText: `${NG_WORDS[0]}<recall A>` }));
  assert.equal((await ng.orch.fire()).reason, "ng-blocked");
  assert.deepEqual(ng.recalls, []);
  ng.orch.dispose();

  // ask の後にキル。
  /** @type {any} */
  let orchRef = null;
  const killedCase = makeOrch(async () => {
    await orchRef.kill();
    return { replyText: "見てくる<recall A>" };
  });
  orchRef = killedCase.orch;
  assert.equal((await killedCase.orch.fire()).reason, "killed-inflight");
  assert.deepEqual(killedCase.recalls, []);
  killedCase.orch.dispose();
});

test("deferInstruction: 次の ask の先頭に 1 回だけ黙って前置きし、会話ログには残らない", { timeout: 5000 }, async () => {
  const inputs = [];
  const { orch, buffer } = makeOrch(async (input) => {
    inputs.push(input);
    return { replyText: "うん" };
  });
  assert.equal(orch.deferInstruction("[内部の会話継続情報: 記録の要約]"), true);
  assert.equal(orch.deferInstruction("   "), false, "空は積まない");
  await orch.fire();
  await orch.fire();
  assert.ok(inputs[0].startsWith("[内部の会話継続情報: 記録の要約]\n\n"), "1 回目の ask の先頭");
  assert.ok(!inputs[1].includes("記録の要約"), "2 回目には付かない");
  assert.ok(!buffer.all().some((e) => e.text.includes("記録の要約")), "会話ログには残らない");
  orch.dispose();
  assert.equal(orch.deferInstruction("x"), false, "dispose 後は積まない");
});

test("deferInstruction: この 1 発の指示（fire({instruction})）より前・progressive correction より後ろ、上限 3 件", { timeout: 5000 }, async () => {
  const inputs = [];
  const { orch } = makeOrch(async (input) => {
    inputs.push(input);
    return { replyText: "うん" };
  });
  for (const n of [1, 2, 3, 4]) orch.deferInstruction(`note${n}`);
  await orch.fire({ instruction: "[内部の指示: 思い出しの結果]" });
  const text = inputs[0];
  assert.ok(!text.includes("note1"), "古い方から捨てる");
  assert.ok(text.indexOf("note2") < text.indexOf("note4"));
  assert.ok(text.indexOf("note4") < text.indexOf("[内部の指示: 思い出しの結果]"));
  assert.ok(!text.includes(PROGRESSIVE_CONTINUITY_INSTRUCTION));
  orch.dispose();
});

for (const streamed of [false, true]) {
  test("両担当へ出現順に一度ずつ渡し、依頼以外を発話・記録する streamed=" + streamed, async () => {
    const calls = [];
    const replyText = "見るね<local_task A 3>2 の条件><recall 前回>3 > 2。<smile><local_task B><recall C><未知>";
    const text = "見るね3 > 2。<smile><未知>";
    const { orch, fakeSpeak, buffer } = makeOrch(async (_input, options) => {
      if (streamed) {
        for (const ch of replyText) options.onTextDelta(ch);
        options.onTextDone();
        options.onTextDone();
      }
      assert.deepEqual(calls, []);
      return { replyText };
    }, {
      onRecallRequest: ({ request }) => calls.push(["recall", request]),
      onLocalTaskRequest: ({ request }) => calls.push(["local", request])
    });
    try {
      assert.equal((await orch.fire()).replyText, text);
      assert.deepEqual(fakeSpeak.spoken, [text]);
      assert.deepEqual(buffer.all().filter(({ speaker }) => speaker === "soul").map((e) => e.text), [text]);
      assert.deepEqual(calls, [["local", "A 3>2 の条件"], ["recall", "前回"], ["local", "B"], ["recall", "C"]]);
    } finally {
      orch.dispose();
    }
  });
}

for (const mode of ["kill/revive", "dispose", "failed", "blocked"]) {
  test("破棄した逐次生成の両依頼を実行しない " + mode, { timeout: 5000 }, async () => {
    const tasks = [];
    let first = true;
    const { orch, recalls } = makeOrch(async (_input, options) => {
      if (!first) return { replyText: "新しい返事<recall 新しい頼み>" };
      first = false;
      const replyText = "見るね<recall 古い><local_task 古い>\n" + (mode === "blocked" ? NG_WORDS[0] : "");
      options.onTextDelta(replyText);
      options.onTextDone();
      if (mode === "failed") throw new Error("generation failed");
      if (mode === "dispose") orch.dispose();
      if (mode === "kill/revive") {
        await orch.kill();
        orch.revive();
      }
      return { replyText };
    }, { onLocalTaskRequest: (info) => tasks.push(info) });
    try {
      assert.equal((await orch.fire()).fired, false);
      assert.deepEqual(recalls, []);
      assert.deepEqual(tasks, []);
      if (mode !== "dispose") {
        assert.equal((await orch.fire()).fired, true);
        assert.deepEqual(recalls.map(({ request }) => request), ["新しい頼み"]);
        assert.deepEqual(tasks, []);
      }
    } finally {
      orch.dispose();
    }
  });
}

test("生成は完了し音声合成だけが失敗した場合は依頼を維持する", async () => {
  const { orch, recalls } = makeOrch(async () => ({ replyText: "調べるね<recall 前回>" }), {
    speakImpl: async () => { throw new Error("synthesis failed"); }
  });
  try {
    assert.equal((await orch.fire()).reason, "error");
    assert.deepEqual(recalls.map(({ request }) => request), ["前回"]);
  } finally {
    orch.dispose();
  }
});

// 実際の運び手まで通し、通常の会話行・合成に渡した本文・両担当への依頼を別々に確認する。
async function checkDelivery(replyText, speechText, requests, messages = null) {
  const engine = createFakeVoiceEngine();
  const calls = [];
  const enqueued = [];
  const { orch, fakeSpeak, buffer } = makeOrch(async (_input, options) => {
    for (const message of messages ?? []) {
      options.onTextDelta(message);
      options.onTextDone();
      options.onTextDone();
      if (message.startsWith("先に<")) assert.equal(enqueued[0], "先に");
      assert.deepEqual(calls, []);
    }
    return { replyText };
  }, {
    player: createFakeStreamPlayer({ autoStart: true, autoEnd: true }),
    channel: createFakeSpeechChannel(),
    engine,
    progressivePlayback: !!messages,
    onProgressiveSentence: ({ text }) => enqueued.push(text),
    onRecallRequest: ({ request }) => calls.push(["recall", request]),
    onLocalTaskRequest: ({ request }) => calls.push(["local_task", request])
  });
  try {
    const result = await orch.fire();
    assert.equal(result.replyText, speechText, result.message ?? replyText);
    assert.equal(messages ? engine.requests.map(({ text }) => text).join("") : fakeSpeak.spoken.join(""), speechText, replyText);
    assert.deepEqual(buffer.all().filter(({ speaker }) => speaker === "soul").map(({ text }) => text), [speechText]);
    assert.deepEqual(calls, requests, replyText);
  } finally {
    orch.dispose();
  }
}

for (const word of ["recall", "local_task"]) {
  test(word + " の終端を後続本文の比較、未完に続く山括弧、依頼内の比較と区別する", async () => {
    for (const [tail, after, request] of [
      ["資料1>3 > 2 だし、4 > 3 だ。", "3 > 2 だし、4 > 3 だ。", "資料1"],
      ["A>3>2>1だ。", "3>2>1だ。", "A"],
      ["本命A<nod>またね", "<nod>またね", null],
      ["表1<look-camera>次", "<look-camera>次", null],
      ["本命A<custom>またね", "<custom>またね", null],
      ["気温 > 30 の記録>後。", "後。", "気温 > 30 の記録"],
      ["x>0 かつ y<1 の行>後。", "後。", "x>0 かつ y<1 の行"],
      ["a<b の話>後。", "後。", "a<b の話"],
      ["3>2 の話>後。", "後。", "3>2 の話"]
    ]) {
      const reply = "先に<" + word + " " + tail;
      const expected = request ? [[word, request]] : [];
      await checkDelivery(reply, "先に" + after, expected);
      await checkDelivery(reply, "先に" + after, expected, reply.split(""));
    }
  });

  test(word + " の後ろに数字と短い山括弧があっても、本文と次の依頼を保つ", async () => {
    const next = word === "recall" ? "local_task" : "recall";
    for (const after of ["3<a>", " 3<a>", "3 <1>", "3<s\u200bmile>", " 3 <b 備考>"]) {
      const reply = "先に<" + word + " A>" + after + "後。<" + next + " B>";
      const expected = [[word, "A"], [next, "B"]];
      await checkDelivery(reply, "先に" + after + "後。", expected);
      await checkDelivery(reply, "先に" + after + "後。", expected, reply.split(""));
    }
  });

  test(word + " を複数の agentMessage に分け、各締めを重複通知しても依頼は漏れず一度だけ届く", async () => {
    const reply = "先に<" + word + " 予定>またね。";
    for (let i = 3; i <= reply.indexOf(">") + 1; i += 1) {
      await checkDelivery(reply, "先にまたね。", [[word, "予定"]], [reply.slice(0, i), reply.slice(i)]);
    }
    await checkDelivery("先に<" + word + " 秘密", "先に", [], ["先に<", word, " 秘密"]);
    await checkDelivery("先に<" + word + " A>", "先に", [[word, "A"]], ["先に<" + word, " A", ">"]);
  });

  test(word + " の前後で同じ合成文に含まれる NG 語は送出せず、依頼も破棄する", async () => {
    const marker = "<" + word + " 用件>";
    for (const replyText of [marker + NG_WORDS[0], NG_WORDS[0] + marker]) {
      const tasks = [];
      const engine = createFakeVoiceEngine();
      const { orch, recalls } = makeOrch(async (_input, options) => {
        for (const ch of replyText) options.onTextDelta(ch);
        options.onTextDone();
        return { replyText };
      }, {
        engine, player: createFakeStreamPlayer({ autoEnd: true }), channel: createFakeSpeechChannel(),
        progressivePlayback: true, onLocalTaskRequest: (info) => tasks.push(info)
      });
      try {
        assert.equal((await orch.fire()).reason, "ng-blocked");
        assert.deepEqual(engine.requests, []);
        assert.deepEqual(recalls, []);
        assert.deepEqual(tasks, []);
      } finally {
        orch.dispose();
      }
    }
  });
}
