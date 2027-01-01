import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { distribution, takes } from "./verify.mjs";

// Importing verify.mjs first checks the historical 2D and prototype correspondence.
const assets = new URL("../../../apps/runtime-player/assets/", import.meta.url);
const read = file => JSON.parse(readFileSync(file, "utf8"));
const create = process.argv[2] === "--create-missing";
assert(process.argv.length === (create ? 3 : 2), "node product.mjs [--create-missing]");

const definitions = new Map();
for (const [id, description] of Object.entries(distribution.performances)) {
  const targets = {};
  for (const take of takes.filter(take => take.performanceId === id)) {
    for (const target of take.targets) targets[target] = take.clipId;
  }
  assert(Object.keys(targets).length > 0, id);
  definitions.set(`performances/${id}.json`, { version: 1, id, description });
  definitions.set(`performance-bindings/3d/${id}.json`, { version: 1, id, targets });
}
assert.equal(definitions.size, 88);

// Never overwrite a definition or a hand-edited binding that disagrees with the catalog.
const missing = [];
for (const [path, expected] of definitions) {
  const file = new URL(path, assets);
  if (create && !existsSync(file)) missing.push([file, expected]);
  else assert.deepEqual(read(file), expected, path);
}
if (create) {
  for (const [file, value] of missing) {
    mkdirSync(new URL(".", file), { recursive: true });
    writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  }
  console.log(`Created ${missing.length} missing definitions and bindings`);
} else {
  // The six approved W3 performances use their own timings. W5 uses 40 fps.
  const originalDurations = new Map([[10, 8000], [11, 8000], [19, 10000], [34, 8000], [45, 8000], [47, 7300]]);
  for (const { id, clipId, frames } of takes) {
    const clip = read(new URL(`stage3d-motions/speech/${clipId}.json`, assets));
    assert.equal(clip.version, 1, clipId);
    assert.equal(clip.kind, "speech", clipId);
    assert.equal(clip.id, clipId, clipId);
    assert.equal(clip.durationMs, originalDurations.get(id) ?? frames * 25, clipId);
  }
  console.log("OK: 44 shared definitions, 44 3D bindings, 63 target pairs, 52 speech clips");
}
