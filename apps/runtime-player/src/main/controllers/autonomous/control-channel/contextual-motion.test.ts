import { describe, expect, it } from "vitest";
import laughter from "../../../../../assets/speech-motions/shared-laughter.json";
import smiles from "../../../../../assets/speech-motions/smile-nuances.json";
import recoil from "../../../../../assets/speech-motions/startled-recoil.json";
import type { RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import type { MotionClip } from "./speech-motion-assets";
import { SpeechMotionPlayback, type NeutralMotion } from "./speech-motion-playback";
import { SpeechMotionState } from "./speech-motion-state";

const yaw = "param_face_angle_x";
const pitch = "param_face_angle_y";
const tilt = "param_face_angle_z";
const body = "param_body_angle_x";
const gaze = "param_eyeball_x";
const left = "param_eye_left_open";
const right = "param_eye_right_open";
const laugh = laughter.clips["shared-laughter-partner-v1"] as unknown as MotionClip;
const smile = smiles.clips["01-soft"] as unknown as MotionClip;
const surprise = recoil.clips["startled-recoil-game-v1"] as unknown as MotionClip;
const model: RuntimePlayerMappingTarget[] = [yaw, pitch, tilt, body, "param_body_angle_z", gaze, "param_eyeball_y",
  left, right, "param_shared_laughter", "param_startled", "param_brow_left_y", "param_brow_right_y"].map(parameterId => {
  const max = parameterId.includes("face") ? 30 : parameterId.includes("body") ? 10 : 1;
  const lid = [left, right].includes(parameterId);
  return { parameterId, displayName: parameterId, default: lid ? 1 : 0, min: lid ? 0 : -max, max };
});
const base = { [left]: 1, [right]: 1, [gaze]: 0, [yaw]: 0, [body]: 0, param_mouth_open: 0.61 };
const pose: NeutralMotion = {
  mode: "sustained",
  axes: { [yaw]: "target", [body]: "target" },
  stageAxes: { y: "target", scale: "target" },
  clip: { durationMs: 1000, entry: "preserve-clock",
    tracks: { [yaw]: [[0, 0], [1000, -18]], [body]: [[0, 0], [1000, -4]] },
    stage: { y: [[0, 0], [1000, 7]], scale: [[0, 1], [1000, 1.05]] }
  }
};

function seated() {
  const playback = new SpeechMotionPlayback();
  playback.parameters(0, base);
  playback.startNeutral(pose, 0, model);
  playback.parameters(1000, base);
  playback.stage(1000, "y", 0);
  playback.stage(1000, "scale", 1);
  return playback;
}

describe("contextual motion transitions", () => {
  it("moves from the current heading directly to the authored target with a smaller eye lead", () => {
    const p = seated();
    p.start(smile, 1000, model);
    const lookingForward = new SpeechMotionPlayback();
    lookingForward.start(smile, 1000, model);
    expect(p.parameters(1000, base)[yaw]).toBe(-18);
    expect(Math.abs(p.parameters(1200, base)[gaze]!)).toBeLessThan(Math.abs(lookingForward.parameters(1200, base)[gaze]!));
    for (let time = 1250; time < 1880; time += 25) {
      expect(p.parameters(time, base)[yaw]).toBeLessThanOrEqual(-14);
    }
    expect(p.parameters(1880, base)[yaw]).toBeCloseTo(-14);
    expect(p.parameters(2360, base)[body]).toBeLessThan(-5);
    expect(p.stage(2500, "scale", 1)).toBeCloseTo(1.05 * 1.009);
    expect(p.parameters(5800, base)[yaw]).toBeLessThan(-10);
    expect(p.parameters(8200, base)).toMatchObject({ [yaw]: -18, [body]: -4 });
  });

  it("preserves the first laugh's natural tail and takes the next posture from there", () => {
    const s = new SpeechMotionState();
    const key = { generation: 1, sectionIndex: 0 };
    s.sampleModelParameters(0, base);
    s.apply({ ...key, op: "begin" }, 1, 0);
    s.apply({ ...key, op: "play", clip: laugh, parameters: model }, 1, 0);
    s.apply({ ...key, op: "end" }, 1, 4595);
    const time = laugh.durationMs;
    expect(s.isSpeechMotionActive(time - 1)).toBe(true);
    expect(s.isSpeechMotionActive(time)).toBe(false);
    const atEnd = s.sampleModelParameters(time, base);
    expect(atEnd[yaw]).toBeLessThan(-4);
    expect(atEnd[body]).toBeLessThan(-1);
    s.startNeutral(pose, time, model);
    expect(s.sampleModelParameters(time, base)[yaw]).toBe(atEnd[yaw]);
    expect(s.sampleModelParameters(time + 1000, base)[yaw]).toBeCloseTo(-18);
    expect(s.isNeutralMotionActive(time + 1000)).toBe(false);
    expect(s.sampleModelParameters(time + 25_000, base)[yaw]).toBeCloseTo(-18);
  });

  it("keeps the laugh's lingering direction across small changes of initial heading", () => {
    for (const from of [-0.03, -0.001, 0, 0.001, 0.03]) {
      const p = new SpeechMotionPlayback();
      p.parameters(0, { ...base, [yaw]: from });
      p.start(laugh, 0, model);
      expect(p.parameters(4500, base)[yaw]).toBeCloseTo(-16, 2);
      expect(p.parameters(5500, base)[yaw], `initial yaw ${from}`).toBeCloseTo(-13.43737, 3);
    }
  });

  it.each([-1, 1])("varies the return continuously around a non-zero resting angle, direction %s", direction => {
    const rest = 5;
    const target = { ...model[0]!, default: rest, min: rest - 15, max: rest + 15 };
    const clip: MotionClip = { entry: "preserve-clock", durationMs: 1000,
      tracks: { [yaw]: [[0, rest], [500, rest + direction * 8], [1000, rest]] } };
    const tailAt = (opposingAngle: number) => {
      const p = new SpeechMotionPlayback();
      p.parameters(0, { [yaw]: rest - direction * opposingAngle });
      p.start(clip, 0, [target]);
      return direction * (p.parameters(1000, { [yaw]: rest })[yaw]! - rest);
    };
    let previous = tailAt(-15);
    expect(previous).toBeGreaterThan(6);
    for (let step = 0; step <= 150; step++) {
      const current = tailAt(step / 10);
      expect(current).toBeLessThanOrEqual(previous);
      expect(previous - current).toBeLessThan(0.5);
      previous = current;
    }
    expect(previous).toBeGreaterThan(0);
    expect(previous).toBeLessThan(3);
  });

  it("avoids a sign switch around the Stage scale and offset defaults", () => {
    const sample = (sign: number) => {
      const p = new SpeechMotionPlayback();
      p.stage(0, "y", sign * 0.001);
      p.stage(0, "scale", 1 + sign * 0.00001);
      p.start({ entry: "preserve-clock", durationMs: 1000, stage: {
        y: [[0, 0], [500, -10], [1000, 0]], scale: [[0, 1], [500, 1.03], [1000, 1]]
      } }, 0, model);
      return { y: p.stage(1000, "y", 0), scale: p.stage(1000, "scale", 1) };
    };
    expect(sample(-1).y).toBeCloseTo(sample(1).y!, 2);
    expect(sample(-1).scale).toBeCloseTo(sample(1).scale!, 4);
  });

  it("carries velocity through begin/play without following interrupted future keys", () => {
    function cut(moving: boolean) {
      const s = new SpeechMotionState();
      s.startNeutral(pose, 0, model);
      if (moving) s.sampleModelParameters(375, base);
      s.sampleModelParameters(500, base);
      const key = { generation: 1, sectionIndex: 1 };
      s.apply({ ...key, op: "begin" }, 2, 500);
      s.apply({ ...key, op: "play", clip: surprise, parameters: model }, 2, 500);
      expect(s.sampleModelParameters(500, base)[yaw]).toBe(-9);
      expect(s.sampleStageY(500)).toBeCloseTo(3.5);
      expect(s.sampleStageScale(500)).toBeCloseTo(1.025);
      const next = s.sampleModelParameters(525, base);
      expect(s.sampleModelParameters(860, base)[yaw]).toBeCloseTo(-6.8);
      expect(s.sampleModelParameters(10_000, base)[yaw]).toBeCloseTo(-9);
      return next[yaw]!;
    }
    expect(cut(true)).toBeLessThan(cut(false));
  });

  it("keeps slow explicit targets on their authored clock and honours temporary hold", () => {
    const p = seated();
    p.startNeutral({
      mode: "temporary", axes: { [yaw]: "target" },
      clip: { entry: "preserve-clock", durationMs: 1160, hold: { ms: 180 },
        tracks: { [yaw]: [[0, 0], [1160, 1.15]] } }
    }, 1000, model);
    expect(p.parameters(1400, base)[yaw]).toBeLessThan(-12);
    expect(p.parameters(2160, base)[yaw]).toBeCloseTo(1.15);
    expect(p.isNeutralMotionActive(2339)).toBe(true);
    expect(p.isNeutralMotionActive(2340)).toBe(false);
    expect(p.parameters(2340, base)[yaw]).toBeCloseTo(1.15);
    expect(p.parameters(2540, base)[yaw]).toBeCloseTo((-18 + 1.15) / 2);
    expect(p.parameters(2740, base)[yaw]).toBe(-18);
    expect(p.parameters(3000, { ...base, [body]: 1 })[body]).toBeGreaterThan(-4);
  });

  it("uses an authored difference and scale ratio, including non-default origins and model aliases", () => {
    const p = seated();
    const custom = { ...model[0]!, parameterId: "lean", projectPresetAlias: "body.angle.x" };
    p.parameters(1000, { ...base, lean: 2 });
    p.startNeutral({
      mode: "temporary", axes: { lean: "relative" }, stageAxes: { y: "relative", scale: "relative" },
      clip: { durationMs: 800, entry: "preserve-clock",
        tracks: { lean: [[0, -2], [800, 1]] },
        stage: { y: [[0, 3], [800, -1]], scale: [[0, 0.8], [800, 0.88]] } }
    }, 1000, [...model, custom]);
    expect(p.parameters(1800, { ...base, lean: 2 }).lean).toBeCloseTo(5);
    expect(p.stage(1800, "y", 0)).toBeCloseTo(3);
    expect(p.stage(1800, "scale", 1)).toBeCloseTo(1.05 * 1.1);
    expect(p.stage(2200, "y", 0)).toBeCloseTo(7);
    expect(p.stage(2200, "scale", 1)).toBeCloseTo(1.05);
  });

  it("keeps the physiological blink and mouth, centres gaze in closure, and frees transient overrides", () => {
    const p = seated();
    p.startNeutral({ mode: "sustained", clip: {
      entry: "preserve-clock", durationMs: 500, tracks: { [gaze]: [[0, 0], [500, 0.6]] },
      fixed: { param_mouth_open: 0, param_brow_left_y: 0.7 }
    } }, 1000, model);
    const closed = p.parameters(1500, { ...base, [left]: 0, [right]: 0 });
    expect(closed).toMatchObject({ [gaze]: 0, [left]: 0, param_mouth_open: 0.61, param_brow_left_y: 0.7 });
    expect(p.parameters(1900, base)).not.toHaveProperty("param_brow_left_y");
    expect(p.parameters(2000, base)[gaze]).toBeCloseTo(0.6);
    const opening = { ...base, [left]: 0.77, [right]: 0.77 };
    p.parameters(2100, opening);
    p.start(surprise, 2100, model);
    expect(p.parameters(2100, opening)[left]).toBe(0.77);
    expect(p.parameters(2750, opening)[left]).toBe(1);
    expect(p.parameters(4400, base)[gaze]).toBe(0);
    p.start(smile, 4400, model);
    expect(p.parameters(4400, base)[left]).toBe(1);
  });

  it("enters from visible gaze if a fixed-open performance cuts through a blink", () => {
    const p = seated();
    p.startNeutral({ mode: "temporary", clip: { entry: "preserve-clock", durationMs: 900,
      tracks: { [gaze]: [[0, 0], [250, 0.5]], [left]: [[0, 1], [250, 0]], [right]: [[0, 1], [250, 0]] }
    } }, 1000, model);
    expect(p.parameters(1250, base)[gaze]).toBe(0);
    p.start(smile, 1250, model);
    expect(p.parameters(1250, base)).toMatchObject({ [left]: 1, [right]: 1, [gaze]: 0 });
  });

  it.each([false, true])("releases held lids and brows on interruption, even under new lids (%s)", (ownsLids) => {
    const p = new SpeechMotionPlayback();
    p.parameters(0, base);
    p.startNeutral({ mode: "sustained", clip: { entry: "preserve-clock", durationMs: 500,
      tracks: { [yaw]: [[0, 0], [500, -10]] }, fixed: { [left]: 0, [right]: 0, param_brow_left_y: 1 },
      hold: { ms: 30_000 }
    } }, 0, model);
    expect(p.parameters(600, base)).toMatchObject({ [left]: 0, [right]: 0, param_brow_left_y: 1 });
    expect(p.isNeutralMotionActive(600)).toBe(true);
    p.start({ entry: "preserve-clock", durationMs: 500, tracks: { [yaw]: [[0, 0], [500, -5]] },
      ...(ownsLids ? { fixed: { [left]: 1, [right]: 1 } } : {}) }, 600, model);
    expect(p.isNeutralMotionActive(600)).toBe(false);
    expect(p.parameters(800, base)).toMatchObject({ [left]: ownsLids ? 1 : 0.5, param_brow_left_y: 0.5 });
    for (const time of [1000, 1500, 20_000, 30_499]) {
      const frame = p.parameters(time, base);
      expect(frame).toMatchObject({ [left]: 1, [right]: 1 });
      expect(frame).not.toHaveProperty("param_brow_left_y");
    }
    expect(p.parameters(30_500, base)[yaw]).toBeCloseTo(-10);
  });

  it.each(["temporary", "sustained", "physiology"] as const)(
    "opens fixed lids without exposing hidden %s gaze when the incoming clip omits gaze", (source) => {
      const p = new SpeechMotionPlayback();
      const live = { ...base, [gaze]: 0.2 };
      p.parameters(0, live);
      p.startNeutral({ mode: source === "sustained" ? source : "temporary", clip: {
        entry: "preserve-clock", durationMs: 900, tracks: {
          [left]: [[0, 1], [250, 0]], [right]: [[0, 1], [250, 0]],
          ...(source === "physiology" ? {} : { [gaze]: [[0, 0], [250, 0.5]] as const })
        }
      } }, 0, model);
      const displayed = source === "physiology" ? 0.2 : 0;
      expect(p.parameters(250, live)[gaze]).toBe(displayed);
      p.start({ entry: "preserve-clock", durationMs: 900, tracks: { [yaw]: [[0, 0], [900, 10]] },
        fixed: { [left]: 1, [right]: 1 } }, 250, model);
      expect(p.parameters(250, live)).toMatchObject({ [left]: 1, [right]: 1, [gaze]: displayed });
      const target = source === "sustained" ? 0.5 : 0.2;
      expect(p.parameters(450, live)[gaze]).toBeCloseTo((displayed + target) / 2);
      expect(p.parameters(650, live)[gaze]).toBeCloseTo(target);
    }
  );

  it("softens movement towards limits and restores nullable Stage Presence after release", () => {
    const p = new SpeechMotionPlayback();
    p.parameters(0, { [body]: 9.5 });
    p.stage(0, "horizontal", 0.9);
    p.stage(0, "depth", -0.9);
    p.startNeutral({ mode: "temporary", axes: { [body]: "relative" },
      stageAxes: { horizontal: "relative", depth: "relative" },
      clip: { entry: "preserve-clock", durationMs: 800, tracks: { [body]: [[0, 0], [800, 3]] },
        stage: { horizontal: [[0, 0], [800, 1]], depth: [[0, 0], [800, -1]] } }
    }, 0, model);
    const value = p.parameters(800, { [body]: 9.5 })[body]!;
    expect(value).toBeGreaterThan(9.5);
    expect(value).toBeLessThan(10);
    expect(p.stage(800, "horizontal", null)).toBe(1);
    expect(p.stage(800, "depth", null)).toBe(-1);
    expect(p.stage(1200, "horizontal", null)).toBeUndefined();
    expect(p.stage(1200, "depth", null)).toBeUndefined();
  });

  it("permits speech while a held gesture is active and discards its future, even across owner changes", () => {
    const s = new SpeechMotionState();
    s.startNeutral(pose, 0, model);
    s.startNeutral({ ...pose, mode: "temporary", clip: { ...pose.clip,
      tracks: { [yaw]: [[0, 0], [1000, 9]] }, hold: { ms: 600 } } }, 1000, model);
    const key = { generation: 1, sectionIndex: 1 };
    s.apply({ ...key, op: "begin" }, 2, 1900);
    expect(s.isNeutralMotionActive(2000)).toBe(true);
    expect(s.sampleModelParameters(2000, base)[yaw]).toBeCloseTo(9);
    s.apply({ ...key, op: "play", clip: smile, parameters: model }, 2, 2000);
    expect(s.isNeutralMotionActive(2000)).toBe(false);
    expect(s.sampleModelParameters(2000, base)[yaw]).toBeCloseTo(9);
    s.disconnect(2200, 1);
    expect(s.isSpeechMotionActive(2200)).toBe(true);
    s.disconnect(2300, 2);
    expect(s.isSpeechMotionActive(2300)).toBe(false);
    expect(s.sampleModelParameters(2700, base)[yaw]).toBeCloseTo(-18);
    s.releaseNeutral(2700);
    expect(s.sampleModelParameters(3100, base)).toEqual(base);
    expect(s.sampleStageScale(3100)).toBe(1);
    s.startNeutral(pose, 3200, model);
    s.clear();
    expect(s.sampleModelParameters(3300, base)).toEqual(base);
    expect(s.sampleStageY(3300)).toBe(0);
    expect(s.isNeutralMotionActive(3300)).toBe(false);
  });

  it("bounds rapid repeated relative shifts without accumulating towards a stop", () => {
    const p = seated();
    const shift: NeutralMotion = {
      mode: "sustained", axes: { [body]: "relative" }, stageAxes: { y: "relative", scale: "relative" },
      clip: { entry: "preserve-clock", durationMs: 6000, tracks: { [body]: [[0, 0], [100, -1], [6000, 0]] },
        stage: { y: [[0, 0], [100, 5], [6000, 0]], scale: [[0, 1], [100, 1.02], [6000, 1]] } }
    };
    for (let time = 1000; time < 201_000; time += 100) {
      p.startNeutral(shift, time, model);
      const angle = p.parameters(time + 100, base)[body]!;
      const zoom = p.stage(time + 100, "scale", 1)!;
      const y = p.stage(time + 100, "y", 0)!;
      expect(angle).toBeGreaterThan(-7);
      expect(zoom).toBeLessThan(1.10);
      expect(y).toBeLessThan(17);
    }
    p.releaseNeutral(201_000);
    expect(p.parameters(201_400, base)).toEqual(base);
    expect(p.stage(201_400, "scale", 1)).toBeUndefined();
  });
});
