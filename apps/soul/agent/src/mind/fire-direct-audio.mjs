// @ts-check

import { encodeWav } from "../voice/wav-encode.mjs";

/** @typedef {ReturnType<typeof import("../ears/direct-audio-history.mjs").createDirectAudioHistory>} AudioHistory */
/** @typedef {{source: Pick<AudioHistory, "snapshot" | "isCurrent" | "acknowledge">; isCurrent: () => boolean} | {source: null; reason: "disabled" | "unsupported-model" | "not-available"}} AudioLease */

/** @param {() => AudioLease | null} acquire */
export function acquireFireAudio(acquire) {
  try {
    const lease = acquire();
    if (lease?.source) return { lease, status: "invalidated" };
    const reason = lease?.reason;
    return { status: reason === "disabled" || reason === "unsupported-model" ? reason : "not-available" };
  } catch {
    return { status: "preparation-failed" };
  }
}

const adapterStatuses = new Set([
  "unsupported-model", "persistent-thread", "thread-persistence-unknown", "preparation-failed", "invalidated"
]);

/**
 * A lease is taken at Fire claim time. Snapshot only the audio available as
 * the actual ask begins, then advance that exact snapshot on inference success.
 * @param {ReturnType<typeof acquireFireAudio>} acquired
 * @param {() => boolean} ownsFire
 * @param {(event: string, fields: Record<string, unknown>) => void} trace
 */
export function prepareFireAudio(acquired, ownsFire, trace) {
  const lease = acquired.lease;
  const source = lease?.source;
  /** @type {ReturnType<AudioHistory["snapshot"]>} */
  let snapshot = null;
  let seconds = 0;
  const speakers = new Map();
  let reported = false;
  let sent = false;
  /** @type {{ label: string; wav: Uint8Array }[]} */
  let audioClips = [];

  /** @param {string} status */
  const report = (status) => {
    if (reported) return;
    reported = true;
    sent = status === "sent";
    trace("llm.audio.input", {
      status,
      seconds: sent ? seconds : 0,
      speakerCount: sent ? speakers.size : 0,
      clipCount: sent ? audioClips.length : 0,
      retentionLimited: snapshot?.retentionLimited ?? false
    });
  };

  const isLeaseCurrent = () => ownsFire() && lease?.isCurrent() === true;
  const isAudioInputCurrent = () => {
    try {
      return isLeaseCurrent() && snapshot !== null && source?.isCurrent(snapshot) === true;
    } catch {
      return false;
    }
  };

  try {
    if (!source || !isLeaseCurrent()) {
      report(acquired.status);
    } else {
      snapshot = source.snapshot();
      if (!snapshot?.segments.length) {
        report(snapshot ? "empty" : "not-available");
      } else if (!isAudioInputCurrent()) {
        report("invalidated");
      } else {
        const originMs = Math.min(snapshot.startMs, snapshot.segments[0].startMs);
        audioClips = snapshot.segments.map(({ speakerId, speakerName, startMs, endMs, sampleRate, pcm }) => {
          if (!speakers.has(speakerId)) speakers.set(speakerId, speakers.size + 1);
          const speaker = speakerId === null ? "配信マイク" :
            `Discord 話者 ${speakers.get(speakerId)}${speakerName ? `（${JSON.stringify(speakerName)}）` : ""}`;
          const time = (/** @type {number} */ ms) => ((ms - originMs) / 1000).toFixed(3);
          const label = `音声 | ${speaker} | 共通時刻 +${time(startMs)}〜+${time(endMs)} 秒`;
          const wav = encodeWav(pcm, { sampleRate });
          seconds += pcm.byteLength / (sampleRate * 2);
          return { label, wav };
        });
      }
    }
  } catch {
    report("preparation-failed");
  }

  /** @param {{status?: string; clipCount?: number} | undefined} result */
  const accepted = (result) => {
    if (result?.status === "sent" && result.clipCount === audioClips.length) {
      report("sent");
    } else if (result?.status && adapterStatuses.has(result.status)) {
      report(result.status);
    }
  };

  return {
    askOptions: audioClips.length ? { audioClips, isAudioInputCurrent } : null,
    accepted,
    /** @param {{status?: string; clipCount?: number} | undefined} result */
    complete(result) {
      accepted(result);
      report("unreported");
      if (!sent) return;
      let status = "unreported";
      if (result?.status === "sent" && result.clipCount === audioClips.length) {
        status = "invalidated";
        if (snapshot && isAudioInputCurrent()) {
          try {
            if (source?.acknowledge(snapshot)) status = "acknowledged";
          } catch {
            status = "acknowledge-failed";
          }
        }
      }
      trace("llm.audio.outcome", { status });
    },
    failed() {
      report("inference-failed");
      if (sent) trace("llm.audio.outcome", { status: "inference-failed" });
    },
  };
}
