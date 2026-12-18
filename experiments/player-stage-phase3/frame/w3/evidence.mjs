import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyzeFrame, decodePng, digest, validateProbe, validateSize } from "../receiver/check.mjs";

export function browserPixels(png, size, empty) {
  const bytes = decodePng(png, size);
  if (!empty) return analyzeFrame(bytes, size);
  let nonzero = 0;
  for (let i = 3; i < bytes.length; i += 4) {
    if (bytes[i] !== 0) nonzero++;
  }
  assert.equal(nonzero, 0, "A transparent Browser page still has visible pixels");
  return { transparent: bytes.length / 4, nonzero, sha256: digest(bytes) };
}

// Compare premultiplied colour and coverage over the union of the two subjects.
// Ignore invisible straight-alpha RGB and avoid diluting errors with the margins.
export function imageDifference(a, b) {
  assert.equal(a.length, b.length);
  let total = 0, coverage = 0;
  for (let i = 0; i < a.length; i += 4) {
    const x = a[i + 3], y = b[i + 3];
    coverage += Math.max(x, y);
    total += Math.abs(x - y);
    for (let c = 0; c < 3; c++) total += Math.abs(a[i + c] * x - b[i + c] * y) / 255;
  }
  assert(coverage > 0, "No visible subject");
  return total / (4 * coverage);
}

export function verifyImages(directory, name, size) {
  validateSize(size);
  const read = file => readFileSync(join(directory, file));
  const { records, name: received } = JSON.parse(read("receiver.json"));
  assert.equal(received, name);
  assert.deepEqual(records.map(row => row.label), ["initial-off", "before", "unity", "returned", "final-off"]);
  assert(records[0].absent && records[4].absent);
  const captures = {};
  for (const row of records.slice(1, 4)) {
    validateProbe(row.metadata, { name, ...size });
    const bytes = read("shot-" + row.label + ".rgba");
    assert.equal(analyzeFrame(bytes, size).sha256, row.sha256);
    captures[row.label] = bytes;
  }
  const browser = {};
  const differences = {};
  for (const label of ["switch", "new", "reload", "reconnect"]) {
    browser[label] = browserPixels(read("browser-" + label + ".png"), size, true);
  }
  for (const label of ["before", "returned"]) {
    const png = read("browser-" + label + ".png");
    browser[label] = browserPixels(png, size, false);
    const data = decodePng(png, size);
    const twoD = imageDifference(data, captures[label]);
    const unity = imageDifference(data, captures.unity);
    differences[label] = { twoD, unity };
    assert(twoD < 0.05 && twoD < unity, "Browser must match the corresponding 2D capture more closely than the 3D frame");
  }
  return { browser, differences };
}
