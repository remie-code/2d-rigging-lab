import assert from "node:assert/strict";
import test from "node:test";
import { compareCenter, registerEyes } from "./check.mjs";

test("rejects an off-center frame and any nontransparent band pixel", () => {
  const source = { width: 1, height: 1, data: Buffer.from([30, 0, 0, 255]) };
  const target = { width: 3, height: 1, data: Buffer.alloc(12) };
  source.data.copy(target.data, 4);
  assert.equal(compareCenter(source, target, true).outside, 2);
  target.data[3] = 1;
  assert.throws(() => compareCenter(source, target, true), /Nonzero band/);
  target.data.fill(0);
  source.data.copy(target.data);
  assert.throws(() => compareCenter(source, target, true), /Overlap/);
});

test("detects a shift of a single eye at reduced resolution", () => {
  const wide = Buffer.alloc(1620 * 1920 * 4);
  const reduced = Buffer.alloc(1080 * 1280 * 4);
  for (let j = 535; j < 650; j++) {
    for (let i = 790; i < 940; i++) {
      const offset = Math.floor((j + 0.5) * 1.5) * 1620 + Math.floor((i + 0.5) * 1.5);
      const value = (i * j * 17) % 255;
      wide[offset * 4] = value;
      reduced[(j * 1080 + i) * 4] = value;
    }
  }
  assert.equal(registerEyes(wide, reduced).length, 2);
  for (let j = 590; j < 650; j++) {
    const start = (j * 1080 + 875) * 4;
    reduced.copyWithin(start + 4, start, start + 60 * 4);
  }
  assert.throws(() => registerEyes(wide, reduced), /"dx":1/);
});
