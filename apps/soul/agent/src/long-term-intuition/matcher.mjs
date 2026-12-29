import { longTermIntuitionDiagnostic } from "./diagnostics.mjs";
import { DEFAULT_LONG_TERM_INTUITION_THRESHOLD } from "./settings.mjs";

const WINDOW_MS = 120_000;
const WINDOW_ROWS = 8;
const RESULT_TTL_MS = 30_000;
const DIARY_SENTENCES = 6;
const INTERVAL_MS = 10_000;
const HALF_LIFE_MS = 30_000;

function combine(ranked) {
  const contributors = [];
  let total = 0;
  for (const { experienceId, similarity, score } of ranked) {
    if (score <= 0 || contributors.length === 3) break;
    const rank = contributors.length;
    const contribution = rank ? (1 - contributors[0].score) * score * 2 ** -rank : score;
    if (total + contribution === total) break;
    contributors.push({ experienceId, similarity, score, contribution });
    total = Math.min(1, total + contribution);
  }
  return { score: total, contributors };
}

// A revision identifies a single file and version. Only eleven window starts
// can overlap a D6 candidate, regardless of how many occurrences preceded it.
function habituation(starts, start, time) {
  if (!starts) return 0;
  let strongest = 0;
  for (let offset = 1 - DIARY_SENTENCES; offset < DIARY_SENTENCES; offset++) {
    const last = starts.get(start + offset);
    if (last === undefined) continue;
    const overlap = (DIARY_SENTENCES - Math.abs(offset)) / DIARY_SENTENCES;
    strongest = Math.max(strongest, overlap * .75 * 2 ** (-(time - last) / HALF_LIFE_MS));
  }
  return strongest;
}

function evaluate(candidates, exposures, time) {
  const ids = new Set();
  const ranked = candidates.map(({ experienceId, revision, sentenceStart, similarity, z }) => {
    if (!experienceId || ids.has(experienceId) || !Number.isFinite(z) || !Number.isFinite(similarity) ||
        typeof revision !== "string" || !/^[0-9a-f]{64}$/.test(revision) ||
        !Number.isSafeInteger(sentenceStart) || sentenceStart < 0) {
      throw new Error("Invalid ranking");
    }
    ids.add(experienceId);
    return { experienceId, similarity, score: z <= 0 ? 0 : 1 / (1 + (4 / z) ** 4) };
  });
  const unadjustedScore = combine(ranked).score;
  for (const [i, candidate] of ranked.entries()) {
    const { revision, sentenceStart } = candidates[i];
    candidate.score *= 1 - habituation(exposures.get(revision), sentenceStart, time);
  }
  return { unadjustedScore, ...combine(ranked.sort((a, b) => b.score - a.score)) };
}

function notify(callback, event) {
  try { Promise.resolve(callback?.(event)).catch(() => {}); } catch { /* isolate subscribers */ }
}

/**
 * Observe confirmed transcript rows in sequence. Live subscriptions need not
 * await observe. Its resolved value is for internal measurement only and never
 * includes a passage. Only onOccurrence receives the checked diary excerpt.
 */
export function createLongTermMatcher({
  index, place, venue, roleId, generation, threshold = DEFAULT_LONG_TERM_INTUITION_THRESHOLD,
  now = Date.now, isActive = () => true, onDiagnostic, onOccurrence
}) {
  if (!["stream", "discord"].includes(venue) || !roleId || place?.roleId !== roleId ||
      !Number.isSafeInteger(generation) || generation < 0 || !Number.isFinite(threshold) ||
      threshold < 0 || threshold > 1) throw new TypeError("Invalid long-term matcher settings");

  const scope = { venue, roleId, generation };
  const exposures = new Map();
  let rows = [], previousSeq = -1, previousTime = -1, lastAccepted, acceptedSeq = -1;
  let tail = Promise.resolve();
  let closed = false;

  async function processRow(row, started) {
    const { seq, appendedAtMs: time } = row;
    const times = { encodeMs: 0, dtwMs: 0, totalMs: 0 };
    const report = { score: 0, unadjustedScore: 0, topId: null, acceptedId: null,
      contributors: [], count: 0, encoded: 0, reused: 0, times };
    const emit = (kind, fields = {}) => {
      const event = longTermIntuitionDiagnostic({ kind, atMs: now(), venue, generation, seq,
        observedAtMs: time, ...fields });
      if (event) notify(onDiagnostic, event);
    };
    const end = (reason, occurrence) => {
      times.totalMs = performance.now() - started;
      const accepted = reason === "accepted";
      const fields = { durationMs: times.totalMs, count: report.count, matchedAtMs: now(),
        score: report.score, threshold };
      if (accepted) {
        emit("occurred", { ...fields, occurrenceId: occurrence.occurrenceId });
        if (!closed && isActive()) notify(onOccurrence, occurrence);
      } else if (reason === "insufficient-input") {
        emit("observation", { ...fields, reason });
      } else if (["expired", "stale-source", "failed", "disabled", "venue-changed", "role-changed"].includes(reason)) {
        emit("discarded", { ...fields, reason });
      } else {
        emit("skipped", { ...fields, reason });
      }
      return { ...report, reason, accepted };
    };
    const invalid = () => {
      if (closed || !isActive()) return "disabled";
      if (row.roleId !== roleId || place.roleId !== roleId) return "role-changed";
      if (row.venue !== venue || row.generation !== generation) return "venue-changed";
      if (now() - time >= RESULT_TTL_MS) return "expired";
      return null;
    };

    try {
      const initial = invalid();
      if (initial) return end(initial);
      if (!Number.isSafeInteger(seq) || seq < 0 || !Number.isSafeInteger(time) || time < 0 ||
          !["you", "viewer", "soul"].includes(row.speaker) || typeof row.text !== "string" ||
          !row.text.trim()) return end("failed");
      if (seq <= previousSeq) return end("duplicate");
      if (time < previousTime) return end("expired");
      previousSeq = seq;
      previousTime = time;
      rows = rows.slice(1 - WINDOW_ROWS).filter(r => r.appendedAtMs > time - WINDOW_MS);
      rows.push(row);
      report.count = rows.length;
      if (rows.length < WINDOW_ROWS) return end("insufficient-input");
      emit("observation", { count: rows.length });
      const raw = await index.match(place, { ...scope, utterances: rows });
      const stale = invalid();
      if (stale) return end(stale);
      if (!raw.ok) return end(raw.reason === "stale-source" ? "stale-source" : "failed");
      times.encodeMs = raw.encodeMs;
      times.dtwMs = raw.dtwMs;
      report.encoded = raw.encoded;
      report.reused = raw.reused;
      if (!raw.candidates.length) return end("no-candidates");
      report.topId = raw.candidates[0].experienceId;
      if (raw.zeroVariance) return end("zero-variance");
      Object.assign(report, evaluate(raw.candidates, exposures, time));
      const { score, unadjustedScore, contributors } = report;
      contributors.forEach((c, i) => emit("candidate", { rank: i + 1, similarity: c.similarity, score: c.score,
        matchedAtMs: now() }));
      // A self reply may complete a human-started sequence, but cannot feed
      // another occurrence until new human speech or an accepted comment.
      if (row.speaker === "soul" && !rows.some(r => r.seq > acceptedSeq && r.speaker !== "soul")) {
        return end("self-loop");
      }
      if (unadjustedScore <= 0 || unadjustedScore < threshold) return end("below-threshold");
      if (score <= 0 || score < threshold) return end("habituation");
      if (lastAccepted !== undefined && time - lastAccepted < INTERVAL_MS) return end("interval");
      const selected = contributors.map(c => raw.candidates.find(item => item.experienceId === c.experienceId));
      const { experienceId, revision, fragmentId } = selected[0];
      const reference = { experienceId, revision, fragmentId };
      const passage = await index.readPassage(place, reference);
      const late = invalid();
      if (late) return end(late);
      if (!passage) return end("stale-source");
      const { date, source, excerpt } = passage;
      if (![date, source, excerpt].every(s => typeof s === "string" && s.trim())) return end("failed");
      const occurrence = { ...scope, occurrenceId: seq + 1, seq, observedAtMs: time, matchedAtMs: now(),
        ...reference, date, source, excerpt };
      for (const c of selected) {
        if (!exposures.has(c.revision)) exposures.set(c.revision, new Map());
        exposures.get(c.revision).set(c.sentenceStart, time);
      }
      lastAccepted = time;
      acceptedSeq = seq;
      report.acceptedId = experienceId;
      return end("accepted", occurrence);
    } catch {
      return end("failed");
    }
  }

  return {
    observe(utterance) {
      const started = performance.now();
      const row = { ...utterance };
      const result = tail.then(() => processRow(row, started));
      tail = result.catch(() => {});
      return result;
    },
    close() {
      closed = true;
      rows = [];
      exposures.clear();
    }
  };
}
