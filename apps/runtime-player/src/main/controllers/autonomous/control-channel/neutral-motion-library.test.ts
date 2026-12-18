import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAutoMappingSlots, createDirectTargetCandidates } from "../../../models/two-d/mapping/runtime-export-auto-mapping";
import {
  neutralAttentionValues, neutralFocusValues, neutralParticipationValues, type NeutralContext
} from "./neutral-context";
import { loadNeutralMotionSnapshot, neutralMotionWeight, type NeutralMotionAsset } from "./neutral-motion-assets";
import { speechMotionModelIssue, validateMotionClip } from "./speech-motion-assets";
import { SpeechMotionPlayback } from "./speech-motion-playback";

const source = new URL("../../../../../assets/neutral-motions/", import.meta.url);
const modelFile = process.env.NEUTRAL_MOTION_MODEL_JSON;
const diagnostics: string[] = [];
let profile: string;
let library: readonly NeutralMotionAsset[];

beforeAll(async () => {
  profile = await mkdtemp(join(tmpdir(), "neutral-library-"));
  await cp(source, join(profile, "neutral-motions"), { recursive: true });
  library = (await loadNeutralMotionSnapshot(profile, message => diagnostics.push(message))).motions;
});

afterAll(async () => {
  await rm(profile, { recursive: true, force: true });
});

// Writable controls in use on r844. Keep ordinary runs independent of a local model export.
function controls(names: string[], min: number, max: number, rest = 0) {
  return names.map(name => ({ parameterId: "param_" + name, displayName: name, min, max, default: rest }));
}
const targets = [
  ...controls(["face_angle_x", "face_angle_y", "face_angle_z"], -30, 30),
  ...controls(["body_angle_x", "body_angle_z"], -10, 10),
  ...controls(["eyeball_x", "eyeball_y", "brow_left_y", "brow_right_y"], -1, 1),
  ...controls(["eye_left_open", "eye_right_open"], 0, 1, 1)
];
const base = { ...Object.fromEntries(targets.map(p => [p.parameterId, p.default])), param_mouth_open: 0.38 };
function motion(id: string) {
  const asset = library.find(m => m.id === id);
  if (!asset) throw new Error("Missing motion: " + id);
  return asset;
}
function sample(player: SpeechMotionPlayback, ms: number): Record<string, number> {
  return {
    ...player.parameters(ms, base),
    y: player.stage(ms, "y", 0) ?? 0,
    scale: player.stage(ms, "scale", 1) ?? 1
  };
}

describe("distributed neutral motions", () => {
  it("loads every JSON from an isolated profile and uses only the intended controls", async () => {
    const files = (await readdir(source)).filter(f => f.endsWith(".json"));
    expect(diagnostics).toEqual(["Neutral motion assets: " + join(profile, "neutral-motions")]);
    expect(library).toHaveLength(files.length);
    for (const m of library) {
      expect(speechMotionModelIssue(m.clip, targets, []), m.id).toBeNull();
      expect(Object.keys(m.clip.stage ?? {}).every(axis => ["y", "scale"].includes(axis)), m.id).toBe(true);
    }
  });

  it.runIf(modelFile)("checks the exported input manifest and automatic lip sync mapping", async () => {
    const model = JSON.parse(await readFile(modelFile!, "utf8"));
    const payload = { artifacts: { model } } as Parameters<typeof createAutoMappingSlots>[0];
    const writable = createDirectTargetCandidates(payload);
    const slots = createAutoMappingSlots(payload);
    for (const m of library) expect(speechMotionModelIssue(m.clip, writable, slots), m.id).toBeNull();
  });

  for (const attention of neutralAttentionValues) {
    it(`offers alternative postures and gestures for each ${attention} state`, () => {
      for (const focus of neutralFocusValues) for (const participation of neutralParticipationValues) {
        const context = { attention, focus, participation };
        const candidates = library.filter(m => neutralMotionWeight(m, context) > 0);
        const poses = candidates.filter(m => m.mode === "sustained");
        expect(poses.length).toBeGreaterThanOrEqual(3);
        expect(poses.some(m => m.cooldownMs === 0)).toBe(true);
        expect(candidates.length - poses.length).toBeGreaterThanOrEqual(3);
        if (focus === "focused") {
          for (const m of candidates) expect(["unwind", "change-sides", "long-exhale", "glance-partner", "look-up"])
            .not.toContain(m.id);
        }
        for (const m of poses) {
          const tracks = m.clip.tracks!;
          const yaw = tracks.param_face_angle_x!.at(-1)![1];
          if (attention === "partner") expect(yaw, m.id).toBeLessThan(-10);
          else expect(Math.abs(yaw), m.id).toBeLessThan(8);
          if (attention === "viewers") expect(tracks.param_eyeball_y!.at(-1)![1], m.id).toBeGreaterThan(0);
        }
      }
    });
  }

  it("keeps listening independent of turning, and favours the quieter or more relaxed variants in context", () => {
    const normal: NeutralContext = { attention: "game", focus: "normal", participation: "neither" };
    const weight = (id: string, patch: Partial<NeutralContext>) =>
      neutralMotionWeight(motion(id), { ...normal, ...patch });
    expect(weight("glance-partner", {})).toBe(0);
    expect(weight("glance-partner", { participation: "listening" })).toBeGreaterThan(0);
    expect(weight("partner-listen", { participation: "listening" })).toBe(0);
    expect(weight("screen-read", { focus: "focused" })).toBeGreaterThan(weight("screen-read", {}));
    expect(weight("long-exhale", { focus: "relaxed" })).toBeGreaterThan(weight("long-exhale", {}));
  });

  it("plays every clip from a nonzero pose and returns only temporary gestures to that pose", () => {
    for (const m of library) {
      const p = new SpeechMotionPlayback();
      sample(p, 0);
      p.startNeutral(motion("partner-listen"), 0, targets);
      const before = sample(p, 7000);
      sample(p, 7100);
      p.startNeutral(m, 7200, targets);
      expect(sample(p, 7200), m.id).toEqual(before);
      let moved = false;
      for (let t = 25; t < m.clip.durationMs; t += 25) {
        const frame = sample(p, 7200 + t);
        expect(frame.param_mouth_open).toBe(base.param_mouth_open);
        expect(Object.values(frame).every(Number.isFinite), m.id).toBe(true);
        if (Object.keys(frame).some(key => Math.abs(frame[key]! - before[key]!) > 0.01)) moved = true;
      }
      expect(moved, m.id).toBe(true);
      const end = 7200 + m.clip.durationMs;
      const held = sample(p, end + 500);
      expect(p.isNeutralMotionActive(end + 500)).toBe(false);
      if (m.mode === "temporary") expect(held, m.id).toEqual(before);
      else {
        expect(held.param_face_angle_x, m.id).toBeCloseTo(m.clip.tracks!.param_face_angle_x!.at(-1)![1]);
        expect(sample(p, end + 15000), m.id).toEqual(held);
      }
    }
  });

  it("lets the eyes check the screen while the body stays with the speaker", () => {
    const p = new SpeechMotionPlayback();
    sample(p, 0);
    p.startNeutral(motion("partner-closer"), 0, targets);
    const before = sample(p, 6000);
    p.startNeutral(motion("glance-game"), 6500, targets);
    const looking = sample(p, 8000);
    expect(looking.param_face_angle_x!).toBeGreaterThan(-12);
    expect(looking.param_eyeball_x!).toBeGreaterThan(0.2);
    expect(looking.param_body_angle_x!).toBeLessThan(-4);
    expect(Math.abs(looking.param_face_angle_z!)).toBeLessThan(Math.abs(before.param_face_angle_z!));
    expect(sample(p, 11500)).toEqual(before);
  });

  it("hands off the same natural laughter ending to the screen, partner or a longer blink", async () => {
    const file = new URL("../speech-motions/shared-laughter.json", source);
    const clip: unknown = JSON.parse(await readFile(file, "utf8")).clips["shared-laughter-partner-v1"];
    validateMotionClip(clip, "shared laughter");
    for (const id of ["screen-return", "partner-listen", "unwind"]) {
      const p = new SpeechMotionPlayback();
      // Match the small partner-side bias at the start of the r844 comparison (seed 137).
      p.parameters(0, { ...base, param_face_angle_x: -0.03 });
      p.start(clip, 0, targets);
      for (let t = 25; t < 5500; t += 25) {
        if (t === 4600) p.end(4595);
        sample(p, t);
      }
      expect(p.isSpeechMotionActive(5500)).toBe(false);
      const before = sample(p, 5500);
      expect(before.param_face_angle_x!).toBeLessThan(-10);
      p.startNeutral(motion(id), 5500, targets);
      const start = sample(p, 5500);
      expect(start.param_face_angle_x).toBeCloseTo(before.param_face_angle_x!);
      expect(start.scale).toBeCloseTo(before.scale!);
      if (id === "screen-return") {
        const eyesFirst = sample(p, 5700);
        expect(eyesFirst.param_eyeball_x!).toBeGreaterThan(0.3);
        expect(eyesFirst.param_face_angle_x!).toBeLessThan(-10);
        expect(Math.abs(sample(p, 6800).param_face_angle_x!)).toBeLessThan(2);
      } else if (id === "partner-listen") {
        for (let t = 5525; t < 11100; t += 25) expect(sample(p, t).param_face_angle_x!).toBeLessThan(-10);
      } else {
        expect(sample(p, 6660).param_eye_left_open!).toBe(0);
        expect(sample(p, 7100).param_eye_left_open!).toBe(1);
      }
    }
  });
});
