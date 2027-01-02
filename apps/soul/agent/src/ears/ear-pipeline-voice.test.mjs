// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEarPipeline } from "./ear-pipeline.mjs";
import { createEarBundle } from "./ear-bundle.mjs";
import { createTranscriptBuffer } from "./transcript-buffer.mjs";
import { createFireScheduler } from "../mind/fire-scheduler.mjs";
import { concatInt16, int16ToBytesLE, silencePcm, sinePcm } from "./fixtures-audio.mjs";

// 声の直観の結線: 付いた印に、一言の行き先がどの経路でも一度だけ返ること。

const KNOWN = { version: 1, levels: [[500, 4000], [699, 300]], loud: [[700, 300]], pitch: [[174, 200]] };

/** @param {() => boolean} done */
async function until(done) {
  const from = Date.now();
  while (!done()) {
    if (Date.now() - from > 3000) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** @param {any} [options] */
async function makeEar({ voice = {}, transcribe = async () => ({ text: "うわっ", rawText: "" }), onExit, ...options } = {}) {
  /** @type {any[]} */ const marks = [];
  /** @type {any[]} */ const words = [];
  /** @type {any[]} */ const diagnostics = [];
  /** @type {any[]} */ const order = [];
  /** @type {any} */ let capture;
  /** @type {any} */ let server;
  const quiet = { ready: Promise.resolve(), baseUrl: "http://127.0.0.1:0", dispose() {} };
  const pipeline = createEarPipeline(/** @type {any} */ ({
    captureFactory: (/** @type {any} */ o) => ((capture = o), { dispose() {} }),
    vadFactory: () => ({
      async init() {}, reset() {}, async dispose() {},
      process: async (/** @type {Float32Array} */ f) => (f.some((v) => Math.abs(v) > 0.1) ? 0.9 : 0.05)
    }),
    serverFactory: (/** @type {any} */ o) => ((server = o), quiet),
    localSttFactory: (/** @type {any} */ o) => ((server = o), { ...quiet, transcribe }),
    transcribeImpl: transcribe,
    onDiagnostic: (/** @type {any} */ d) => diagnostics.push(d),
    voice: voice && {
      speakerId: "a", getLevel: () => "standard", store: { load: () => KNOWN, save() {} },
      onMark: (/** @type {any} */ m) => marks.push(m),
      onWords: (/** @type {any} */ w) => { words.push(w); order.push("words"); },
      onStatus() {}, ...voice
    },
    onTranscriptionIdle: () => order.push("idle"),
    ...options,
    segmenter: { minSpeechMs: 100, minSilenceMs: 64, speechPadMs: 0, ...options.segmenter }
  }));
  await pipeline.start();
  const feed = (/** @type {Int16Array[]} */ ...parts) => capture.onPcm(int16ToBytesLE(concatInt16(...parts)));
  return {
    pipeline, marks, words, diagnostics, order, feed, capture: () => capture, server: () => server,
    /** 印の後の2秒を空けてから一言。 */
    speak: (ms = 320) => feed(silencePcm({ durationMs: 2400 }), sinePcm({ freq: 300, durationMs: ms }), silencePcm({ durationMs: 160 })),
    /** 畳んだ後も含めて、印と行き先が一対一か。 */
    async finish() {
      await pipeline.dispose();
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(words.map((w) => w.id).sort(), marks.map((m) => m.id).sort());
      return words.map((w) => [w.outcome, w.text, w.seq, w.reason]);
    }
  };
}
const gate = () => Promise.withResolvers();

test("ear voice: 積んだ一言は文字と seq を返し、合図より前に届く", async () => {
  const ear = await makeEar();
  ear.speak();
  await until(() => ear.order.includes("idle"));
  assert.deepEqual(ear.order, ["words", "idle"]);
  assert.ok(ear.marks[0].tMs >= 2400 && ear.marks[0].tMs < 2500);
  assert.deepEqual(await ear.finish(), [["heard", "うわっ", 0, null]]);
});

test("ear voice: 空・失敗・listener の例外", async () => {
  const replies = [async () => ({ text: " " }), async () => { throw new Error("boom"); }, async () => ({ text: "三" })];
  const ear = await makeEar({ transcribe: () => /** @type {any} */ (replies.shift())() });
  ear.pipeline.transcriptBuffer.onAppend(() => { throw new Error("listener"); });
  for (let n = 1; n <= 3; n += 1) {
    ear.speak();
    await until(() => ear.words.length === n);
  }
  assert.deepEqual(await ear.finish(),
    [["lost", null, null, "blank"], ["lost", null, null, "failed"], ["heard", "三", 0, null]]);
});

test("ear voice: 見張りで諦めた後に文字が届いても、返すのは一度だけ", async () => {
  const late = gate();
  const ear = await makeEar({ transcribe: () => late.promise, asr: { utteranceTimeoutMs: 30 } });
  ear.speak();
  await until(() => ear.words.length === 1);
  late.resolve({ text: "遅い" });
  assert.deepEqual(await ear.finish(), [["lost", null, null, "failed"]]);
});

test("ear voice: あふれ・文字起こしの停止・停止した後の一言", async () => {
  const first = gate();
  const ear = await makeEar({ transcribe: () => first.promise, asr: { queueMax: 1 } });
  ear.speak();
  ear.speak();
  ear.speak();
  await until(() => ear.words.length === 1);
  assert.deepEqual([ear.words[0].id, ear.words[0].reason], [ear.marks[1].id, "overflow"]);
  ear.server().onExit({ code: 1, signal: null });
  assert.deepEqual([ear.words[1].id, ear.words[1].reason], [ear.marks[2].id, "asrDown"]);
  first.reject(new Error("gone"));
  ear.speak();
  await until(() => ear.words.length === 4);
  assert.deepEqual((await ear.finish()).map((w) => w[3]).sort(), ["asrDown", "asrDown", "failed", "overflow"]);
});

test("ear voice: 咳として捨てた一言は文字つきで discarded、子の停止は lost", async () => {
  const waiting = gate();
  let n = 0;
  const ear = await makeEar({
    stt: { engine: "zipformer" },
    transcribe: () => ((n += 1) === 1 ? Promise.resolve({ text: "うん", rawText: "", speech: 0.01 }) : waiting.promise)
  });
  ear.speak();
  await until(() => ear.words.length === 1);
  ear.speak();
  ear.speak();
  await until(() => ear.marks.length === 3 && !ear.pipeline.isDisposed() && /** @type {any} */ (ear.pipeline.stats()).asrQueue === 1);
  ear.server().onExit({ code: 1, signal: null });
  waiting.reject(new Error("gone"));
  await until(() => ear.words.length === 3);
  assert.deepEqual(await ear.finish(),
    [["discarded", "うん", null, "cough"], ["lost", null, null, "asrDown"], ["lost", null, null, "failed"]]);
});

test("ear voice: 短すぎた声・切り出せない音", async () => {
  const short = await makeEar({ segmenter: { minSpeechMs: 500 } });
  short.speak(320);
  await until(() => short.words.length === 1);
  assert.deepEqual(await short.finish(), [["lost", null, null, "tooShort"]]);

  const empty = await makeEar({ ringMs: 100, segmenter: { minSilenceMs: 400 } });
  empty.feed(silencePcm({ durationMs: 320 }), sinePcm({ freq: 300, durationMs: 320 }), silencePcm({ durationMs: 640 }));
  await until(() => empty.words.length === 1);
  assert.ok(empty.diagnostics.some((d) => d.type === "emptyCut"));
  assert.deepEqual(await empty.finish(), [["lost", null, null, "empty"]]);
});

test("ear voice: 長い話の分割では、重なる範囲でも印はそれぞれの一言に一度だけ結ばれる", async () => {
  let n = 0;
  const ear = await makeEar({
    segmenter: { speechPadMs: 200, maxSpeechMs: 2112, minSpeechMs: 300 },
    transcribe: async () => ({ text: `${(n += 1)}`, rawText: "" })
  });
  ear.feed(silencePcm({ durationMs: 320 }), sinePcm({ freq: 300, durationMs: 6600 }), silencePcm({ durationMs: 320 }));
  await until(() => ear.words.length >= 3 && ear.words.length === ear.marks.length);
  const ends = ear.pipeline.transcriptBuffer.all();
  assert.ok(ends[1].startMs < ends[0].endMs, "範囲は重なっている");
  for (const word of ear.words) {
    const mark = ear.marks.find((m) => m.id === word.id);
    const entry = ends.find((e) => e.seq === word.seq);
    assert.ok(entry && entry.text === word.text && entry.startMs <= mark.tMs && mark.tMs <= entry.endMs);
  }
  await ear.finish();
});

test("ear voice: 取り込みが途切れたら話の途中の印だけ手放し、文字を待つ印は残す", async () => {
  const first = gate();
  const ear = await makeEar({ transcribe: () => first.promise });
  ear.speak();
  ear.feed(silencePcm({ durationMs: 2400 }), sinePcm({ freq: 300, durationMs: 320 }));
  ear.capture().onExit({ code: 1, signal: null, restarting: true });
  await until(() => ear.words.length === 1);
  assert.deepEqual([ear.words[0].id, ear.words[0].reason], [ear.marks[1].id, "captureExit"]);
  first.resolve({ text: "先", rawText: "" });
  await until(() => ear.words.length === 2);
  assert.deepEqual([ear.words[1].id, ear.words[1].text], [ear.marks[0].id, "先"]);
  await ear.finish();
});

test("ear voice: 話している途中・文字を待つ途中で畳んでも lost を返す", async () => {
  const first = gate();
  const ear = await makeEar({ transcribe: () => first.promise });
  ear.speak();
  ear.feed(silencePcm({ durationMs: 2400 }), sinePcm({ freq: 300, durationMs: 320 }));
  await until(() => ear.marks.length === 2);
  await ear.pipeline.dispose();
  first.resolve({ text: "遅い", rawText: "" });
  assert.deepEqual(await ear.finish(), [["lost", null, null, "disposed"], ["lost", null, null, "disposed"]]);
});

test("ear voice: callback が投げても耳は続き、切・未指定・ElevenLabs では何もしない", async () => {
  const boom = () => { throw new Error("boom"); };
  const ear = await makeEar({ voice: { onMark: boom, onWords: boom, onStatus: boom } });
  ear.speak();
  ear.speak();
  await until(() => ear.pipeline.transcriptBuffer.size() === 2);
  assert.deepEqual(ear.diagnostics, []);
  await ear.pipeline.dispose();

  let loads = 0;
  const store = { load: () => { loads += 1; return KNOWN; }, save: boom };
  for (const options of [
    { voice: { getLevel: () => "off", store } },
    { voice: null },
    { voice: { store }, stt: { engine: "elevenlabs", apiKey: "test" },
      sttFactory: () => ({ async connect() {}, sendPcm() {}, dispose() {} }) }
  ]) {
    const other = await makeEar(options);
    other.speak();
    await until(() => /** @type {any} */ (other.pipeline.stats()).speechEnds === 1);
    assert.equal(other.marks.length, 0);
    await other.pipeline.dispose();
  }
  assert.equal(loads, 1, "ElevenLabs では作らない");
});

test("ear voice: 正本の購読者が同期で返事を始めても、気になった一言が先に届く（本物の正本・発火の予定・耳の束）", async () => {
  /** @type {any[]} */ const log = [];
  const transcriptBuffer = createTranscriptBuffer();
  const bundle = createEarBundle();
  const scheduler = createFireScheduler({ onFireRequest: ({ kind }) => { log.push(["fire", kind]); } });
  scheduler.setEnabled(true);
  const names = ["a", "b"];
  const ears = [];
  for (const name of names) {
    const ear = await makeEar({
      transcriptBuffer, transcribe: async () => ({ text: `うわっ、コーディ見て ${name}`, rawText: "" }),
      voice: { onWords: (/** @type {any} */ w) => { log.push([name, w.outcome, w.text, w.seq]); ear.words.push(w); } }
    });
    bundle.add(name, ear.pipeline);
    ears.push(ear);
  }
  transcriptBuffer.onAppend((entry) => {
    // 同じ時刻・同じ文字の、別の話者の行が途中で積まれても取り違えない。
    if (entry.speaker === "you") {
      transcriptBuffer.append({ startMs: entry.startMs, endMs: entry.endMs, text: entry.text, speaker: "viewer" });
    }
    bundle.voiceHeard(entry);
    bundle.voiceHeard(entry);
    log.push(["row", entry.speaker, entry.seq]);
    scheduler.handleTranscript(entry);
  });
  try {
    ears[0].speak();
    await until(() => ears[0].order.includes("idle"));
    assert.deepEqual(log, [
      ["row", "viewer", 1], ["a", "heard", "うわっ、コーディ見て a", 0], ["row", "you", 0], ["fire", "call"]
    ]);
    assert.equal(ears[1].words.length, 0);

    // 耳が積んでいない間の行と、ほかの耳が待っている間の行では何も起きない。
    log.length = 0;
    transcriptBuffer.append({ startMs: 0, endMs: 1e6, text: "別の行" });
    assert.deepEqual(log.filter(([name]) => names.includes(name)), []);
    await ears[0].finish();
    await ears[1].finish();
  } finally {
    scheduler.dispose();
    await bundle.dispose();
  }
});
