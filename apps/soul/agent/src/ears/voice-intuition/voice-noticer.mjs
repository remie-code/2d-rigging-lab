// @ts-check
import { randomUUID } from "node:crypto";
import { createUsualVoice } from "./usual-voice.mjs";
import { HOP_SAMPLES, SAMPLE_RATE, WINDOW_SAMPLES, levelOf, pitchOf } from "./voice-measure.mjs";

/** 感度 → 印を付ける強さ。切（off）は線を持たない。 */
const LINES = Object.freeze({ low: 2.5, standard: 2, high: 1.5 });
/** 話し声がこれだけ増えるごとに保存する（1分）。 */
const SAVE_EVERY = 1200;

/**
 * @typedef {"heard" | "discarded" | "lost"} WordsOutcome
 * @typedef {{ id: string; speakerId: string; atMs: number; tMs: number; strength: number }} VoiceMark
 * @typedef {{ id: string; outcome: WordsOutcome; text: string | null; seq: number | null; reason: string | null }} VoiceWords
 * @typedef {{ load: (speakerId: string) => unknown; save: (speakerId: string, data: any) => unknown }} UsualVoiceStore
 */

/**
 * ひとりの声が、その人のいつもの声から跳ねた瞬間に印を付け、その一言と結ぶ。
 * callback と store の例外は外へ出さない（耳を止めない）。
 *
 * 印の tMs は、跳ねたと分かったフレームの時刻（手本の50ms枠の始まりより最大50ms後）。一言の範囲の確定後に、
 * それより前の時刻の印が付くことはない。
 *
 * @param {object} options
 * @param {string} options.speakerId
 * @param {() => "off" | "low" | "standard" | "high"} options.getLevel
 * @param {UsualVoiceStore} [options.store] load は同期。
 * @param {(mark: VoiceMark) => void} [options.onMark]
 * @param {(words: VoiceWords) => void} [options.onWords] 印ごとに必ず一度。
 * @param {(status: { state: "learning" | "ready" }) => void} [options.onStatus] 測り始めたときと、変わったとき。
 * @param {() => number} [options.nowImpl]
 */
export function createVoiceNoticer({ speakerId, getLevel, store, onMark, onWords, onStatus, nowImpl = Date.now }) {
  const usual = createUsualVoice(attempt(() => store?.load(speakerId)));
  /** 測り終えていない音と、その先頭・次の枠の位置（音の時計・サンプル）。 */
  let pcm = new Int16Array(0);
  let from = 0;
  let hop = 0;
  let unsaved = 0;
  let disposed = false;
  /** @type {"learning" | "ready" | null} */
  let state = null;
  /**
   * 一言がまだ決まらない印。
   * @type {Array<{ id: string; tMs: number }>}
   */
  const waiting = [];

  function reportStatus() {
    const next = usual.ready() ? "ready" : "learning";
    if (next === state) return;
    state = next;
    attempt(() => onStatus?.({ state: next }));
  }

  function save() {
    if (unsaved === 0) return;
    unsaved = 0;
    attempt(() => store?.save(speakerId, usual.snapshot()));
  }

  /** @param {(mark: { tMs: number }) => boolean} belongs @param {Omit<VoiceWords, "id">} words */
  function settle(belongs, words) {
    // 一つずつ外してから返す（onWords の中で畳まれたら、残りは dispose が返し終えている）。
    for (let i; (i = waiting.findIndex(belongs)) >= 0;) {
      const [{ id }] = waiting.splice(i, 1);
      attempt(() => onWords?.({ id, ...words }));
    }
  }

  const lost = (/** @type {string} */ reason) =>
    ({ outcome: /** @type {const} */ ("lost"), text: null, seq: null, reason });

  return {
    /** @param {Int16Array} int16 @param {{ tMs: number; speaking: boolean }} info */
    frame(int16, { tMs, speaking }) {
      if (disposed) return;
      const level = attempt(getLevel);
      const line = LINES[/** @type {keyof typeof LINES} */ (level)];
      if (line === undefined) return;
      reportStatus();
      if (!speaking || disposed) return;
      const at = Math.round((tMs * SAMPLE_RATE) / 1000);
      // 続きの音でなければ、次の50msの枠から測り始める。
      if (at !== from + pcm.length) {
        pcm = new Int16Array(0);
        from = at;
        hop = Math.ceil(at / HOP_SAMPLES) * HOP_SAMPLES;
      }
      const joined = new Int16Array(pcm.length + int16.length);
      joined.set(pcm);
      joined.set(int16, pcm.length);
      const to = from + joined.length;
      for (; hop + WINDOW_SAMPLES <= to; hop += HOP_SAMPLES) {
        const window = joined.subarray(hop - from, hop - from + WINDOW_SAMPLES);
        const strength = usual.hear(hop / HOP_SAMPLES, levelOf(window), () => pitchOf(window), line);
        unsaved += 1;
        if (strength === null) continue;
        const mark = { id: randomUUID(), speakerId, atMs: nowImpl(), tMs, strength };
        waiting.push(mark);
        attempt(() => onMark?.(mark));
        if (disposed) return;
      }
      const keepFrom = Math.min(hop, to);
      pcm = joined.slice(keepFrom - from);
      from = keepFrom;
      reportStatus();
      if (unsaved >= SAVE_EVERY) save();
    },

    /**
     * 一言の行き先が決まった。startMs 以上 endMs 未満の、まだ決まっていない印に返す。
     * @param {{ startMs: number; endMs: number; outcome: WordsOutcome; text?: string | null; seq?: number | null; reason?: string | null }} utterance
     */
    utterance({ startMs, endMs, outcome, text = null, seq = null, reason = null }) {
      settle((mark) => mark.tMs >= startMs && mark.tMs < endMs, { outcome, text, seq, reason });
    },

    /**
     * tMs から後の声は一言にならなかった。
     * @param {{ tMs: number; reason?: string }} info
     */
    cancelSpeech({ tMs, reason = "tooShort" }) {
      settle((mark) => mark.tMs >= tMs, lost(reason));
    },

    /** 音が途切れた。測りかけの音だけ捨て、覚えた声と、文字を待つ印は残す。 */
    reset() {
      pcm = new Int16Array(0);
      from = -1; // 次のフレームは必ず測り始めから。
      usual.breakOff();
    },

    /** 待っている印に lost を返して終わる。この後は何が来ても、どの callback も呼ばない。 */
    dispose() {
      if (disposed) return;
      disposed = true;
      save();
      settle(() => true, lost("disposed"));
    }
  };
}

/**
 * 渡された関数の例外と、返した Promise の失敗を外へ出さない。
 * @template T @param {() => T} run @returns {T | undefined}
 */
function attempt(run) {
  try {
    const result = run();
    if (result instanceof Promise) result.catch(() => {});
    return result;
  } catch {
    return undefined;
  }
}
