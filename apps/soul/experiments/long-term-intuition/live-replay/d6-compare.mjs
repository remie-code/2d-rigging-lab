import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createLongTermMatcher } from "../../../agent/src/long-term-intuition/matcher.mjs";

const local = name => new URL("../tmp/span/" + name, import.meta.url);
const read = name => JSON.parse(readFileSync(local(name + ".json")));
const digest = (...parts) => createHash("sha256").update(parts.join("\0")).digest("hex");
const scope = { venue: "stream", generation: 1, roleId: "chappy" };
const threshold = .70;

export function overlap(a, b) {
  return a.revision === b.revision ? Math.max(0, 6 - Math.abs(a.start - b.start)) : 0;
}

export async function replay(us, common, windows, rows, sharing) {
  const byId = new Map();
  const candidates = new Map();
  function candidate(id) {
    if (!candidates.has(id)) {
      const w = windows[id];
      const experienceId = digest(w.revision, String(w.start));
      byId.set(experienceId, id);
      candidates.set(id, { experienceId, fragmentId: digest(w.source),
        revision: sharing ? w.revision : experienceId, sentenceStart: sharing ? w.start : 0 });
    }
    return candidates.get(id);
  }
  const history = [], results = [];
  let now, j = 0;
  const index = {
    match(_, { utterances }) {
      assert.equal(utterances.length, 8);
      assert.equal(utterances.at(-1).seq, common[j]);
      const { ids, values, z } = rows[j];
      return { ok: true, candidates: ids.map((id, i) => ({
        ...candidate(id), similarity: values[i], z: z[i]
      })) };
    },
    readPassage(_, ref) {
      const id = byId.get(ref.experienceId);
      assert.equal(candidate(id).revision, ref.revision);
      assert.equal(candidate(id).fragmentId, ref.fragmentId);
      const { source, excerpt } = windows[id];
      return { source, excerpt, date: source.split("/").at(-1).slice(0, 10) };
    }
  };
  const matcher = createLongTermMatcher({ index, ...scope, threshold, place: scope, now: () => now });
  try {
    for (const u of us) {
      now = u.appendedAtMs;
      const r = await matcher.observe(u);
      if (r.reason === "insufficient-input") continue;
      assert.ok(["accepted", "interval", "self-loop", "below-threshold", "habituation"].includes(r.reason), r.reason);
      assert.equal(common[j], u.seq);
      const contributors = r.contributors.map(c => byId.get(c.experienceId));
      const id = contributors[0];
      const result = { before: r.unadjustedScore, after: r.score, reason: r.reason,
        raw: rows[j].ids[0], id, contributors, overlap: 0 };
      if (r.accepted) {
        assert.equal(byId.get(r.acceptedId), id);
        while (history.length && now - history[0].time > 30000) history.shift();
        for (const past of history) {
          const count = overlap(windows[id], windows[past.id]);
          if (count > result.overlap) {
            result.overlap = count;
            result.previous = past.j;
          }
        }
        history.push({ id, time: now, j });
      }
      results.push(result);
      j++;
    }
    assert.equal(j, common.length);
    assert.equal(j, rows.length);
    return results;
  } finally { matcher.close(); }
}

export function summary(rows) {
  return { pass: rows.filter(r => r.before >= threshold).length,
    accepted: rows.filter(r => r.reason === "accepted").length,
    repeats: rows.filter(r => r.overlap > 0).length,
    reasons: Object.fromEntries(Object.entries(Object.groupBy(rows, r => r.reason)).map(([k, v]) => [k, v.length])) };
}

export async function trial({ row, turns, ...info }, windows) {
  // The matcher combines the saved ranking only once. Padding never enters DTW.
  // Five-turn trials measure strength only and are never counted as occurrences.
  assert.ok([5, 8].includes(turns.length));
  const us = [...Array(8 - turns.length).fill("padding"), ...turns].map((text, seq) =>
    ({ ...scope, text, seq, speaker: seq % 2 ? "you" : "soul", appendedAtMs: seq * 3000 }));
  const [result] = await replay(us, [7], windows, [row], true);
  return { ...info, turns, score: result.before, id: result.id, target: row.target, rank: row.rank,
    matched: row.target === result.id, accepted: turns.length === 8 ? result.reason === "accepted" : null };
}

export function render(data) {
  const template = readFileSync(new URL("d6-view.html", import.meta.url), "utf8");
  return template.replace("/*DATA*/", () => JSON.stringify(data).replaceAll("<", "\\u003c"));
}

async function main() {
  await import("./check-d6-baseline.mjs");
  const baseline = process.argv.includes("--baseline");
  const { variants, common } = read(baseline ? "d6-base" : "d6-comparison");
  const { us } = read("inputs");
  const prior = read("d6data");
  assert.deepEqual(common, prior.common);
  assert.equal(variants.length, baseline ? 1 : 2);
  const runs = [], examples = [], docs = [];
  for (const [v, { windows, rows, trials }] of variants.entries()) {
    const used = new Set();
    assert.equal(windows.length, v ? 10091 : 10056);
    for (const sharing of [false, true]) {
      const records = await replay(us, common, windows, rows, sharing);
      if (!v && !sharing) {
        for (const [i, r] of records.entries()) {
          const [before, after, reason, id] = prior.R["8_70"][i];
          assert.ok(Math.abs(before - r.before) < 1e-10 && Math.abs(after - r.after) < 1e-10);
          assert.equal(r.reason, reason);
          assert.equal(r.id, id);
        }
      }
      for (const r of records) {
        used.add(r.raw);
        r.contributors.forEach(id => used.add(id));
      }
      const stats = summary(records);
      const name = "単文" + (v ? "あり" : "なし") + "・共有" + (sharing ? "あり" : "なし");
      runs.push({ name, v, records, stats, count: windows.length });
      console.log(name, JSON.stringify(stats));
    }
    const measured = [];
    assert.equal(trials.length, baseline ? 5 : 20);
    for (const t of trials) {
      const item = await trial(t, windows);
      if (!v && t.turns.length === 5) {
        assert.ok(Math.abs(item.score - prior.bath[t.case].score) < 1e-10);
        assert.equal(item.rank, prior.bath[t.case].rank);
      }
      used.add(item.id);
      used.add(item.target);
      measured.push(item);
    }
    examples.push(measured);
    docs.push(Object.fromEntries([...used].map(id => [id, {
      source: windows[id].source, excerpt: windows[id].excerpt
    }])));
  }
  if (!baseline) {
    const turns = us.map(({ appendedAtMs, speaker, text }) =>
      [new Date(appendedAtMs + 32400000).toISOString().slice(11, 19), speaker, text]);
    writeFileSync(local("d6-comparison.html"), render({ common, runs, turns, docs, examples }));
  }
}

if (import.meta.main) await main();
