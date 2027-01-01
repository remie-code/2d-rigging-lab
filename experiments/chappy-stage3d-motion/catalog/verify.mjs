import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { loadDistributionSpeechMotionCatalog } from "../../../apps/soul/agent/src/test-support/distribution-speech-motion-catalog.mjs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const json = path => JSON.parse(read(path));
const sha256 = text => createHash("sha256").update(text).digest("hex");
const takes = json("takes.json");
const reviewed = json("../../../discussion/ai-cohost/experiments/motion-library-astra-63/reviewed.json");
const timing = json("../suite/timing.json");
const expected = json("../expected.json");
const distribution = await loadDistributionSpeechMotionCatalog();

// Each target must resolve to exactly the same clip in the W0 snapshot and in 2D.
const pairs = takes.flatMap(({ performanceId, targets, clipId }) =>
  targets.map(attentionTargetId => ({ performanceId, attentionTargetId, clipId })));
const pairKey = ({ performanceId, attentionTargetId, clipId }) =>
  JSON.stringify([performanceId, attentionTargetId, clipId]);
assert.equal(pairs.length, 63);
assert.equal(new Set(pairs.map(p => JSON.stringify([p.performanceId, p.attentionTargetId]))).size, 63);
assert.equal(new Set(takes.map(t => t.performanceId)).size, 44);
assert.equal(new Set(takes.map(t => t.clipId)).size, 52);
assert.deepEqual(pairs.map(pairKey).sort(), distribution.pairs.map(pairKey).sort());
for (const rows of [takes, reviewed, timing]) assert.equal(rows.length, 52);

// Find each actual take() definition, including the two score-driven wry takes.
const scripts = new Map();
for (const name of ["questions", "search", "joy", "react"]) {
  const source = `suite/${name}.py`;
  for (const [, key] of read("../" + source).matchAll(/^take\((\d+),/gm)) {
    const id = Number(key);
    assert(!scripts.has(id), `duplicate take(${id})`);
    scripts.set(id, source);
  }
}
assert.equal(scripts.size, 48);
const queue = read("../suite/queue.txt").trim().split(/\r?\n/);
assert.deepEqual(queue.map(id => `suite/${id}/score.txt`).sort(),
  takes.filter(t => t.method === "Act34.LibraryFilm").map(t => t.input).sort());
const library = read("../LibraryFilm.cs");
const trio = read("../WryTrio.cs");
const deflated = read("../Deflated.cs");
assert.match(library, /public static void LibraryFilm\(\)/);
assert(library.includes('File.ReadAllLines(root+"score.txt")'));
assert.match(trio, /public static void WryTrio\(\)/);
assert(trio.includes("foreach(int k in new[]{47,48,50})"));
assert(trio.includes('File.ReadAllLines(Out+"/take"+k+"/lips.txt")'));
assert.match(deflated, /public static void Deflated\(\)/);
assert(deflated.includes('File.ReadAllLines(Out+"/take49/lips.txt")'));

for (const [i, take] of takes.entries()) {
  const { id, asset, performanceId, targets, clipId, source, method, input, frames } = take;
  const ref = reviewed[i];
  const label = `take ${id} (${clipId})`;
  assert.equal(id, i + 1, label);
  assert.deepEqual({ id, performanceId, targets, clipId },
    { id: ref.id, performanceId: ref.performanceId, targets: ref.targets, clipId: ref.clipId }, label);
  assert.equal(asset, performanceId.split("--")[0], label);
  const file = json(`../../../apps/runtime-player/assets/speech-motions/${asset}.json`);
  assert.equal(file.id, asset, label);
  const clip = file.clips[clipId];
  assert.equal(sha256(JSON.stringify(clip)), ref.sha256, label);

  const row = timing[i];
  assert.equal(row.id, id, label);
  assert.equal(row.title, ref.title, label);
  assert.equal(frames, row.duration / 25, label);
  assert.equal(frames, row.mouth.length, label);
  assert.match(expected[input], /^[a-f0-9]{64}$/, label);
  if (id >= 47 && id <= 50) {
    const entry = id === 49 ? "Deflated" : "WryTrio";
    assert.equal(source, entry + ".cs", label);
    assert.equal(method, "Act34." + entry, label);
    assert.equal(input, `take${id}/lips.txt`, label);
    const text = read("../" + input).replaceAll("\r\n", "\n");
    assert.equal(sha256(text), expected[input], label);
    const lips = text.trim().split("\n");
    assert.equal(lips.length, frames, label);
    for (const line of lips) {
      const vowels = line.trim().split(/\s+/).map(Number);
      assert(vowels.length === 5 && vowels.every(Number.isFinite), label);
    }
  } else {
    assert.equal(source, scripts.get(id), label);
    assert.equal(method, "Act34.LibraryFilm", label);
    assert.equal(input, `suite/${String(id).padStart(2, "0")}/score.txt`, label);
  }
}
console.log("OK: 44 performances, 52 clips, 63 target pairs, 48 scores + 4 C# takes");

export { takes, distribution };
