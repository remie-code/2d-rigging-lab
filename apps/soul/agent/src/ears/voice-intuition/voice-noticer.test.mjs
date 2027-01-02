// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createVoiceNoticer } from "./voice-noticer.mjs";
import { createUsualVoiceStore } from "./usual-voice-store.mjs";
import { sinePcm } from "../fixtures-audio.mjs";

/** もう覚えている声（大きい声は -30dBFS 前後、高さは約150Hz）。 */
const KNOWN = { version: 1, levels: [[500, 4000], [699, 300]], loud: [[700, 300]], pitch: [[174, 200]] };
const LOUD = sinePcm({ freq: 300, durationMs: 32, amplitude: 0.6 });
const SOFT = sinePcm({ freq: 150, durationMs: 32, amplitude: 0.01 });

/** @param {Partial<Parameters<typeof createVoiceNoticer>[0]>} [options] */
function makeNoticer(options = {}) {
  /** @type {any[]} */ const marks = [];
  /** @type {any[]} */ const words = [];
  /** @type {any[]} */ const states = [];
  let tMs = 0;
  const noticer = createVoiceNoticer({
    speakerId: "a", getLevel: () => "standard", store: { load: () => KNOWN, save() {} }, nowImpl: () => 1000 + tMs,
    onMark: (m) => marks.push(m), onWords: (w) => words.push(w), onStatus: (s) => states.push(s.state), ...options
  });
  return {
    noticer, marks, words, states, now: () => tMs,
    /** @param {Int16Array} frame */
    feed(frame, ms = 32, speaking = true) {
      for (const end = tMs + ms; tMs < end; tMs += 32) noticer.frame(frame, { tMs, speaking });
    }
  };
}

test("voice-noticer: 跳ねた瞬間に印を付け、2秒は次を出さず、一言を一度だけ返す", () => {
  const h = makeNoticer();
  h.feed(SOFT, 640);
  assert.deepEqual([h.marks.length, h.states], [0, ["ready"]]);
  h.feed(LOUD, 1600);
  assert.equal(h.marks.length, 1);
  const [mark] = h.marks;
  assert.equal(mark.speakerId, "a");
  assert.ok(mark.tMs >= 640 && mark.tMs < 740, `tMs ${mark.tMs}`);
  assert.equal(mark.atMs, 1000 + mark.tMs);
  assert.ok(mark.strength >= 2);
  h.noticer.utterance({ startMs: 0, endMs: mark.tMs, outcome: "heard", text: "前", seq: 1 });
  assert.equal(h.words.length, 0, "範囲の外の一言とは結ばない");
  h.noticer.utterance({ startMs: mark.tMs, endMs: h.now(), outcome: "heard", text: "うわっ", seq: 2 });
  h.noticer.utterance({ startMs: 0, endMs: 1e9, outcome: "lost" });
  h.noticer.cancelSpeech({ tMs: 0 });
  h.noticer.dispose();
  h.noticer.dispose();
  assert.deepEqual(h.words, [{ id: mark.id, outcome: "heard", text: "うわっ", seq: 2, reason: null }]);
});

test("voice-noticer: 短すぎた声と畳んだときは lost、音が途切れても文字を待つ印は残る", () => {
  const h = makeNoticer();
  h.feed(LOUD, 320);
  h.noticer.reset();
  assert.equal(h.words.length, 0);
  h.noticer.cancelSpeech({ tMs: h.now() });
  assert.equal(h.words.length, 0, "それより前の印は手放さない");
  h.noticer.cancelSpeech({ tMs: 0 });
  h.feed(SOFT, 3200);
  h.feed(LOUD, 320);
  h.noticer.dispose();
  h.feed(LOUD, 3200);
  assert.equal(h.marks.length, 2);
  assert.deepEqual(h.words.map((w) => [w.id, w.outcome, w.text, w.reason]),
    [[h.marks[0].id, "lost", null, "tooShort"], [h.marks[1].id, "lost", null, "disposed"]]);
});

test("voice-noticer: 話していない間と切の間は測らず、覚えず、印も出さない", () => {
  let level = /** @type {any} */ ("off");
  /** @type {any[]} */ const saved = [];
  const h = makeNoticer({ getLevel: () => level, store: { load: () => KNOWN, save: (_id, data) => saved.push(data) } });
  h.feed(LOUD, 70000);
  level = "standard";
  h.feed(LOUD, 3200, false);
  assert.deepEqual([h.marks.length, saved.length], [0, 0]);
  level = "off";
  h.noticer.dispose();
  assert.equal(saved.length, 0);
});

test("voice-noticer: 感度で線が変わる", () => {
  // 大きさだけで強さが2.25になる音（高さはいつもより低い）。-30dBFS の声に対して、標準偏差の下限 1.5dB × 2.25 × √2。
  const near = sinePcm({ freq: 125, durationMs: 32, amplitude: Math.SQRT2 * 10 ** ((-30 + 1.5 * 2.25 * Math.SQRT2) / 20) });
  const count = (/** @type {any} */ level) => {
    const h = makeNoticer({ getLevel: () => level });
    h.feed(near, 160);
    return h.marks.length;
  };
  assert.deepEqual([count("off"), count("low"), count("standard"), count("high"), count("broken")], [0, 0, 1, 1, 0]);
});

test("voice-noticer: callback と保存の失敗で止まらない", async () => {
  const boom = () => { throw new Error("boom"); };
  const h = makeNoticer({ onMark: boom, onWords: boom, onStatus: boom,
    store: { load: boom, save: () => Promise.reject(new Error("disk")) } });
  h.feed(LOUD, 70000);
  h.noticer.utterance({ startMs: 0, endMs: 1e9, outcome: "heard", text: "x", seq: 0 });
  h.noticer.dispose();
  makeNoticer({ getLevel: boom }).feed(LOUD, 320);
  await new Promise((r) => setImmediate(r));
});

test("voice-noticer: 人どうしで混ざらず、作り直しても覚えている", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "usual-voice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createUsualVoiceStore({ dir });
  /** @type {Promise<unknown>[]} */ const saves = [];
  const watched = { load: store.load, save: (/** @type {string} */ id, /** @type {any} */ data) => saves.push(store.save(id, data)) };
  // a は小さい声、b は大きい声。同じ音が a には跳ねた声で、b にはいつもの声。
  const talk = (/** @type {string} */ speakerId, /** @type {number} */ amplitude) => {
    const h = makeNoticer({ speakerId, store: watched });
    const states = h.states;
    const loud = sinePcm({ freq: 150, durationMs: 32, amplitude });
    for (let i = 0; i < 40; i += 1) { h.feed(sinePcm({ freq: 150, durationMs: 32, amplitude: amplitude / 10 }), 9600); h.feed(loud, 480); }
    h.noticer.dispose();
    return states;
  };
  assert.deepEqual(talk("a", 0.05), ["learning", "ready"]);
  assert.deepEqual(talk("b", 0.6), ["learning", "ready"]);
  await Promise.all(saves);

  const again = createUsualVoiceStore({ dir });
  const hear = (/** @type {string} */ speakerId) => {
    const h = makeNoticer({ speakerId, store: again });
    h.feed(sinePcm({ freq: 150, durationMs: 32, amplitude: 0.6 }), 320);
    return [h.states, h.marks.length];
  };
  assert.deepEqual(hear("a"), [["ready"], 1]);
  assert.deepEqual(hear("b"), [["ready"], 0]);
  assert.deepEqual(hear("c"), [["learning"], 0]);
});

test("voice-noticer: 畳んだ後はどの callback も呼ばない（callback の中で畳んだときも）", () => {
  for (const at of ["onStatus", "onMark", "onWords"]) {
    /** @type {string[]} */ const calls = [];
    const note = (/** @type {string} */ name) => () => {
      calls.push(name);
      if (name === at) { h.noticer.dispose(); calls.push("disposed"); }
    };
    const h = makeNoticer({ onStatus: note("onStatus"), onMark: note("onMark"), onWords: note("onWords") });
    h.feed(LOUD, 320);
    h.feed(SOFT, 2400);
    h.feed(LOUD, 320);
    h.noticer.utterance({ startMs: 0, endMs: 1e9, outcome: "heard", text: "x", seq: 0 });
    h.noticer.cancelSpeech({ tMs: 0 });
    h.noticer.reset();
    h.feed(LOUD, 3200);
    const marks = calls.filter((c) => c === "onMark").length;
    assert.equal(calls.filter((c) => c === "onWords").length, marks, at);
    assert.equal(marks, { onStatus: 0, onMark: 1, onWords: 2 }[at]);
    assert.ok(calls.slice(calls.indexOf("disposed")).every((c) => c === "disposed"), `${at}: ${calls}`);
  }
});
