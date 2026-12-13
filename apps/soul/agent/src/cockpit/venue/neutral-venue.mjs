// @ts-check
import { createNeutralDriver } from "./neutral-driver.mjs";

/**
 * @typedef {ReturnType<typeof import("../../ears/transcript-buffer.mjs").createTranscriptBuffer>} Transcript
 * @typedef {import("./neutral-driver.mjs").Dependencies} DriverOptions
 * @typedef {Pick<ReturnType<typeof import("../../channel/cockpit-channel.mjs").createLazyChannel>,
 *   "onSpeechMotionAccepted">} PerformanceSource
 * @typedef {{ channel: NonNullable<DriverOptions["channel"]> & Partial<PerformanceSource>,
 *   hasBody: () => boolean, judge: DriverOptions["judge"], onDiagnostic?: (event: object) => void }} NeutralOptions
 */

// 発話の窓・未読位置から独立した直近1分の写し。追記時は件数に上限を設け、時計だけでは revision を進めない。
function createMaterials() {
  let revision = 0;
  /** @param {number} limit */
  function windowOf(limit) {
    /** @type {{at: number, value: string}[]} */
    const entries = [];
    return {
      /** @param {number} at @param {string} value */
      add(at, value) {
        entries.push({ at, value });
        if (entries.length > limit) entries.shift();
        revision++;
      },
      /** @param {number} now */
      read: (now) => entries.filter(({ at }) => now - at < 60_000).map(({ value }) => value)
    };
  }
  const conversation = windowOf(12);
  const game = windowOf(6);
  const comments = windowOf(6);
  const performance = windowOf(3);
  return {
    /** @param {import("../../ears/transcript-buffer.mjs").TranscriptEntry} entry */
    append({ speaker, displayName, text, appendedAtMs }) {
      // 正本の game は確定済みだけ、viewer は既存のコメント選別を通ったものだけ。出来事と内部 ID は除く。
      if (speaker === "game") game.add(appendedAtMs, text);
      if (speaker === "viewer") comments.add(appendedAtMs, text);
      if (speaker === "soul" || speaker === "you") {
        const who = speaker === "soul" ? "本人" : displayName?.trim() || "相方";
        conversation.add(appendedAtMs, `${who}：${text}`);
      }
    },
    addPerformance: performance.add,
    /** @param {number} now */
    read: (now) => ({
      revision, recentConversation: conversation.read(now), gameText: game.read(now),
      selectedComments: comments.read(now), recentPerformance: performance.read(now)
    })
  };
}

/**
 * @param {NeutralOptions} options
 * @param {{now: () => number, getParticipation: DriverOptions["getParticipation"],
 *   onChange: () => void, broadcastDiagnostic: (event: object) => void}} venue
 */
export function createNeutralVenue(options, venue) {
  let materials = createMaterials();
  /** @type {(() => void) | undefined} */
  let unsubscribeMotion;
  /** @type {(() => void) | undefined} */
  let unsubscribeTranscript;
  const driver = createNeutralDriver({
    ...venue, channel: options.channel, judge: options.judge,
    getMaterials: () => materials.read(venue.now()),
    onDiagnostic(event) {
      venue.broadcastDiagnostic(event);
      options.onDiagnostic?.(event);
    }
  });
  function close() {
    unsubscribeTranscript?.();
    unsubscribeMotion?.();
    unsubscribeTranscript = unsubscribeMotion = undefined;
    materials = createMaterials();
    driver.close();
  }
  return {
    ...driver,
    close,
    /** @param {Transcript} transcript @param {boolean} resume */
    open(transcript, resume) {
      close();
      const bodyless = !options.hasBody();
      if (!bodyless) {
        // 開場準備中に耳が拾った行も含める。KILL の解除時は以後の追記だけを使う。
        if (!resume) for (const entry of transcript.last(128)) materials.append(entry);
        unsubscribeTranscript = transcript.onAppend(materials.append);
        unsubscribeMotion = options.channel.onSpeechMotionAccepted?.(({ performanceId, attentionTargetId }) => {
          materials.addPerformance(venue.now(), `${performanceId} (${attentionTargetId})`);
        });
      }
      driver.open({ bodyless });
    }
  };
}
