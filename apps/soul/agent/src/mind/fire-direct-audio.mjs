// @ts-check

import { encodeWav } from "../voice/wav-encode.mjs";

/** @typedef {ReturnType<typeof import("../ears/direct-audio-history.mjs").createDirectAudioHistory>} AudioHistory */
/** @typedef {{source: Pick<AudioHistory, "snapshot" | "isCurrent" | "acknowledge">; isCurrent: () => boolean} | {source: null; reason: "disabled" | "unsupported-model" | "not-available" | "target-missing" | "capture-failed"}} AudioLease */
/** @typedef {"people" | "window"} AudioSource */
/** @typedef {{status?: string; clipCount?: number}} AudioResult */
/** @typedef {{source: AudioSource} & AudioResult} AudioSourceResult */

const unavailable = new Set(["disabled", "unsupported-model", "not-available", "target-missing", "capture-failed"]);
const adapterStatuses = new Set([
  "unsupported-model", "persistent-thread", "thread-persistence-unknown", "preparation-failed", "invalidated"
]);

/** @param {() => AudioLease | null} [acquire] */
function acquireLease(acquire) {
  try {
    const lease = acquire?.();
    if (lease?.source) return { lease, status: "invalidated" };
    const reason = lease?.reason;
    return { status: reason && unavailable.has(reason) ? reason : "not-available" };
  } catch {
    return { status: "preparation-failed" };
  }
}

/**
 * Lease each source at claim time. A selection change during image preparation
 * must not cause this Fire to pick up audio from a replacement target.
 * @param {(() => AudioLease | null) | undefined} acquirePeople
 * @param {() => AudioLease | null} [acquireWindow]
 */
export function acquireFireAudio(acquirePeople, acquireWindow) {
  return {
    people: acquireLease(acquirePeople),
    window: acquireWindow ? acquireLease(acquireWindow) : null
  };
}

/**
 * @param {AudioSource} kind
 * @param {ReturnType<typeof acquireLease>} acquired
 * @param {() => boolean} ownsFire
 * @param {(event: string, fields: Record<string, unknown>) => void} trace
 * @param {boolean} sourceAware
 * @param {number} [boundaryMs]
 */
function prepareSource(kind, acquired, ownsFire, trace, sourceAware, boundaryMs) {
  const lease = acquired.lease;
  const source = lease?.source;
  const logSource = sourceAware ? { source: kind } : {};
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
      ...logSource,
      status,
      seconds: sent ? seconds : 0,
      ...(kind === "people" ? { speakerCount: sent ? speakers.size : 0 } : {}),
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
      snapshot = source.snapshot(boundaryMs);
      if (!snapshot?.segments.length) report(snapshot ? "empty" : "not-available");
      else if (!isAudioInputCurrent()) report("invalidated");
    }
  } catch {
    report("preparation-failed");
  }

  /** @param {AudioResult | undefined} result */
  const accepted = (result) => {
    if (result?.status === "sent" && audioClips.length && result.clipCount === audioClips.length) {
      report("sent");
    } else if (result?.status && adapterStatuses.has(result.status)) {
      report(result.status);
    }
  };

  return {
    kind,
    snapshot: reported ? null : snapshot,
    /** @param {number} originMs @param {number} endMs */
    encode(originMs, endMs) {
      if (!snapshot || reported) return null;
      try {
        const time = (/** @type {number} */ ms) => ((ms - originMs) / 1000).toFixed(3);
        const interval = sourceAware ? `（共通区間 +0.000〜+${time(endMs)} 秒）` : "";
        audioClips = snapshot.segments.map(({ speakerId, speakerName, startMs, endMs, sampleRate, channels = 1, pcm }) => {
          if (kind === "people" && !speakers.has(speakerId)) speakers.set(speakerId, speakers.size + 1);
          const labelSource = kind === "window" ? "見ている窓の音" : speakerId === null ? "配信マイク" :
            `Discord 話者 ${speakers.get(speakerId)}${speakerName ? `（${JSON.stringify(speakerName)}）` : ""}`;
          const label = `音声 | ${labelSource} | 共通時刻 +${time(startMs)}〜+${time(endMs)} 秒${interval}`;
          const wav = encodeWav(pcm, { sampleRate, channels });
          seconds += pcm.byteLength / (sampleRate * channels * 2);
          return { label, wav };
        });
        return { source: kind, audioClips, isAudioInputCurrent };
      } catch {
        report("preparation-failed");
        return null;
      }
    },
    accepted,
    /** @param {AudioResult | undefined} result @param {number} [sharedEndMs] */
    complete(result, sharedEndMs) {
      accepted(result);
      report("unreported");
      if (!sent) return;
      let status = "unreported";
      if (result?.status === "sent" && result.clipCount === audioClips.length) {
        status = "invalidated";
        if (snapshot && isAudioInputCurrent()) {
          try {
            if (source?.acknowledge(snapshot, sharedEndMs)) status = "acknowledged";
          } catch {
            status = "acknowledge-failed";
          }
        }
      }
      trace("llm.audio.outcome", { ...logSource, status });
    },
    failed() {
      report("inference-failed");
      if (sent) trace("llm.audio.outcome", { ...logSource, status: "inference-failed" });
    },
  };
}

/**
 * Snapshot at one ask boundary. A failed or retired source cannot consume
 * another source's samples. Each cursor progresses on its own receipt.
 * @param {ReturnType<typeof acquireFireAudio>} acquired
 * @param {() => boolean} ownsFire
 * @param {(event: string, fields: Record<string, unknown>) => void} trace
 * @param {() => number} [now]
 */
export function prepareFireAudio(acquired, ownsFire, trace, now = () => performance.now()) {
  const sourceAware = acquired.window !== null;
  const boundaryMs = sourceAware ? now() : undefined;
  const sources = [prepareSource("people", acquired.people, ownsFire, trace, sourceAware, boundaryMs)];
  if (acquired.window) sources.push(prepareSource("window", acquired.window, ownsFire, trace, true, boundaryMs));
  const snapshots = sources.flatMap(({ snapshot }) => snapshot ? [snapshot] : []);
  const originMs = Math.min(...snapshots.map(({ startMs, availableFromMs, segments }) => {
    const start = Math.min(startMs, segments[0].startMs);
    return sourceAware ? Math.min(segments[0].startMs, Math.max(availableFromMs, start)) : start;
  }));
  const endMs = Math.max(...snapshots.map(({ endMs }) => endMs));
  const prepared = sources.flatMap((source) => {
    const input = source.encode(originMs, endMs);
    return input ? [input] : [];
  });
  const legacy = prepared[0];
  const askOptions = !legacy ? null : sourceAware ? { audioSources: prepared } : {
    audioClips: legacy.audioClips, isAudioInputCurrent: legacy.isAudioInputCurrent
  };
  /** @param {AudioSource} kind @param {AudioResult} [legacyResult] @param {AudioSourceResult[]} [results] */
  const receipt = (kind, legacyResult, results) => sourceAware
    ? results?.find(({ source }) => source === kind)
    : legacyResult;
  return {
    askOptions,
    /** @param {AudioResult} [legacyResult] @param {AudioSourceResult[]} [results] */
    accepted(legacyResult, results) {
      for (const source of sources) source.accepted(receipt(source.kind, legacyResult, results));
    },
    /** @param {AudioResult} [legacyResult] @param {AudioSourceResult[]} [results] */
    complete(legacyResult, results) {
      for (const source of sources) source.complete(receipt(source.kind, legacyResult, results), sourceAware ? endMs : undefined);
    },
    failed() {
      for (const source of sources) source.failed();
    }
  };
}
