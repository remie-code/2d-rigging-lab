import { readFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { HandDelivery, type HandInput } from "./hand-delivery";
import { maxObservationBytes, parseHandObservation } from "./hand-observation";
import { InputDelivery } from "./input-delivery";

const fixture = new URL("../../../../../../discussion/runtime-player/architecture/hand-observation-v1.json", import.meta.url);
const source = JSON.parse(await readFile(fixture, "utf8"));
const encode = (change: object = {}) => Buffer.from(JSON.stringify({ ...source, ...change }));
const left = (change: object) => ({ left: { ...source.left, ...change } });
const points = (first: unknown) => [first, ...Array(20).fill(null)];

it("reads the shared fixture, offscreen points, partial hands and independent arm loss", () => {
  expect(parseHandObservation(encode())).toEqual(source);
  const missing = left({ hand: points(null), lastDetectedUs: null });
  expect(parseHandObservation(encode(missing))).toMatchObject(missing);
  const partial = left({ arm: [null, null, null], hand: points({ x: -1e6, y: 1e6, score: 1e6 }) });
  expect(parseHandObservation(encode(partial))).toMatchObject(partial);
  expect(parseHandObservation(encode({ width: 1, height: 16384, ageUs: 0 }))).not.toBeNull();
});

it.each([
  { version: 2 }, { extra: 1 }, { generation: 0 }, { seq: 1.1 }, { seq: Number.MAX_SAFE_INTEGER + 1 },
  { captureUs: -1 }, { ageUs: -1 }, { width: 0 }, { height: 16385 }, { left: null },
  left({ extra: 1 }), left({ held: 0 }), left({ arm: [null, null] }), left({ hand: Array(22).fill(null) }),
  left({ held: true }), left({ lastDetectedUs: null }), left({ lastDetectedUs: 1 }),
  left({ held: true, lastDetectedUs: -1 }), left({ hand: points(null) }),
  left({ hand: points(null), held: true, lastDetectedUs: 1 }),
  ...[{ x: 0, y: 0, score: 0 }, { x: 1e7, y: 0, score: 1 }, { x: 1, y: 1, score: 1e7 },
    { x: "0", y: 0, score: 1 }, { x: 0, y: 0, score: 1, z: 0 }].map(p => left({ hand: points(p) }))
])("rejects malformed observation %#", change => {
  expect(parseHandObservation(encode(change))).toBeNull();
});

it("checks UTF-8 bytes before parsing and rejects duplicate keys and nonfinite JSON numbers", () => {
  const line = encode().toString();
  const full = Buffer.from(line.padEnd(maxObservationBytes));
  expect(parseHandObservation(full)).toEqual(source);
  for (const bytes of [Buffer.concat([full, Buffer.from(" ")]), Buffer.from([255]),
    Buffer.from(line.replace('"seq":2', '"seq":1,"seq":2')),
    Buffer.from(line.replace('"score":0.9', '"score":1e999'))]) {
    expect(parseHandObservation(bytes)).toBeNull();
  }
});

function setup() {
  let us = 0;
  const sent: HandInput[] = [];
  const stop = vi.fn();
  const delivery = new HandDelivery(input => sent.push(input), stop, () => us);
  delivery.begin(1, false);
  return { delivery, sent, stop, advance: (delta: number) => { us += delta; } };
}

it("drops inverted sequence and time; keeps only the newest valid pending sample", () => {
  const { delivery, sent, advance } = setup();
  expect(delivery.submit(encode(), 0)).toBe(true);
  for (const change of [{ seq: 1 }, { seq: 2 }, { seq: 3, generation: 2 },
    { seq: 3, captureUs: 999999, ...left({ lastDetectedUs: 999999 }) }]) {
    expect(delivery.submit(encode(change), 0)).toBe(false);
  }
  for (let seq = 3; seq <= 40; seq++) expect(delivery.submit(encode({ seq }), 5000)).toBe(true);
  advance(12000);
  expect(delivery.acknowledge({ generation: 1, seq: 3 })).toBe(false);
  expect(sent).toHaveLength(1);
  expect(delivery.acknowledge({ generation: 1, seq: 2 })).toBe(true);
  expect(sent[1]).toEqual({ observation: { ...source, seq: 40, ageUs: 42000 }, motionMirror: false });
});

it("counts IPC and queue residence, expires stale data without refreshing held points", () => {
  const { delivery, sent, advance } = setup();
  expect(delivery.submit(encode(), 95000)).toBe(true);
  expect(sent[0]?.observation.ageUs).toBe(120000);
  expect(delivery.submit(encode({ seq: 3 }), 95001)).toBe(false);
  expect(delivery.submit(encode({ seq: 4 }), 0)).toBe(true);
  advance(95001);
  delivery.acknowledge({ generation: 1, seq: 2 });
  expect(sent).toHaveLength(1);
  expect(delivery.submit(encode({ seq: 5 }), 0)).toBe(true);
  expect(sent[1]?.observation.right).toEqual(source.right);
});

it("invalidates in-flight and queued input immediately, including across mirror changes", () => {
  const { delivery, sent, stop } = setup();
  delivery.submit(encode(), 0);
  delivery.submit(encode({ seq: 3 }), 0);
  expect(delivery.begin(2, true)).toBe(true);
  expect(stop).toHaveBeenCalledExactlyOnceWith({ generation: 1 });
  expect(delivery.submit(encode({ seq: 4 }), 0)).toBe(false);
  for (const seq of [2, 3]) delivery.submit(encode({ generation: 2, seq }), 0);
  expect(delivery.stop(1)).toBe(false);
  expect(delivery.acknowledge({ generation: 1, seq: 2 })).toBe(false);
  expect(sent).toHaveLength(2);
  expect(sent[1]?.motionMirror).toBe(true);
  expect(delivery.stop(2)).toBe(true);
  expect(delivery.acknowledge({ generation: 2, seq: 2 })).toBe(false);
  expect(delivery.submit(encode({ generation: 2, seq: 4 }), 0)).toBe(false);
  expect(delivery.begin(2, false)).toBe(false);
  expect(sent).toHaveLength(2);
});

it("delivers each stream while the other stream waits for an ACK", () => {
  const { delivery, sent } = setup();
  const writeFace = vi.fn(input => input.sampleSeq);
  const face = new InputDelivery(writeFace, () => 10, 5000);
  const zero = { x: 0, y: 0, z: 0 };
  const pose = { headDeg: zero, positionM: zero, leftEyeDeg: zero, rightEyeDeg: zero };
  for (const sampleSeq of [1, 2]) {
    face.submit({ sampleSeq, observedMs: 0, tracked: true, ...pose, weights: [],
      calibration: { revision: 1, valid: true, ...pose } });
    delivery.submit(encode({ seq: sampleSeq }), 0);
  }
  delivery.acknowledge({ generation: 1, seq: 1 });
  expect(sent).toHaveLength(2);
  expect(writeFace).toHaveBeenCalledTimes(1);
  face.acknowledge(1);
  expect(writeFace).toHaveBeenCalledTimes(2);
  face.acknowledge(2);
})
