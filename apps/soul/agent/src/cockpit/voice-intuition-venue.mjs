// @ts-check
import { createVoiceExperience } from "./voice-experience.mjs";

/** この PC のマイクで話す人。Discord の人は文字起こしと同じユーザー id を使う。 */
export const LOCAL_SPEAKER_ID = "local";

/**
 * 場と、声の直観の間をつなぐ。耳に渡す口を作り、印を考える機会へ回し、記録を出す。
 * connected が偽の間は印を記録するだけで、考える機会は作らない。
 * 言葉と画像は記録にも通知にも出さない。
 *
 * @param {object} options
 * @param {{ load: (speakerId: string) => unknown; save: (speakerId: string, data: any) => unknown }} options.store
 * @param {boolean} [options.connected]
 * @param {(venue: "stream" | "discord") => import("./view-logic/voice-intuition.mjs").VoiceLevel} options.getLevel
 * @param {(ears: object) => boolean} options.isCurrent  その耳の束が今の場のものか。
 * @param {() => boolean} options.isOpen  今、考える機会を作ってよいか。
 * @param {() => any} [options.holdScreen]
 * @param {() => void} [options.onReady]
 * @param {() => void} [options.onReset]
 * @param {(event: any) => void} options.onEvent  画面のログへ。
 * @param {(record: any) => void} [options.onRecord]  後から読み返す記録へ。
 * @param {(state: "idle" | "learning" | "ready") => void} options.onState
 * @param {() => number} options.nowImpl
 */
export function createVoiceIntuitionVenue({
  store, connected = false, getLevel, isCurrent, isOpen, holdScreen, onReady, onReset, onEvent,
  onRecord = () => {}, onState, nowImpl
}) {
  /** @type {{ ears: object; venue: "stream" | "discord" } | null} */
  let listening = null;

  /** @param {any} event */
  function report(event) {
    const venue = listening?.venue;
    onEvent({ ...event, venue });
    // 印と一言は、音の時計を持つ元の形で残す。
    if (event.kind !== "marked" && event.kind !== "words") record(event);
  }

  /** @param {any} entry */
  function record(entry) {
    onRecord({ atMs: nowImpl(), ...entry, venue: listening?.venue, ...(listening && { level: getLevel(listening.venue) }) });
  }

  const experience = connected
    ? createVoiceExperience({ nowImpl, holdScreen, onReady, onReset, onEvent: report })
    : null;

  return {
    experience,
    report,
    /**
     * 耳に渡す声の口。古い場の耳から遅れて届いたものは捨てる。
     * @param {object} ears @param {{ speakerId: string; venue: "stream" | "discord" }} who
     */
    earOptions(ears, { speakerId, venue }) {
      listening = { ears, venue };
      const mine = () => listening?.ears === ears && isCurrent(ears);
      return {
        speakerId, store, getLevel: () => getLevel(venue),
        /** @param {any} mark */
        onMark(mark) {
          if (!mine()) return;
          record({ kind: "marked", id: mark.id, atMs: mark.atMs, tMs: mark.tMs, strength: mark.strength });
          if (experience && isOpen()) experience.mark(mark);
          else report({ kind: "marked", atMs: mark.atMs, strength: mark.strength });
        },
        /** @param {any} words */
        onWords(words) {
          if (!mine()) return;
          record({ kind: "words", id: words.id, outcome: words.outcome, reason: words.reason, seq: words.seq });
          if (experience) experience.words(words);
          else report({ kind: "words", atMs: nowImpl(), outcome: words.outcome });
        },
        /** @param {{ state: "learning" | "ready" }} status */
        onStatus({ state }) {
          if (mine()) onState(state);
        }
      };
    },
    /**
     * 話し始めと話し終わり。続きの言葉が何秒後に来るかを、後から測るために残す。
     * @param {any} event
     */
    speech(event) {
      if (!listening || !isCurrent(listening.ears) || getLevel(listening.venue) === "off") return;
      if (event?.type !== "speechStart" && event?.type !== "speechEnd" && event?.type !== "speechCancel") return;
      record({ kind: event.type, tMs: event.tMs, startMs: event.startMs, endMs: event.endMs });
    },
    /** 場の耳を手放した。 */
    close() {
      experience?.cancel();
      listening = null;
      onState("idle");
    }
  };
}
