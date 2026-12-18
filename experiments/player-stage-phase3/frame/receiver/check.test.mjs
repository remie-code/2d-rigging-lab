import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  analyzeFrame, compositeStraight, decodePng, encodePng, markerFrame, validateLabel,
  validateProbe, validateSender, validateSize, verifyMarker, verifyStaticSequence
} from "./check.mjs";

const name = "RiggingLab-Stage-test-" + randomUUID();
const size = { width: 2, height: 2 };
const source = Buffer.from([
  0, 0, 0, 0, 235, 119, 88, 128,
  30, 220, 110, 64, 210, 240, 30, 255
]);

test("only the dedicated v4 UUID name and safe labels are accepted", () => {
  validateSender(name);
  validateLabel("retry_1-OK");
  for (const bad of ["RiggingLab-Stage-main", name + "_1", name + " ", "test-" + randomUUID()]) {
    assert.throws(() => validateSender(bad));
  }
  for (const bad of ["", "../escape", "a/b", "a:b", "a".repeat(65)]) {
    assert.throws(() => validateLabel(bad));
  }
});

test("probe must match the exact sender, dimensions and DXGI 28", () => {
  const meta = { name, ...size, frame: 0, dxgiFormat: 28 };
  validateProbe(meta, { name, ...size });
  for (const bad of [{ name: name + "_1" }, { width: 3 }, { height: 3 }, { dxgiFormat: 87 }, { frame: -1 }]) {
    assert.throws(() => validateProbe({ ...meta, ...bad }, { name, ...size }));
  }
  validateSize({ width: 3840, height: 2160 });
  for (const bad of [{ width: 0 }, { height: 0.1 }, { height: 4097 }, { width: 3841, height: 2160 }]) {
    assert.throws(() => validateSize({ ...size, ...bad }));
  }
});

test("straight alpha and both composites agree with a top-down PNG", () => {
  const png = encodePng(source, size);
  const reference = decodePng(png, size);
  assert.throws(() => decodePng(png, { width: 4, height: 1 }));
  const stats = analyzeFrame(source, size, reference);
  assert.deepEqual([stats.transparent, stats.partial, stats.opaque, stats.aboveAlpha], [1, 2, 1, 2]);
  assert.deepEqual(Object.values(stats.reference).map(diff => diff.pixels), [0, 0, 0]);
  assert.deepEqual([...compositeStraight(source, "black").subarray(4, 8)], [118, 60, 44, 255]);
  assert.deepEqual([...compositeStraight(source, "white").subarray(4, 8)], [245, 187, 171, 255]);
});

test("rejects inversion, a changed edge or alpha, nonblack transparent RGB and missing coverage", () => {
  const reference = decodePng(encodePng(source, size), size);
  const flipped = Buffer.concat([source.subarray(8), source.subarray(0, 8)]);
  assert.throws(() => analyzeFrame(flipped, size, reference));
  for (const i of [0, 4, 7, 12]) {
    const changed = Buffer.from(source);
    changed[i] ^= 1;
    assert.throws(() => analyzeFrame(changed, size, reference));
  }
  for (const invalid of [Buffer.alloc(16), Buffer.alloc(16, 255), source.subarray(1)]) {
    assert.throws(() => analyzeFrame(invalid, size));
  }
});

test("the previous occupant image is not evidence of an update", () => {
  const first = markerFrame(size, 1);
  const next = markerFrame(size, 2);
  assert.throws(() => verifyMarker(first, size, 2));
  assert.notEqual(verifyMarker(first, size, 1).sha256, verifyMarker(next, size, 2).sha256);
  assert.throws(() => markerFrame(size, 256));
});

test("static replay requires every transition, the hidden update and two distinct markers", () => {
  const shot = (label, digit, height = 1920) => ({
    label, metadata: { width: 1080, height }, sha256: digit.repeat(64)
  });
  const checked = (...args) => ({ ...shot(...args), reference: {} });
  const off = label => ({ label, absent: true });
  const records = [
    checked("portrait", "a"), shot("hidden-moving", "b"), off("portrait-off"),
    checked("hidden", "b"), off("hidden-off"), checked("restored", "a"), off("restored-off"),
    { occupant: "ready", pid: 123 },
    { ...shot("other-before", "c", 1280), pid: 123, sequence: 2 },
    { ...shot("other-after", "d", 1280), pid: 123, sequence: 3 },
    { occupant: "released", pid: 123 }, checked("wide", "e", 1280), off("exit")
  ];
  verifyStaticSequence(records);
  assert.throws(() => verifyStaticSequence(records.slice(0, -1)));
  for (const [index, change] of [
    [1, { sha256: records[0].sha256 }], [5, { reference: null }],
    [9, { sha256: records[8].sha256 }], [9, { pid: 124 }]
  ]) {
    assert.throws(() => verifyStaticSequence(records.with(index, { ...records[index], ...change })));
  }
});
