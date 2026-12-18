import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { compare } from "../../../player-2d-spout/pixels.mjs";

const { PNG } = createRequire(new URL("../../../../apps/authoring-host/package.json", import.meta.url))("pngjs");
export const digest = data => createHash("sha256").update(data).digest("hex");

export function validateSender(name) {
  assert.match(name, /^RiggingLab-Stage-test-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
}

export function validateLabel(label) {
  assert.match(label, /^[0-9a-zA-Z][0-9a-zA-Z_-]{0,63}$/);
}

export function validateSize({ width, height }) {
  for (const value of [width, height]) {
    assert(Number.isInteger(value) && value >= 1 && value <= 4096, "Invalid pixel dimension");
  }
  assert(width * height <= 8294400, "Frame exceeds pixel limit");
}

export function validateProbe(row, { name, width, height }) {
  validateSender(name);
  validateSize({ width, height });
  assert.deepEqual([row.name, row.width, row.height, row.dxgiFormat], [name, width, height, 28]);
  assert(Number.isSafeInteger(row.frame) && row.frame >= 0, "Invalid frame counter");
}

export function decodePng(bytes, { width, height }) {
  validateSize({ width, height });
  const png = PNG.sync.read(bytes);
  assert.deepEqual([png.width, png.height, png.depth, png.colorType], [width, height, 8, 6]);
  return png.data;
}

export function encodePng(data, { width, height }) {
  return PNG.sync.write({ width, height, data }, { deflateLevel: 3 });
}

// The native 3D sender already provides straight RGBA, unlike WebGL readPixels.
export function compositeStraight(data, background) {
  assert(background === "black" || background === "white");
  const result = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    const bg = background === "white" ? 255 - a : 0;
    for (let c = 0; c < 3; c++) result[i + c] = Math.round(data[i + c] * a / 255) + bg;
    result[i + 3] = 255;
  }
  return result;
}

export function analyzeFrame(received, dimensions, reference) {
  validateSize(dimensions);
  assert.equal(received.length, dimensions.width * dimensions.height * 4);
  const stats = { transparent: 0, partial: 0, opaque: 0, aboveAlpha: 0, sha256: digest(received) };
  for (let i = 0; i < received.length; i += 4) {
    const a = received[i + 3];
    const rgb = Math.max(received[i], received[i + 1], received[i + 2]);
    if (a === 0) {
      assert.equal(rgb, 0, "Expected transparent black");
      stats.transparent++;
    } else if (a === 255) stats.opaque++;
    else {
      stats.partial++;
      if (rgb > a) stats.aboveAlpha++;
    }
  }
  assert(stats.transparent && stats.partial && stats.opaque, "Missing alpha coverage");
  if (reference !== undefined) {
    const comparisons = { straight: compare(reference, received) };
    for (const bg of ["black", "white"]) {
      comparisons[bg] = compare(compositeStraight(reference, bg), compositeStraight(received, bg));
    }
    for (const diff of Object.values(comparisons)) {
      assert.equal(diff.pixels, 0, JSON.stringify(comparisons));
    }
    stats.reference = comparisons;
  }
  return stats;
}

// Opaque flat colors survive the helper's vertical flip and unpremultiplication.
// A fresh challenge color after a conflict rules out seeing an old shared texture.
export function markerFrame({ width, height }, sequence) {
  validateSize({ width, height });
  assert(Number.isInteger(sequence) && sequence > 0 && sequence <= 255);
  return Buffer.alloc(4 * width * height, Buffer.from([sequence, 255 - sequence, 91, 255]));
}

export function verifyMarker(received, size, sequence) {
  const expected = markerFrame(size, sequence);
  assert(received.equals(expected), "Missing current occupant marker");
  return { sequence, sha256: digest(received) };
}

export function verifyStaticSequence(records) {
  assert.deepEqual(records.map(row => row.label ?? row.occupant), [
    "portrait", "hidden-moving", "portrait-off", "hidden", "hidden-off", "restored", "restored-off",
    "ready", "other-before", "other-after", "released", "wide", "exit"
  ]);
  const [portrait, moving, off1, hidden, off2, restored, off3, ready, before, after, released, wide, exit] = records;
  for (const row of [off1, off2, off3, exit]) assert.equal(row.absent, true);
  for (const row of [portrait, moving, hidden, restored, wide, before, after]) {
    assert.deepEqual([row.metadata.width, row.metadata.height],
      [1080, [wide, before, after].includes(row) ? 1280 : 1920]);
    assert.match(row.sha256, /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(records.filter(row => row.reference).map(row => row.label),
    ["portrait", "hidden", "restored", "wide"]);
  assert.notEqual(portrait.sha256, moving.sha256);
  assert.equal(hidden.sha256, moving.sha256);
  assert.equal(restored.sha256, portrait.sha256);
  assert(Number.isSafeInteger(ready.pid) && ready.pid > 0);
  for (const row of [before, after, released]) assert.equal(row.pid, ready.pid);
  assert.deepEqual([before.sequence, after.sequence], [2, 3]);
  assert.notEqual(before.sha256, after.sha256);
}
