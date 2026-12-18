// CPU replay of stored evidence. Does not spawn Unity, a probe or a sender.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  analyzeFrame, compositeStraight, decodePng, validateLabel, validateProbe, validateSender,
  verifyMarker, verifyStaticSequence
} from "./check.mjs";

const run = process.argv[2];
validateLabel(run);
const directory = join(import.meta.dirname, "local", run);
const read = file => readFileSync(join(directory, file));
const { name, records } = JSON.parse(read("receiver.json"));
validateSender(name);
const strict = process.argv[3] === "--static";
assert.deepEqual(process.argv.slice(3), strict ? ["--static"] : []);
if (strict) verifyStaticSequence(records);
let captures = 0, comparedPixels = 0, markers = 0;
for (const row of records) {
  if (!row.metadata) continue;
  const { metadata, label } = row;
  validateLabel(label);
  const { width, height } = metadata;
  validateProbe(metadata, { name, width, height });
  const file = "shot-" + label;
  const raw = read(file + ".rgba");
  const png = suffix => decodePng(read(file + suffix + ".png"), metadata);
  if (row.sequence !== undefined) {
    const marker = verifyMarker(raw, metadata, row.sequence);
    assert.equal(marker.sha256, row.sha256);
    markers++;
    continue;
  }
  const reference = row.reference ? png(".sender") : undefined;
  const stats = analyzeFrame(raw, metadata, reference);
  assert.deepEqual(row, { label, metadata, ...stats });
  assert(raw.equals(png("")), label);
  for (const bg of ["black", "white"]) {
    assert(png("." + bg).equals(compositeStraight(raw, bg)), label + " " + bg);
  }
  if (reference) comparedPixels += width * height;
  captures++;
  console.log(label, width, height, stats.sha256, stats.transparent, stats.partial, stats.opaque);
}
assert(captures > 0, "No captured model frames");
if (strict) assert.deepEqual([captures, comparedPixels, markers], [5, 3 * 1080 * 1920 + 1080 * 1280, 2]);
console.log({ run, captures, comparedPixels, markers });
