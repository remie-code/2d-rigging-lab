import { isDeepStrictEqual } from "node:util";
import { writeFileSync } from "node:fs";
import { createLongTermMatcher } from "../../../agent/src/long-term-intuition/matcher.mjs";
import { readGroup, reconstruct } from "./observations.mjs";
import { withIndex } from "./snapshot.mjs";

function distribution(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const pick = p => +sorted[Math.ceil(values.length * p) - 1].toFixed(3);
  return { n: values.length, median: pick(.5), p95: pick(.95), max: pick(1) };
}

function concentration(ids) {
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  const top = [...counts.values()].sort((a, b) => b - a);
  return { unique: counts.size, first: top[0] ?? 0, top5: top.slice(0, 5).reduce((a, b) => a + b, 0) };
}

// Keep lexical features private to a single run. Count each four-character
// sequence once per occurrence and never export it or the original text.
function features(lines, passage) {
  const clean = text => Array.from(text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
  const texts = lines.map(row => clean(row.text));
  const excerpt = clean(passage).join("");
  const phrases = new Set();
  for (const chars of texts) {
    for (let i = 3; i < chars.length; i++) phrases.add(chars.slice(i - 3, i + 1).join(""));
  }
  const shared = [...phrases].filter(phrase => excerpt.includes(phrase));
  return { short: texts.at(-1).length <= 6, allShort: texts.every(chars => chars.length <= 6), phrases, shared };
}

function lexicalCounts(rows) {
  const accepted = rows.filter(r => r.accepted);
  return {
    short: accepted.filter(r => r.lex.short).length, allShort: accepted.filter(r => r.lex.allShort).length,
    overlap: accepted.filter(r => r.lex.shared.length).length,
    maxRepeated: concentration(accepted.flatMap(r => [...r.lex.phrases])).first,
    maxRepeatedOverlap: concentration(accepted.flatMap(r => r.lex.shared)).first
  };
}

function summarize(threshold, rows) {
  const accepted = rows.filter(row => row.accepted);
  const bySpeaker = { you: 0, soul: 0, viewer: 0 };
  const reasons = {};
  const last = new Map();
  let repeats60s = 0, differentWinner = 0, peak60s = 0, left = 0;
  for (const row of rows) reasons[row.reason] = (reasons[row.reason] ?? 0) + 1;
  for (const [i, { time, speaker, topId, acceptedId }] of accepted.entries()) {
    bySpeaker[speaker]++;
    if (topId !== acceptedId) differentWinner++;
    if (time - last.get(acceptedId) < 60000) repeats60s++;
    last.set(acceptedId, time);
    while (time - accepted[left].time >= 60000) left++;
    peak60s = Math.max(peak60s, i - left + 1);
  }
  return { threshold, reasons, bySpeaker, differentWinner, peak60s, repeats60s,
    winner: concentration(accepted.map(r => r.acceptedId)) };
}

// Same input and instant across settings. Each matcher owns its own history.
export async function replay(index, place, utterances, high = false) {
  const thresholds = high ? [.8, .85, .9, .925, .95] : [.6, .5, .7];
  let time, point, lex;
  const shared = {
    ...index,
    match(target, input) {
      if (!point) point = { target, input, result: index.match(target, input) };
      if (point.target !== target || !isDeepStrictEqual(point.input, input)) throw new Error("different input");
      return point.result;
    },
    async readPassage(target, reference) {
      const passage = await index.readPassage(target, reference);
      if (high && passage) lex = features(point.input.utterances, passage.excerpt);
      return passage;
    }
  };
  const runs = thresholds.map(threshold => ({
    threshold, rows: [], matcher: createLongTermMatcher({
      index: shared, place, venue: "stream", generation: 1, roleId: place.roleId, threshold, now: () => time
    })
  }));
  const start = performance.now();
  try {
    for (const utterance of utterances) {
      point = null;
      time = utterance.appendedAtMs;
      for (const { matcher, rows } of runs) {
        lex = null;
        const report = await matcher.observe(utterance);
        if (["failed", "expired", "stale-source", "disabled", "venue-changed", "role-changed"].includes(report.reason)) {
          throw new Error("matching failed");
        }
        rows.push({ ...report, time, speaker: utterance.speaker, lex });
      }
    }
    const matched = runs[0].rows.filter(row => row.topId);
    return {
      elapsedMs: Math.round(performance.now() - start), observations: utterances.length, matches: matched.length,
      raw: concentration(matched.map(r => r.topId)), unadjusted: distribution(matched.map(r => r.unadjustedScore)),
      window: distribution(matched.map(r => r.count)),
      encoded: matched.reduce((sum, r) => sum + r.encoded, 0), reused: matched.reduce((sum, r) => sum + r.reused, 0),
      timing: Object.fromEntries(["encodeMs", "dtwMs", "totalMs"].map(key =>
        [key, distribution(matched.map(r => r.times[key]))])),
      ...(high && { shortMatched: runs[0].rows.filter((row, i) =>
        row.topId && features([utterances[i]], "").short).length }),
      runs: runs.map(({ threshold, rows }) => ({
        ...summarize(threshold, rows), ...(high && { lexical: lexicalCounts(rows) })
      }))
    };
  } finally {
    for (const { matcher } of runs) matcher.close();
  }
}

if (import.meta.main) {
  try {
    const records = readGroup();
    await withIndex(async (index, place) => {
      const { stats, utterances } = await reconstruct(records, place.roleId);
      console.log(JSON.stringify(stats));
      const high = process.argv.includes("--high");
      const result = await replay(index, place, utterances, high);
      console.log(JSON.stringify(result));
      if (high) writeFileSync(new URL("../tmp/live-replay/high-summary.json", import.meta.url),
        JSON.stringify({ stats, result }) + "\n");
    });
  } catch {
    console.error("Replay incomplete. Check local inputs and worker diagnostics.");
    process.exitCode = 1;
  }
}
