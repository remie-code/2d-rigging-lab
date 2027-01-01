import { expect, it, vi } from "vitest";
import { GazeChannelState, parseGazeRequest } from "./channel-gaze-state";
import { NeutralChannelState } from "./channel-neutral-state";

const set = { op: "set", bodyRevision: 0, generation: 0, seq: 0, x: 0.3, y: 0.8, strength: 1, ttlMs: 300 } as const;
const clear = { op: "clear", bodyRevision: 0, generation: 0, seq: 1 } as const;
const scene = { op: "set", generation: 32,
  context: { attention: "game", focus: "focused", participation: "neither" } } as const;

it("parses the complete screen point or a bare clear, rejecting unknown fields and unsafe values", () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const valid of [set, clear, { ...set, x: 0, y: 1, strength: 0, bodyRevision: max, generation: max, seq: max, ttlMs: 1 },
    { ...set, ttlMs: 1000 }]) expect(parseGazeRequest(valid)).toEqual(valid);
  for (const invalid of [null, [], {}, { ...set, op: "other" }, { ...set, unknown: 1 }, { ...clear, x: 0 },
    ...Object.keys(set).map(field => ({ ...set, [field]: undefined })),
    ...["x", "y", "strength"].flatMap(field => [-0.1, 1.1, NaN, Infinity, "0"].map(value => ({ ...set, [field]: value }))),
    ...["seq", "generation", "bodyRevision"].flatMap(field =>
      [-1, max + 1, 0.2, "0", null].map(value => ({ ...set, [field]: value }))),
    ...[0, 1.1, 1001, Infinity, "3"].map(ttlMs => ({ ...set, ttlMs }))]) expect(parseGazeRequest(invalid)).toBeNull();
});

it("retires queued reactions across expiry, observation changes, clear and intervening non-screen attention", () => {
  const neutral = new NeutralChannelState();
  const gaze = new GazeChannelState(neutral);
  neutral.apply(1, scene, vi.fn());
  gaze.apply(1, set, 0);
  const epoch = gaze.epoch;
  gaze.apply(1, { ...set, seq: 1 }, 100);
  neutral.apply(1, { ...scene, context: { ...scene.context, focus: "normal" } }, vi.fn());
  expect(gaze.sample(399)).toEqual({ x: 0.3, y: 0.8, strength: 1 });
  expect(gaze.epoch).toBe(epoch);
  gaze.apply(1, { ...set, seq: 2 }, 400);
  expect(gaze.epoch).toBeGreaterThan(epoch);
  const updated = gaze.epoch;
  gaze.apply(1, { ...set, generation: 1 }, 405);
  expect(gaze.epoch).toBeGreaterThan(updated);
  const next = gaze.epoch;
  gaze.apply(1, { ...clear, generation: 1 }, 410);
  gaze.apply(1, { ...set, generation: 1, seq: 2 }, 420);
  expect(gaze.epoch).toBeGreaterThan(next);
  expect(gaze.sample(420)).not.toBeNull();
  neutral.apply(1, { ...scene, context: { ...scene.context, attention: "partner" } }, vi.fn());
  neutral.apply(1, scene, vi.fn());
  expect(gaze.sample(425)).toBeNull();
  gaze.apply(1, { ...set, generation: 2 }, 430);
  neutral.apply(1, { ...scene, generation: 33 }, vi.fn());
  expect(gaze.sample(435)).toBeNull();
  gaze.apply(1, { ...set, generation: 3 }, 440);
  expect(gaze.sample(740)).toBeNull();
  expect(gaze.sample(500)).toBeNull();
});
