// @ts-check

export const DEFAULT_DIRECT_AUDIO_MAX_MS = 180_000;

/**
 * In-memory PCM history. Audio timestamps share a monotonic clock. The delivery
 * cursor instead counts accepted chunks, so a late packet survives an in-flight turn.
 * @param {{ sampleRate: number; channels?: number; continuous?: boolean; speakerJitterMs?: number; now?: () => number }} options
 */
export function createDirectAudioHistory({ sampleRate, channels = 1, continuous = false, speakerJitterMs = 0, now = () => performance.now() }) {
  const samplesPerMs = sampleRate / 1000;
  const frameBytes = channels * 2;
  const speakerJitterSamples = Math.floor(speakerJitterMs * samplesPerMs);
  /** @typedef {{ seq: number; start: number; end: number; separated: boolean; pcm: Buffer }} Chunk */
  /** @typedef {{ chunks: Chunk[]; end: number; arrival: number; speakerName: string | null; broken: boolean }} Track */
  /** @type {Map<string | null, Track>} */
  const tracks = new Map();
  /** @type {WeakMap<object, { generation: number; revision: number; seq: number; endMs: number }>} */
  const snapshots = new WeakMap();
  let enabled = false;
  let generation = 0;
  let maxDurationMs = DEFAULT_DIRECT_AUDIO_MAX_MS;
  let availableFromMs = 0;
  let epochStartTick = 0;
  let acknowledged = 0;
  let acknowledgedAt = 0;
  let seq = 0;
  let lostThroughSeq = 0;
  let revision = 0;
  let acknowledgedRevision = 0;
  let streamClockReset = true;
  let oddByte = false;
  /** @type {number | undefined} */
  let pendingByte;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let expiry;

  /** @param {number} timeMs */
  function prune(timeMs) {
    availableFromMs = Math.max(availableFromMs, timeMs - maxDurationMs);
    let nextExpiry = Infinity;
    const nowTick = Math.floor(timeMs * samplesPerMs);
    const maxSamples = Math.floor(maxDurationMs * samplesPerMs);
    for (const [speakerId, track] of tracks) {
      const cutoff = Math.max(nowTick, track.end) - maxSamples;
      const chunks = track.chunks;
      let count = 0;
      while (count < chunks.length && chunks[count].seq <= acknowledged) count += 1;
      while (count < chunks.length && chunks[count].end <= cutoff) {
        lostThroughSeq = Math.max(lostThroughSeq, chunks[count].seq);
        count += 1;
      }
      if (count > 0) chunks.splice(0, count);
      const oldest = chunks[0];
      if (oldest && oldest.start < cutoff) {
        lostThroughSeq = Math.max(lostThroughSeq, oldest.seq);
        oldest.pcm = Buffer.from(oldest.pcm.subarray((cutoff - oldest.start) * frameBytes));
        oldest.start = cutoff;
      }
      if (chunks.length === 0 && track.end <= nowTick - maxSamples && (!continuous || streamClockReset)) {
        tracks.delete(speakerId);
      } else if (chunks.length > 0 || !continuous || streamClockReset) {
        nextExpiry = Math.min(nextExpiry, (chunks[0]?.end ?? track.end) / samplesPerMs + maxDurationMs);
      }
    }
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = undefined;
    if (nextExpiry < Infinity) {
      const delay = Math.min(2_147_483_647, Math.max(1, Math.ceil(nextExpiry - timeMs)));
      expiry = setTimeout(() => prune(now()), delay);
      expiry.unref();
    }
  }

  function reset() {
    generation += 1;
    revision = 0;
    acknowledgedRevision = 0;
    seq = 0;
    lostThroughSeq = 0;
    acknowledged = 0;
    availableFromMs = acknowledgedAt = now();
    epochStartTick = Math.ceil(availableFromMs * samplesPerMs);
    tracks.clear();
    streamClockReset = true;
    pendingByte = undefined;
    if (expiry !== undefined) clearTimeout(expiry);
    expiry = undefined;
  }

  /** @param {Buffer} pcm @param {string | null} speakerId @param {string | null} speakerName @param {number} [endMs] */
  function push(pcm, speakerId, speakerName, endMs) {
    const samples = pcm.length / frameBytes;
    if (samples === 0) return;
    const timeMs = now();
    const arrival = endMs === undefined ? Math.floor(timeMs * samplesPerMs) : Math.round(endMs * samplesPerMs);
    const estimatedStart = arrival - samples;
    let track = tracks.get(speakerId);
    if (!track) {
      track = { chunks: [], end: estimatedStart, arrival, speakerName, broken: true };
      tracks.set(speakerId, track);
    }
    // Compare consecutive arrivals so accumulated jitter does not split a
    // continuous speaker. Use the PCM clock for continuity within that run.
    // Keep the tolerance below one packet even for shorter Opus frames.
    const jitterTolerance = Math.min(speakerJitterSamples, Math.floor(samples * 0.75));
    const speakerGap = jitterTolerance > 0 && estimatedStart - track.arrival > jitterTolerance;
    // Persistent late arrivals must not put fresh PCM outside the retention window.
    const speakerClockLag = speakerJitterSamples > 0
      && estimatedStart - track.end > Math.floor(Math.min(500, maxDurationMs / 2) * samplesPerMs);
    const separated = continuous ? streamClockReset : track.broken || speakerGap || speakerClockLag;
    const timed = endMs !== undefined;
    // The capture clock may round a packet boundary by one PCM frame.
    const contiguousTimed = timed && !separated && Math.abs(estimatedStart - track.end) <= 1;
    const followPcmClock = contiguousTimed || (!timed && !separated && (continuous || speakerJitterSamples > 0));
    const start = followPcmClock ? track.end : Math.max(track.end, estimatedStart);
    const end = followPcmClock || !timed ? start + samples : arrival;
    if (end <= start) return;
    streamClockReset = false;
    track.end = end;
    track.arrival = arrival;
    track.broken = false;
    track.speakerName = speakerName ?? track.speakerName;
    const retentionCutoff = Math.max(Math.floor(timeMs * samplesPerMs), end) - Math.floor(maxDurationMs * samplesPerMs);
    const retainedStart = Math.max(start, epochStartTick, retentionCutoff);
    seq += 1;
    if (retentionCutoff > Math.max(start, epochStartTick)) lostThroughSeq = seq;
    const pcmStart = end - samples;
    if (retainedStart < end) track.chunks.push({ seq, start: retainedStart, end, separated, pcm: Buffer.from(pcm.subarray((retainedStart - pcmStart) * frameBytes)) });
    prune(timeMs);
  }

  /** @param {{ enabled: boolean; maxDurationMs?: number }} config */
  function configure({ enabled: nextEnabled, maxDurationMs: nextMax }) {
    if (enabled && nextEnabled) prune(now());
    if (Number.isFinite(nextMax) && /** @type {number} */ (nextMax) > 0) {
      maxDurationMs = Math.min(/** @type {number} */ (nextMax), 2_147_483_647);
    }
    if (enabled !== nextEnabled) {
      enabled = nextEnabled;
      reset();
    } else if (enabled) {
      prune(now());
    }
  }

  /** @param {number} [timeMs] Shared monotonic capture boundary. */
  function snapshot(timeMs = now()) {
    if (!enabled) return null;
    let endMs = Math.max(timeMs, acknowledgedAt);
    const startMs = acknowledgedAt;
    prune(timeMs);
    /** @type {{ speakerId: string | null; speakerName: string | null; startMs: number; endMs: number; sampleRate: number; channels: number; pcm: Buffer }[]} */
    const segments = [];
    for (const [speakerId, track] of tracks) {
      /** @type {Buffer[]} */
      let parts = [];
      let first = 0;
      let last = 0;
      const flush = () => {
        if (parts.length === 0) return;
        const pcm = Buffer.concat(parts);
        segments.push(Object.freeze({ speakerId, speakerName: track.speakerName,
          startMs: first / samplesPerMs, endMs: last / samplesPerMs, sampleRate, channels,
          get pcm() { return Buffer.from(pcm); }
        }));
        parts = [];
      };
      for (const chunk of track.chunks) {
        if (chunk.separated || chunk.start !== last) flush();
        if (parts.length === 0) first = chunk.start;
        parts.push(chunk.pcm);
        last = chunk.end;
        endMs = Math.max(endMs, chunk.end / samplesPerMs);
      }
      flush();
    }
    segments.sort((a, b) => a.startMs - b.startMs);
    const result = Object.freeze({
      startMs, endMs, availableFromMs,
      retentionLimited: availableFromMs > startMs || lostThroughSeq > acknowledged,
      segments: Object.freeze(segments)
    });
    snapshots.set(result, { generation, revision: ++revision, seq, endMs });
    return result;
  }

  /** @param {object} snapshot @param {number} [sharedEndMs] */
  function acknowledge(snapshot, sharedEndMs) {
    const mark = snapshots.get(snapshot);
    if (!enabled || !mark || mark.generation !== generation || mark.revision <= acknowledgedRevision) return false;
    acknowledged = mark.seq;
    acknowledgedRevision = mark.revision;
    acknowledgedAt = Math.max(mark.endMs, sharedEndMs ?? mark.endMs);
    prune(now());
    return true;
  }

  return {
    configure, snapshot, acknowledge, reset,
    /** @param {object} snapshot */
    isCurrent: (snapshot) => enabled && snapshots.get(snapshot)?.generation === generation,
    isEnabled: () => enabled,
    /** @param {Uint8Array} pcm @param {number} endMs Monotonic end time of complete PCM16 frames. */
    pushTimedStream(pcm, endMs) {
      if (!enabled || !Number.isFinite(endMs) || pcm.length % frameBytes !== 0) return false;
      push(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), null, null, endMs);
      return true;
    },
    /** @param {Uint8Array} bytes */
    pushStream(bytes) {
      if (channels !== 1 || bytes.length === 0) return;
      const hadOddByte = oddByte;
      oddByte = (Number(oddByte) + bytes.length) % 2 !== 0;
      if (!enabled) return;
      const tail = oddByte ? 1 : 0;
      const body = bytes.subarray(hadOddByte ? 1 : 0, bytes.length - tail);
      const pcm = hadOddByte && pendingByte !== undefined
        ? Buffer.concat([Buffer.from([pendingByte, bytes[0]]), body])
        : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
      pendingByte = oddByte ? bytes[bytes.length - 1] : undefined;
      push(pcm, null, null);
    },
    breakStream() {
      streamClockReset = true;
      oddByte = false;
      pendingByte = undefined;
    },
    /** @param {Buffer} pcm @param {string} speakerId @param {string | null} speakerName */
    pushSpeaker(pcm, speakerId, speakerName) {
      if (enabled && pcm.length % frameBytes === 0) push(pcm, speakerId, speakerName);
    },
    /** @param {string} speakerId */
    breakSpeaker(speakerId) {
      const track = tracks.get(speakerId);
      if (track) track.broken = true;
    },
    /** @param {string} speakerId @param {string} name */
    nameSpeaker(speakerId, name) {
      const track = tracks.get(speakerId);
      if (track) track.speakerName = name;
    }
  };
}
