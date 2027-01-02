import { test } from "node:test";
import assert from "node:assert/strict";
import { createFireOrchestrator } from "./fire-orchestrator.mjs";
import { createLlmSession } from "./llm-session.mjs";
import { prepareVisionInput } from "./vision-input.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createFakeSpeechChannel, createFakeVoiceEngine } from "../test-support/fake-voice-engine.mjs";
import { createFakeStreamPlayer } from "../test-support/fake-stream-player.mjs";

const NOTE = "今、ふと声が気になりました。あなた自身の直感です。";
const FREE = "話したいことがあれば、自然に話してください。黙って見守っていても構いません。";
const JOIN = "会話への返事を優先し、気になったことも一緒に考えてください。";
const LOOK = "今の画面を見て、直近の会話と合わせて自然に反応してください。";

const frame = (letter, capturedAtMs) => ({
  tick: capturedAtMs / 100, width: 320, height: 180, capturedAtMs, offsetMs: 0,
  jpegBase64: Buffer.from(letter).toString("base64")
});
const screen = (isCurrent = () => true, frames = [frame("M", 9900), frame("N", 12000)]) => ({ frames, isCurrent });
const eye = (isCurrent = () => true, frames = [frame("A", 9000), frame("B", 11000)]) => ({ frames, isCurrent });
const voice = (fields) => ({
  speakerId: "someone", atMs: 10000, readyAtMs: 12000, text: "うわっ", seq: 0, screen: null, isCurrent: () => true, ...fields
});

function setup(t, { reply = () => "<silent>", prepare = () => {}, ...options } = {}) {
  const buffer = createTranscriptBuffer();
  const say = (text, speaker) => buffer.append({ startMs: 0, endMs: 1, text, ...(speaker ? { speaker } : {}) }).entry.seq;
  const inputs = [], sent = [], asks = [], captures = [], diagnostics = [];
  const engine = createFakeVoiceEngine();
  const session = {
    conversationKey: () => "persistent",
    async ask(content, opts) {
      await prepare();
      const { input, included } = prepareVisionInput(content, opts.visionInput);
      opts.visionInput?.onDispatch(included);
      inputs.push(input);
      return { replyText: await reply(opts, inputs.length), usage: null };
    }
  };
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, session, progressivePlayback: true, channel: createFakeSpeechChannel(),
    player: createFakeStreamPlayer({ autoStart: true, autoEnd: true }), engine,
    captureImpl: async () => { captures.push(1); return { ...frame("C", 12500), elapsedMs: 1 }; },
    onVisionCaptured: (info) => sent.push(info), onAsk: (info) => asks.push(info),
    onDiagnostic: (event) => diagnostics.push(event.type), ...options
  });
  t.after(() => orch.dispose());
  const think = (fields, options = {}) => orch.fire({
    voice: voice(fields), intuitionOnly: true, canSpeakForIntuition: () => true, cause: { type: "voice-intuition" }, ...options
  });
  return { orch, buffer, say, inputs, sent, asks, captures, diagnostics, engine, think };
}

const images = (input) => typeof input === "string" ? [] : input.filter(({ type }) => type === "image")
  .map(({ source }) => Buffer.from(source.data, "base64").toString());
const words = (input) => typeof input === "string" ? input : input.find(({ type }) => type === "text").text;

test("声だけ: その瞬間と今の画面を添え、増分にある一言は繰り返さず指す", async (t) => {
  const f = setup(t);
  f.say("うわっ");
  f.say("見てるよ", "soul");
  f.say("ビームだよビーム");
  const result = await f.think({ screen: screen() });
  assert.equal(result.reason, "intentional-silence");
  assert.equal(result.vision, true);
  assert.deepEqual(images(f.inputs[0]), ["M", "N"]);
  assert.equal(words(f.inputs[0]), "you: うわっ\nsoul: 見てるよ\nyou: ビームだよビーム\n" + NOTE +
    "気になったのは、上の会話の「うわっ」という一言です。" +
    "最初の画像がその瞬間の画面で、最後の画像が今の画面です。" +
    "画像は古い順で、最初の画像からの経過時間（ミリ秒）は [0, 2100] です。" + FREE);
  assert.doesNotMatch(words(f.inputs[0]), /大声|大き|驚|叫|配信者|マイク/);
  assert.deepEqual(f.sent[0].frames.map(({ offsetMs }) => offsetMs), [-2100, 0]);
});

test("声だけ: その瞬間と今が同じ画像なら一枚だと示す", async (t) => {
  const f = setup(t);
  f.say("うわっ");
  await f.think({ screen: screen(() => true, [frame("M", 9900)]) });
  assert.deepEqual(images(f.inputs[0]), ["M"]);
  assert.match(words(f.inputs[0]), /「うわっ」という一言です。画像はその瞬間の画面で、今の画面でもあります。.*\[0\]/);
});

for (const kind of ["画面なし", "受理時に失効", "送信直前に失効", "不正な画像"]) {
  test("声だけ: 画像なしで続け、画像があると書かない " + kind, async (t) => {
    let current = kind !== "受理時に失効";
    const f = setup(t, { prepare: () => { current = false; }, reply: () => "どうしたの？" });
    f.say("うわっ");
    const held = kind === "画面なし" ? null : kind === "不正な画像" ? screen(() => true, [frame("", 9900)]) : screen(() => current);
    const result = await f.think({ screen: held });
    assert.equal(result.fired, true);
    assert.deepEqual(images(f.inputs[0]), []);
    assert.equal(words(f.inputs[0]), "you: うわっ\n" + NOTE + "気になったのは、上の会話の「うわっ」という一言です。" + FREE);
    assert.deepEqual(f.sent, []);
    assert.deepEqual(f.asks.map(({ vision }) => vision), [false]);
    assert.deepEqual(f.captures, []);
  });
}

test("渡し済みの一言と seq のない一言は文字で補う", async (t) => {
  const f = setup(t, { reply: () => "うん。" });
  const seq = f.say("うわっ");
  await f.orch.fire();
  await f.think({ seq });
  assert.doesNotMatch(words(f.inputs[1]), /you: うわっ|上の会話/);
  assert.match(words(f.inputs[1]), /気になったのは、少し前の一言「うわっ」です。/);
  f.say("ビームだよ");
  await f.think({ seq: null, text: "うおお" });
  assert.match(words(f.inputs[2]), /you: ビームだよ\n.*少し前の一言「うおお」です。/);
});

test("空の会話窓でも声の直感は落ちない", async (t) => {
  const f = setup(t);
  assert.equal((await f.think({ seq: null })).reason, "intentional-silence");
  assert.equal(words(f.inputs[0]), NOTE + "気になったのは、少し前の一言「うわっ」です。" + FREE);
  assert.equal((await f.orch.fire({ voice: voice({ seq: null }), cause: { type: "manual" } })).reason, "intentional-silence");
});

test("目と耳: 画像を古い順に一度ずつ並べ、どれがどの瞬間かと順番だけを示す", async (t) => {
  const f = setup(t);
  f.say("うわっ");
  await f.think({ screen: screen(() => true, [frame("B", 11000), frame("N", 12000)]), atMs: 11050 }, { intuition: eye() });
  assert.deepEqual(images(f.inputs[0]), ["A", "B", "N"]);
  assert.equal(words(f.inputs[0]), "you: うわっ\n今、ふと画面の変化が気になり、そのあと声も気になりました。どちらもあなた自身の直感です。" +
    "気になったのは、上の会話の「うわっ」という一言です。" +
    "画像は古い順で、最初の画像からの経過時間（ミリ秒）は [0, 2000, 3000] です。" +
    "画面の変化が気になった瞬間は1枚目、声が気になった瞬間は2枚目、今の画面は最後の画像です。" + FREE);
});

test("目と耳: 声が先のときと、声に画面がないとき", async (t) => {
  const f = setup(t);
  await f.think({ seq: null, atMs: 8000, screen: screen(() => true, [frame("M", 7900), frame("N", 12000)]) }, { intuition: eye() });
  assert.deepEqual(images(f.inputs[0]), ["M", "A", "B", "N"]);
  assert.match(words(f.inputs[0]), /^今、ふと声が気になり、そのあと画面の変化も.*変化が気になった瞬間は2枚目、声が気になった瞬間は1枚目/);
  await f.think({ seq: null }, { intuition: eye() });
  assert.deepEqual(images(f.inputs[1]), ["A", "B"]);
  assert.match(words(f.inputs[1]), /瞬間は1枚目で、残りはその後の様子です。/);
});

for (const gone of ["eye", "screen", "voice", "both-screens", "all"]) {
  test("目と耳: 送信直前に失効した側の画像と文だけを外す " + gone, async (t) => {
    let stale = false;
    const alive = (...names) => () => !(stale && names.includes(gone));
    const records = [];
    const f = setup(t, { prepare: () => { stale = true; }, getScreenRecorder: () => () => records.push(1) });
    const result = await f.think({
      seq: null, isCurrent: alive("voice", "all"), screen: screen(alive("screen", "both-screens", "all"))
    }, { intuition: eye(alive("eye", "both-screens", "all")) });
    if (gone === "all") {
      assert.equal(result.reason, "intuition-stale");
      assert.deepEqual(f.inputs, []);
      return;
    }
    const expected = { eye: ["M", "N"], screen: ["A", "B"], voice: ["A", "B"], "both-screens": [] }[gone];
    assert.deepEqual(images(f.inputs[0]), expected);
    assert.deepEqual(f.sent.flatMap(({ frames }) => frames).length, expected.length);
    const text = words(f.inputs[0]);
    assert.equal(text.includes("画面の変化"), !["eye", "both-screens"].includes(gone));
    assert.equal(text.includes("「うわっ」"), gone !== "voice");
    assert.equal(text.includes("画像"), expected.length > 0);
    if (gone === "voice") assert.equal(text, "今、ふと画面の変化が気になりました。あなた自身の直感です。" +
      "最初の画像がその瞬間で、残りはその後の様子です。画像は古い順で、最初の瞬間からの経過時間（ミリ秒）は [0, 2000] です。" + FREE);
  });
}

for (const type of ["call", "turn-end", "manual"]) {
  for (const vision of [undefined, "preferred"]) {
    test("通常の返事への合流: " + type + " vision=" + vision, async (t) => {
      const f = setup(t, { reply: () => "ビームだね。", getVisionTarget: () => "窓" });
      f.say("うわっ");
      const join = (fields) => f.orch.fire({ cause: { type }, vision, instruction: "通常指示", voice: voice(fields) });
      assert.equal((await join({ screen: screen() })).replyText, "ビームだね。");
      assert.deepEqual(images(f.inputs[0]), ["M", "N"]);
      assert.match(words(f.inputs[0]), /^通常指示\n\nyou: うわっ\n今、ふと声が/);
      assert.ok(words(f.inputs[0]).endsWith(JOIN));
      assert.equal(f.captures.length, 0);

      await join({ seq: null });
      assert.deepEqual(images(f.inputs[1]), vision ? ["C"] : [], "画面の付かない声は、通常の返事が見る画面を奪わない");
      assert.ok(words(f.inputs[1]).endsWith("「うわっ」です。" + JOIN + (vision ? "\n" + LOOK : "")));
    });
  }
}

test("合流: 撮影に失敗しても声を載せて返事する", async (t) => {
  const f = setup(t, {
    reply: () => "うん。", getVisionTarget: () => "窓", captureImpl: async () => ({ error: { kind: "failed", message: "x" } })
  });
  f.say("うわっ");
  assert.equal((await f.orch.fire({ vision: "preferred", voice: voice() })).fired, true);
  assert.deepEqual(images(f.inputs[0]), []);
  assert.match(words(f.inputs[0]), /今、ふと声が/);
  assert.doesNotMatch(words(f.inputs[0]), /画像|画面/);
});

for (const held of ["画面なし", "準備中に失効"]) {
  for (const outcome of ["撮れた", "撮影失敗", "対象なし"]) {
    test("手動で画面を見るときは声が合流しても自分で撮り、見えなければ中止する " + held + " " + outcome, async (t) => {
      let current = true;
      const accepted = [];
      const f = setup(t, {
        onFire: (info) => accepted.push(info.accepted),
        reply: () => "うん。", getVisionTarget: () => outcome === "対象なし" ? null : "窓",
        acquireFireResources: async () => { current = false; return {}; },
        ...(outcome === "撮影失敗" ? { captureImpl: async () => ({ error: { kind: "failed", message: "x" } }) } : {})
      });
      f.say("うわっ");
      const result = await f.orch.fire({
        vision: true, cause: { type: "manual" }, voice: voice({ screen: held === "画面なし" ? null : screen(() => current) })
      });
      assert.equal(f.orch.getState(), "idle");
      assert.equal(accepted.length, 1);
      if (outcome === "撮れた") {
        assert.equal(result.fired, true);
        assert.deepEqual(images(f.inputs[0]), ["C"]);
        assert.ok(words(f.inputs[0]).endsWith("「うわっ」という一言です。" + JOIN + "\n" + LOOK));
      } else {
        assert.equal(result.reason, outcome === "対象なし" ? "vision-no-target" : "vision-capture-failed");
        assert.deepEqual(f.inputs, []);
      }
    });
  }
}

test("引用は長ければ先頭だけにし、改行やかぎ括弧で文を崩さない", async (t) => {
  const f = setup(t);
  f.say("𠮷".repeat(31));
  await f.think();
  assert.match(words(f.inputs[0]), new RegExp("上の会話の「𠮷{30}…」という一言です。", "u"));
  const text = "「来る」\nって言った";
  const seq = f.say(text);
  await f.think({ seq, text });
  assert.match(words(f.inputs[1]), /上の会話の「『来る』 って言った」という一言です。/);
  await f.think({ seq, text });
  assert.match(words(f.inputs[2]), /少し前の一言「『来る』 って言った」です。/);
});

for (const when of ["受理前", "送信直前"]) {
  test("合流: 声が失効しても通常の返事は続く " + when, async (t) => {
    let current = when === "送信直前";
    const f = setup(t, { reply: () => "うん。", prepare: () => { current = false; } });
    f.say("うわっ");
    assert.equal((await f.orch.fire({ voice: voice({ isCurrent: () => current, screen: screen() }) })).fired, true);
    assert.deepEqual(images(f.inputs[0]), []);
    assert.equal(words(f.inputs[0]), "you: うわっ");
  });
}

test("声だけの失効は考えずに終わり、次の会話を妨げない", async (t) => {
  const f = setup(t, { reply: () => "うん。" });
  f.say("うわっ");
  assert.equal((await f.think({ isCurrent: () => false })).reason, "intuition-stale");
  assert.deepEqual(f.inputs, []);
  assert.equal((await f.orch.fire()).fired, true);
});

test("発話の許可がなければ声に出さず、次の会話で声になっていないと伝える", async (t) => {
  const f = setup(t, { reply: (_, n) => n === 1 ? "びっくりした！" : "うん。" });
  f.say("うわっ");
  const result = await f.think({}, { canSpeakForIntuition: () => false });
  assert.equal(result.reason, "intuition-muted");
  assert.match(words(f.inputs[0]), /今は声に出さずに見守り.*<silent> だけです。$/);
  assert.deepEqual(f.engine.requests, []);
  f.say("今のなに");
  await f.orch.fire();
  assert.match(words(f.inputs[1]), /声に出ていません/);
});

test("渡した後に30秒が過ぎても、本人が選んだ発話は止めない", async (t) => {
  let current = true;
  const f = setup(t, { reply: () => { current = false; return "今のなに？"; } });
  f.say("うわっ");
  assert.equal((await f.think({ isCurrent: () => current })).fired, true);
  assert.deepEqual(f.engine.requests.map(({ text }) => text), ["今のなに？"]);
});

test("声だけで考えるときは通常会話の音声・資料・保留を消費しない", async (t) => {
  const used = [];
  const f = setup(t, {
    getDirectAudioInput: () => { used.push("audio"); return null; },
    getTaskDocuments: () => { used.push("documents"); return []; },
    getChatMaterials: () => { used.push("materials"); return []; },
    getLocalTaskResults: () => { used.push("results"); return null; }
  });
  f.say("うわっ");
  f.orch.deferInstruction("次の会話だけ");
  const thinking = f.think();
  f.say("後から来た言葉");
  await thinking;
  assert.deepEqual(used, []);
  assert.doesNotMatch(words(f.inputs[0]), /次の会話だけ|後から来た言葉/);
  await f.orch.fire();
  assert.deepEqual([...new Set(used)].sort(), ["audio", "documents", "materials", "results"]);
  assert.match(words(f.inputs[1]), /次の会話だけ[^]*後から来た言葉/);
});

for (const only of [true, false]) {
  test("長期的直観と合流し、送信直前に画面が失効しても両方を渡す only=" + only, async (t) => {
    let current = true;
    const f = setup(t, { prepare: () => { current = false; } });
    f.say("うわっ");
    const longTerm = {
      date: "2026-12-01", source: "diary.md", excerpt: "白銀の城", occurrenceId: 1, isCurrent: () => true, received() {}
    };
    await f.orch.fire({ voice: voice({ screen: screen(() => current) }), longTerm, intuitionOnly: only, canSpeakForIntuition: () => true });
    assert.deepEqual(images(f.inputs[0]), []);
    assert.match(words(f.inputs[0]), /^ふと、日記の一節.*\n.*白銀の城.*\n\nyou: うわっ\n今、ふと声が/);
    assert.doesNotMatch(words(f.inputs[0]), /画像/);
  });
}

test("Claude の頭に、画像ありと直前に画面が失効した声を渡す", async (t) => {
  const seen = [];
  async function* queryImpl({ prompt }) {
    for await (const { message } of prompt) {
      seen.push(message.content);
      yield { type: "result", result: "はい。" };
    }
  }
  const session = createLlmSession({ skipEnvGuard: true, queryImpl });
  t.after(() => session.dispose());
  let current = true, expire = false;
  const ask = (content, options) => { if (expire) current = false; return session.ask(content, options); };
  const f = setup(t, { session: { ask }, acquireFireResources: () => ({ configuration: { brain: "claude" } }) });
  f.say("うわっ");
  await f.think({ screen: screen() });
  expire = true;
  await f.think({ screen: screen(() => current) });
  assert.deepEqual(seen.map(images), [["M", "N"], []]);
  // Claude は毎回、直近の窓を丸ごと渡す。
  assert.match(words(seen[1]), /^you: うわっ\nsoul: はい。\n今、ふと声が.*「うわっ」という一言です。話したい/);
});
