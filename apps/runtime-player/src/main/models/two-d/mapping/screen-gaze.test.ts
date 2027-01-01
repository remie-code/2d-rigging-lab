import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import { GazeChannelState } from "../../../controllers/autonomous/control-channel/channel-gaze-state";
import { NeutralChannelState } from "../../../controllers/autonomous/control-channel/channel-neutral-state";
import { RuntimePlayerControlChannelOverlayStore } from "../../../controllers/autonomous/control-channel/control-channel-overlay-store";
import { loadNeutralMotionSnapshot } from "../../../controllers/autonomous/control-channel/neutral-motion-assets";

function slot(slotId: RuntimePlayerMappingSlot["slotId"], name: string, limit = 1): RuntimePlayerMappingSlot {
  const lid = slotId.startsWith("eye-blink");
  return {
    slotId, label: name, group: limit > 1 ? "head" : "eyes",
    target: { parameterId: name, displayName: name, min: lid ? 0 : -limit, max: limit, default: lid ? 1 : 0 },
    enabled: true, invert: false, strength: 1, status: "mapped", warningMessages: []
  };
}
const slots = [
  slot("gaze-horizontal", "param_eyeball_x"), slot("gaze-vertical", "param_eyeball_y"),
  slot("head-horizontal", "param_face_angle_x", 30), slot("head-vertical", "param_face_angle_y", 30),
  slot("eye-blink-left", "left"), slot("eye-blink-right", "right")
];
const base = { param_eyeball_x: 0, param_eyeball_y: 0, param_face_angle_x: 0, param_face_angle_y: 0, mouth: 0.45 };
const fixtures = await loadNeutralMotionSnapshot(fileURLToPath(new URL(
  "../../../controllers/autonomous/control-channel/fixtures/", import.meta.url
)), () => {});

function player(mapping = slots, withGlance = false) {
  const channel = new NeutralChannelState();
  const gaze = new GazeChannelState(channel);
  const store = new RuntimePlayerControlChannelOverlayStore();
  const parameters = mapping.map(s => s.target!);
  const attention = (attention: "game" | "partner") => channel.apply(1, {
    generation: 1, op: "set", context: { attention, focus: "normal", participation: "neither" }
  }, () => {});
  attention("game");
  const motions = withGlance ? fixtures.motions.filter(item => item.mode === "temporary") : [];
  store.configureNeutralMotion({ channel, gaze, snapshot: { motions }, random: () => 0 });
  store.bindNeutralMotionModel(parameters, mapping);
  let seq = 0;
  const set = (now: number, x = 1, y = 0) => gaze.apply(1, {
    op: "set", bodyRevision: 1, generation: 1, seq: ++seq, ttlMs: 300, strength: 1, x, y
  }, now);
  const clear = (now: number) => gaze.apply(1, {
    op: "clear", bodyRevision: 1, generation: 1, seq: ++seq
  }, now);
  const tick = (now: number, pose: Record<string, number> = base) => {
    store.snapshot(now);
    store.advanceNeutralMotion(now);
    return store.resolveSpeechMotionModelParameters(now, pose);
  };
  return { store, parameters, gaze, set, clear, attention, tick };
}

it("moves the eyes first, attenuates them as the head follows and keeps the authored pose intact", () => {
  const { tick, set } = player();
  set(0);
  expect(tick(0)).toEqual(base);
  expect(tick(159)).toEqual(base);
  const first = tick(190);
  expect(first.param_eyeball_x).toBeGreaterThan(0);
  expect(first.param_eyeball_y).toBeGreaterThan(0);
  expect(first.param_face_angle_x).toBe(0);
  set(250);
  const peak = tick(330);
  expect(peak.param_face_angle_y).toBe(0);
  for (let now = 350; now <= 1250; now += 100) {
    set(now);
    tick(now);
  }
  const settled = tick(1300);
  expect(settled.param_face_angle_x).toBeGreaterThan(4);
  expect(settled.param_face_angle_x).toBeLessThan(5);
  expect(settled.param_face_angle_y).toBeGreaterThan(3);
  expect(settled.param_eyeball_x).toBeLessThan(peak.param_eyeball_x!);
  expect(tick(1310, { ...base, left: 0, right: 0 })).toMatchObject({
    param_eyeball_x: 0, param_eyeball_y: 0, mouth: 0.45, left: 0, right: 0
  });
  expect(base.param_eyeball_x).toBe(0);
});

it("uses the configured axes, direction, strength and range without inventing missing outputs", () => {
  const { tick, set } = player([
    { ...slot("gaze-horizontal", "custom"), invert: true, strength: 0.5 },
    { ...slot("head-horizontal", "disabled", 30), enabled: false }
  ]);
  set(0);
  tick(0);
  expect(tick(200).custom).toBeCloseTo(-0.38, 2);
  set(230);
  expect(tick(420, { custom: -0.9 })).toEqual({ custom: -1 });
});

it.each(["expired", "off", "partner", "disconnect"] as const)(
  "returns to the current moving pose and forgets the delayed head target on %s", reason => {
    const { tick, set, clear, gaze, attention } = player();
    set(0);
    tick(0);
    const eye = tick(250).param_eyeball_x!;
    expect(eye).toBeGreaterThan(0);
    if (reason === "off") clear(290);
    if (reason === "partner") {
      attention("partner");
      set(290);
    }
    if (reason === "disconnect") gaze.disconnect(1);
    expect(tick(300).param_eyeball_x).toBeLessThan(eye);
    expect(tick(350).param_face_angle_x).toBe(0);
    const live = { ...base, param_eyeball_x: -0.2, param_face_angle_x: -7 };
    expect(tick(750, live)).toEqual(live);
  }
);

it("does not replay queued points across an off/on cycle between frames or a body replacement", () => {
  const { tick, set, clear, store, parameters } = player();
  set(0);
  tick(0);
  clear(100);
  set(110, 0, 1);
  expect(tick(180)).toEqual(base);
  expect(tick(350).param_eyeball_x).toBeLessThan(0);
  expect(tick(360).param_eyeball_y).toBeLessThan(0);
  store.bindNeutralMotionModel(parameters, slots);
  expect(tick(370)).toEqual(base);
});

it("defers to a direct gaze overlay including its release, then requires a fresh reaction delay", () => {
  const { tick, set, store } = player();
  store.setOverlay("gaze-horizontal", -1, 250);
  for (let now = 0; now <= 800; now += 50) {
    set(now);
    expect(tick(now)).toEqual(base);
  }
  expect(tick(820).param_eyeball_x).toBeGreaterThan(0);
});

it("protects an authored speaking gaze without suppressing unrelated mouth input", () => {
  const { tick, set, store, parameters } = player();
  const key = { generation: 1, sectionIndex: 0 };
  store.applySpeechMotion({ ...key, op: "begin" }, 1, 0);
  store.applySpeechMotion({ ...key, op: "play", parameters, clip: {
    entry: "preserve-clock", durationMs: 1000, tracks: { param_eyeball_x: [[0, 0], [500, -0.4], [1000, -0.4]] }
  } }, 1, 0);
  for (let now = 0; now <= 500; now += 100) {
    set(now);
    tick(now);
  }
  expect(tick(600)).toMatchObject({ ...base, param_eyeball_x: -0.4 });
});

it("lets a temporary glance own the coordinated response even when it only keys the vertical axes", () => {
  const { tick, set } = player(slots, true);
  tick(0);
  tick(450);
  for (let now = 8450; now < 9000; now += 100) {
    set(now);
    tick(now);
  }
  const glance = tick(9000);
  expect(glance.param_eyeball_y).toBeGreaterThan(0);
  expect(glance.param_face_angle_y).toBeGreaterThan(0);
  expect(glance.param_eyeball_x).toBe(0);
  expect(glance.param_face_angle_x).toBe(0);
});
