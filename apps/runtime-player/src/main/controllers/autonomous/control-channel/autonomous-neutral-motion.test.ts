import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import { NeutralChannelState } from "./channel-neutral-state";
import { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import type { RuntimePlayerControlChannelDiagnosticEvent } from "./fire-diagnostics";
import type { NeutralContext } from "./neutral-context";
import { loadNeutralMotionSnapshot, type NeutralMotionAsset } from "./neutral-motion-assets";

const fixtures = await loadNeutralMotionSnapshot(fileURLToPath(new URL("./fixtures/", import.meta.url)), () => {});
const settle = fixtures.motions.find(asset => asset.mode === "sustained")!;
const glance = fixtures.motions.find(asset => asset.mode === "temporary")!;
const parameters = ["face_angle_x", "body_angle_x", "eyeball_y", "face_angle_y"].map(name => ({
  parameterId: "param_" + name, displayName: name, min: -30, max: 30, default: 0
}));
const normal = { attention: "none", focus: "normal", participation: "neither" } as const;
const game: NeutralMotionAsset = {
  ...settle, id: "game", when: { attention: ["game"] }, cooldownMs: 0,
  clip: { entry: "preserve-clock", durationMs: 600, tracks: { param_face_angle_x: [[0, 0], [600, 4]] } },
  axes: { param_face_angle_x: "target" }, stageAxes: {}
};
const key = { generation: 1, sectionIndex: 1 };

function player(motions: NeutralMotionAsset[] = [settle, glance], random = () => 0) {
  const channel = new NeutralChannelState();
  const store = new RuntimePlayerControlChannelOverlayStore();
  const diagnostics: RuntimePlayerControlChannelDiagnosticEvent[] = [];
  const send = vi.fn();
  const set = (context: Partial<NeutralContext>, generation = 1, connection = 1, sink = send) =>
    channel.apply(connection, { op: "set", generation, context: { ...normal, ...context } }, sink);
  store.configureNeutralMotion({
    snapshot: { motions }, channel, random, diagnosticSink: { record: event => diagnostics.push(event) }
  });
  store.bindNeutralMotionModel(parameters, []);
  const tick = (now: number) => {
    store.advanceNeutralMotion(now);
    return {
      stage: store.sampleStageYOffsetPx(now), scale: store.sampleStageScale(now),
      ...store.resolveSpeechMotionModelParameters(now, {})
    } as Record<string, number>;
  };
  const ids = () => diagnostics.filter(event => event.event === "neutral.gesture").map(event => event.gestureId);
  return { channel, store, set, send, tick, diagnostics, ids };
}

it("settles once locally, sometimes glances and returns to the held posture without replaying it", () => {
  const { tick, ids, diagnostics } = player();
  tick(0);
  tick(449);
  expect(ids()).toEqual([]);
  tick(450);
  expect(tick(1750)).toMatchObject({ param_face_angle_x: -7, param_body_angle_x: -3, stage: 2 });
  tick(9749);
  expect(ids()).toEqual([settle.id]);
  expect(diagnostics[0]).toEqual({
    event: "neutral.gesture", mode: "sustained", gestureId: settle.id, neutralContext: normal
  });
  tick(9750);
  expect(tick(10_280)).toMatchObject({ param_face_angle_x: -7, scale: 1.002, stage: 2 });
  expect(tick(11_100)).toEqual({ param_face_angle_x: -7, param_body_angle_x: -3, stage: 2, scale: 1 });
  for (let now = 11_200; now <= 39_700; now += 100) tick(now);
  expect(ids()).toEqual([settle.id, glance.id]);
  for (let now = 39_800; now <= 200_000; now += 100) tick(now);
  expect(ids().filter(id => id === settle.id)).toHaveLength(1);
  expect(ids().filter(id => id === glance.id).length).toBeGreaterThan(1);
});

it("allows extended rest, spaces out focused gestures and avoids a recent repeat when alternatives exist", () => {
  const temporary: NeutralMotionAsset = { ...glance, multipliers: {}, cooldownMs: 90_000 };
  const rest = player([temporary], () => 0.99);
  const focused = player([temporary]);
  const regular = player([temporary, { ...temporary, id: "other" }]);
  focused.set({ focus: "focused" });
  for (let now = 0; now <= 12_000; now += 100) {
    regular.tick(now);
    focused.tick(now);
  }
  expect(regular.ids()).toEqual([glance.id]);
  expect(focused.ids()).toEqual([]);
  for (let now = 12_100; now <= 95_000; now += 100) {
    regular.tick(now);
    focused.tick(now);
  }
  for (let now = 0; now <= 180_000; now += 100) rest.tick(now);
  expect(focused.ids()).toEqual([glance.id]);
  expect(regular.ids()).toEqual([glance.id, "other"]);
  expect(rest.ids()).toEqual([]);
});

it("can resettle after a long pause and avoids repeating the previous eligible temporary", () => {
  let draw = 0;
  const other = { ...settle, id: "shift" };
  const { tick, ids } = player([settle, other, glance, { ...glance, id: "other" }], () => draw);
  tick(0);
  tick(450);
  tick(1750);
  tick(9750);
  tick(11_000);
  // Both are eligible again. The first one would win the same draw without suppression.
  tick(42_000);
  expect(ids()).toEqual([settle.id, glance.id, "other"]);
  draw = 0.9;
  tick(45_449);
  expect(ids()).toHaveLength(3);
  tick(45_450);
  expect(ids().at(-1)).toBe("shift");
});

it("skips zero weights, incompatible models and clips consisting only of unmapped lip-sync controls", () => {
  const mouth: NeutralMotionAsset = {
    ...settle, id: "empty", axes: {}, stageAxes: {},
    clip: { entry: "lead-in", durationMs: 1000, fixed: { param_mouth_extra: 1 } }
  };
  const { set, tick, ids, store, send, diagnostics } = player([{ ...glance, weight: 0 }, settle, mouth]);
  store.bindNeutralMotionModel([
    ...parameters.filter(target => target.parameterId !== "param_body_angle_x"),
    { parameterId: "param_mouth_extra", displayName: "Mouth", min: 0, max: 1, default: 0 }
  ], []);
  set({});
  for (let now = 0; now <= 60_000; now += 100) tick(now);
  expect(ids()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  expect(diagnostics.at(-1)?.neutralMotionAssetDiagnostic).toContain("No controls outside lip sync");
});

it.each([
  [{ attention: "none" }, "other"],
  [{ attention: "partner" }, settle.id],
  [{ attention: "partner", focus: "focused" }, "other"],
  [{ attention: "none", participation: "listening" }, settle.id],
  [{ attention: "partner", participation: "speaking" }, "other"]
] as const)("uses all authored conditions and relative weights at a fixed draw %o", (context, expected) => {
  const other = { ...settle, id: "other", when: {}, multipliers: {}, weight: 2.5 };
  const { set, tick, ids } = player([settle, other], () => 0.5);
  set(context);
  tick(0);
  tick(1000);
  expect(ids()).toEqual([expected]);
});

it("does not restart for identical updates or turn on speaker changes, then replaces even omitted axes", () => {
  const { set, tick, send, ids } = player([settle, game]);
  set({ attention: "partner" });
  tick(0);
  tick(450);
  tick(1750);
  set({ attention: "partner" });
  tick(2000);
  set({ attention: "partner", participation: "speaking" });
  expect(tick(2300).stage).toBe(2);
  expect(tick(4000).stage).toBe(2);
  expect(ids()).toEqual([settle.id]);
  set({ attention: "game" });
  tick(4200);
  tick(4649);
  expect(ids()).toEqual([settle.id]);
  expect(tick(4650).param_face_angle_x).toBe(-7);
  expect(tick(5250)).toEqual({ param_face_angle_x: 4, stage: 0, scale: 1 });
  expect(send.mock.calls.map(([message]) => message.payload.gestureId)).toEqual([settle.id, game.id]);
  set({ attention: "viewers", focus: "focused" });
  tick(5300);
  tick(5750);
  expect(tick(6150)).toEqual({ stage: 0, scale: 1 });
  expect(ids()).toHaveLength(2);
});

it("refreshes the weighted choice when focus changes, but periodic draws may also keep the current posture", () => {
  const other = { ...settle, id: "other", when: {}, multipliers: {}, weight: 1, cooldownMs: 0 };
  const { set, tick, ids } = player([{ ...settle, cooldownMs: 0 }, other], () => 0.5);
  set({});
  tick(0);
  tick(1000);
  tick(2400);
  set({ focus: "focused" });
  tick(3000);
  tick(4000);
  tick(5400);
  expect(ids()).toEqual([settle.id, "other"]);
  tick(120_000);
  expect(ids()).toEqual([settle.id, "other"]);
});

it("gives actual play priority through its hold and retries an interrupted posture at its cooldown", () => {
  const { store, tick, ids } = player([settle]);
  tick(0);
  store.applySpeechMotion({ ...key, op: "begin" }, 1, 80);
  tick(450);
  const play = { ...key, op: "play", clip: {
    entry: "preserve-clock", durationMs: 1000, hold: { ms: 300, untilSpeechEnd: true },
    tracks: { param_face_angle_x: [[0, 0], [1000, 16]] }
  }, parameters } as const;
  store.applySpeechMotion(play, 2, 500); // wrong owner
  const before = tick(850).param_face_angle_x!;
  expect(before).toBeLessThan(0);
  store.applySpeechMotion(play, 1, 850);
  expect(tick(850).param_face_angle_x).toBe(before);
  expect(tick(4000).param_face_angle_x).toBe(16);
  store.applySpeechMotion({ ...key, op: "end" }, 1, 4100);
  expect(tick(4399).param_face_angle_x).toBe(16);
  tick(4400);
  tick(12_449);
  expect(ids()).toEqual([settle.id]);
  tick(12_450);
  expect(tick(13_750).param_face_angle_x).toBe(-7);
  expect(ids()).toEqual([settle.id, settle.id]);
});

it("handles play and cancellation between frames, ignores stale play and resumes the latest context", () => {
  const { store, tick, ids, set } = player([{ ...settle, cooldownMs: 0 }, game]);
  set({});
  tick(0);
  tick(450);
  const play = { ...key, op: "play", stageY: [[0, 0], [3000, 20]] } as const;
  store.applySpeechMotion({ ...key, op: "begin" }, 1, 510);
  store.applySpeechMotion(play, 1, 520);
  store.applySpeechMotion({ ...key, op: "cancel" }, 1, 530);
  tick(540);
  store.applySpeechMotion(play, 1, 550);
  tick(560);
  expect(ids()).toEqual([settle.id, settle.id]);
  store.applySpeechMotion({ ...key, generation: 2, op: "begin" }, 1, 580);
  store.applySpeechMotion({ ...play, generation: 2 }, 1, 590);
  set({ attention: "game" });
  tick(600);
  tick(1700);
  expect(ids()).toHaveLength(2);
  store.releaseAll(1800, 1);
  tick(1800);
  expect(ids()).toEqual([settle.id, settle.id, game.id]);
});

it("interrupts a temporary gesture without replaying the settled posture underneath", () => {
  const { store, tick, ids } = player([{ ...settle, cooldownMs: 0 }, glance]);
  tick(0);
  tick(450);
  tick(1750);
  tick(9750);
  expect(tick(10_280).scale).toBeCloseTo(1.002);
  store.applySpeechMotion({ ...key, op: "begin" }, 1, 10_280);
  store.applySpeechMotion({ ...key, op: "play", stageY: [[0, 0], [1000, 20]] }, 1, 10_280);
  expect(tick(11_000).scale).toBe(1);
  expect(tick(11_460).stage).toBe(20);
  expect(tick(11_860)).toMatchObject({ stage: 2, param_face_angle_x: -7 });
  expect(ids()).toEqual([settle.id, glance.id]);
});

it("retires the old owner on replacement between frames, generation advance, clear and disconnect", () => {
  const { channel, set, tick, send, diagnostics } = player([game, { ...settle, cooldownMs: 0 }]);
  set({ attention: "game" });
  tick(0);
  tick(450);
  tick(1050);
  channel.disconnect(1);
  const replacement = vi.fn();
  set({ attention: "game" }, 1, 2, replacement);
  tick(1100);
  expect(tick(1500).param_face_angle_x).toBeUndefined();
  const newest = vi.fn();
  set({ attention: "game" }, 1, 2, newest);
  tick(1550);
  expect(send).toHaveBeenCalledTimes(1);
  expect(replacement).not.toHaveBeenCalled();
  expect(newest).toHaveBeenCalledTimes(1);
  set({ attention: "game" }, 2, 2, newest);
  tick(2000);
  tick(2450);
  expect(newest).toHaveBeenCalledTimes(2);
  expect(diagnostics.at(-1)).toMatchObject({ connectionGeneration: 2, generation: 2, gestureId: game.id });
  channel.apply(2, { op: "clear", generation: 2 }, newest);
  tick(2500);
  tick(2950);
  expect(diagnostics.at(-1)).toMatchObject({ neutralContext: normal, gestureId: settle.id });
  expect(diagnostics.at(-1)).not.toHaveProperty("generation");
  set({ attention: "game" }, 3, 2, newest);
  tick(3000);
  tick(3450);
  channel.disconnect(2);
  tick(3500);
  tick(3950);
  expect(newest).toHaveBeenCalledTimes(3);
  expect(tick(5250).stage).toBe(2);
});
