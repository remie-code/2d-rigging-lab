import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTranscriptBuffer } from "../../../agent/src/ears/transcript-buffer.mjs";
import { observeLongTermConversation } from "../../../agent/src/mind/long-term-conversation.mjs";

const inputDir = fileURLToPath(new URL("../../../agent/tmp/speech-intent-motion/", import.meta.url));
const start = Date.parse("2026-12-26T04:24:00Z");

export function selectGroup(records) {
  const rows = [];
  for (const { recordedAt, decisionInput } of records) {
    const at = Date.parse(recordedAt);
    const text = decisionInput?.recentConversation;
    if (Number.isFinite(at) && typeof text === "string" && text.trim()) rows.push({ at, text });
  }
  rows.sort((a, b) => a.at - b.at);
  const from = rows.findIndex(({ at }) => at >= start && at < start + 60000);
  if (from < 0 || (from && rows[from].at - rows[from - 1].at <= 300000)) throw new Error("unexpected group");
  let to = from + 1;
  while (to < rows.length && rows[to].at - rows[to - 1].at <= 300000) to++;
  return rows.slice(from, to);
}

export function readGroup() {
  function* records() {
    for (const name of readdirSync(inputDir).sort()) {
      if (!name.endsWith(".json")) continue;
      yield JSON.parse(readFileSync(join(inputDir, name), "utf8"));
    }
  }
  return selectGroup(records());
}

// Compare raw lines (including labels) before removing names or control notes.
// Preserve two identical successive utterances when both appear in one window.
function overlap(previous, current) {
  for (let n = Math.min(previous.length, current.length); n > 0; n--) {
    if (current.slice(0, n).every((line, i) => line === previous[previous.length - n + i])) return n;
  }
  return 0;
}

function parseLine(line) {
  const match = /^(you|viewer)(?:\([^\r\n]*?\))?: (.+)$/.exec(line) ?? /^(soul|event): (.+)$/.exec(line);
  return match ? { speaker: match[1], text: match[2] } : null;
}

export async function reconstruct(rows, roleId) {
  const stats = { records: rows.length, distinct: new Set(rows.map(r => r.text)).size,
    start: new Date(rows[0].at).toISOString(), end: new Date(rows.at(-1).at).toISOString(),
    repeats: 0, malformed: 0, baseline: 0, disconnected: 0, overlap: 0,
    gapWindows: 0, gapRows: 0, events: 0, submitted: 0, excluded: 0, groups: 0, tiedGroups: 0,
    tiedRows: 0, maxGroup: 0, speakers: { you: 0, soul: 0, viewer: 0 } };
  let previous = [], clock = 0;
  const buffer = createTranscriptBuffer({ nowImpl: () => clock });
  const utterances = [];
  const unsubscribe = observeLongTermConversation({
    buffer, venue: "stream", generation: 1, roleId, onUtterance: item => utterances.push(item)
  });
  for (const { at, text } of rows) {
    const lines = text.split(/\r?\n/);
    const entries = lines.map(parseLine);
    if (entries.includes(null) || text.includes("［ゲーム画面")) {
      stats.malformed++;
      previous = [];
      continue;
    }
    const n = overlap(previous, lines);
    if (n === previous.length && n === lines.length) {
      stats.repeats++;
      continue;
    }
    const gap = at - clock;
    clock = at;
    if (!n) {
      if (previous.length) stats.disconnected++;
      stats.baseline += lines.length;
    } else if (gap > 30000 && lines.length > n) {
      stats.gapWindows++;
      stats.gapRows += lines.length - n;
    } else {
      for (const entry of entries.slice(n)) {
        if (entry.speaker === "event") { stats.events++; continue; }
        buffer.append({ ...entry, startMs: 0, endMs: 0 });
        stats.submitted++;
      }
    }
    stats.overlap += n;
    previous = lines;
  }
  await new Promise(resolve => setImmediate(resolve));
  unsubscribe();
  const counts = new Map();
  for (const { speaker, appendedAtMs } of utterances) {
    stats.speakers[speaker]++;
    counts.set(appendedAtMs, (counts.get(appendedAtMs) ?? 0) + 1);
  }
  stats.excluded = stats.submitted - utterances.length;
  stats.groups = counts.size;
  for (const size of counts.values()) {
    stats.maxGroup = Math.max(stats.maxGroup, size);
    if (size > 1) { stats.tiedGroups++; stats.tiedRows += size; }
  }
  return { stats, utterances };
}

if (import.meta.main) {
  try { console.log((await reconstruct(readGroup(), "fixture")).stats); }
  catch { console.error("Unable to reconstruct observations"); process.exitCode = 1; }
}
