import assert from "node:assert/strict";
import test from "node:test";
import { analyze, compare, composite } from "./pixels.mjs";

const rgba = Buffer.from([0, 0, 0, 0, 64, 32, 0, 128, 250, 17, 3, 255]);

test("composite premultiplied edges only once and export straight PNG samples", () => {
  assert.deepEqual([...composite(rgba, "black")], [0, 0, 0, 255, 64, 32, 0, 255, 250, 17, 3, 255]);
  assert.deepEqual([...composite(rgba, "white")], [255, 255, 255, 255, 191, 159, 127, 255, 250, 17, 3, 255]);
  assert.deepEqual([...composite(rgba, "transparent")], [0, 0, 0, 0, 128, 64, 0, 128, 250, 17, 3, 255]);
});

test("detect lost alpha and channel changes independently of PNG conversion", () => {
  const changed = Buffer.from(rgba);
  changed[7] = 0;
  changed[8] = 0;
  assert.deepEqual(compare(rgba, changed), { pixels: 2, alphaPixels: 1, maxRGBA: [250, 0, 0, 128] });
  const size = { width: 3, height: 1 };
  const stats = analyze(rgba, size);
  assert.deepEqual([stats.transparent, stats.partial, stats.opaque, stats.invalidPremultiplied], [1, 1, 1, 0]);
  assert.equal(analyze(changed, size).invalidPremultiplied, 1);
  assert.throws(() => analyze(rgba.subarray(1), size), /byte length/);
  assert.throws(() => compare(rgba, changed.subarray(1)), /size mismatch/);
});
