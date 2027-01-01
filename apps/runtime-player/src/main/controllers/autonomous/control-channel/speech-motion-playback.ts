import { speechMotionStageRanges, type MotionClip, type MotionStageChannel, type MotionTrack } from "./speech-motion-assets";
import type { RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import { MotionLane } from "./motion-lane";
import {
  blendMotion, firstTurn, MotionHistory, reservedForLipSync, semanticAxis, SPEECH_MOTION_ENTRY_MS, SPEECH_MOTION_MAX_OPEN_HOLD_MS,
  SPEECH_MOTION_RELEASE_MS, type NeutralMotion
} from "./motion-transition";

export {
  blendMotion, sampleMotionTrack, SPEECH_MOTION_ENTRY_MS, SPEECH_MOTION_MAX_OPEN_HOLD_MS, SPEECH_MOTION_RELEASE_MS,
  type NeutralMotion
} from "./motion-transition";

type Pose = Record<string, number>;
type Stage = Partial<Record<MotionStageChannel, number>>;
const stageChannels = ["y", "scale", "horizontal", "depth"] as const;

function gazeVisibility(left: number | undefined, right: number | undefined): number {
  const open = Math.max(left ?? right ?? 1, right ?? left ?? 1);
  return blendMotion(0, 1, (open - 0.04) / 0.31);
}

export class SpeechMotionPlayback {
  readonly #parameters = new Map<string, MotionLane>();
  readonly #stage = new Map<MotionStageChannel, MotionLane>();
  readonly #history = new MotionHistory<Pose>();
  readonly #stageHistory = new Map<MotionStageChannel, MotionHistory<number>>();
  readonly #eyes = new Map<string, string>();
  #parameterBase: Pose = {};
  #stageBase: Stage = {};
  #neutralUntil = -Infinity;

  start(clip: MotionClip, now: number, parameters: readonly RuntimePlayerMappingTarget[]): void {
    this.#start(clip, now, parameters);
  }

  /** Explicit transition. Autonomous selection must defer to isSpeechMotionActive. */
  startNeutral(motion: NeutralMotion, now: number, parameters: readonly RuntimePlayerMappingTarget[]): void {
    this.#start(motion.clip, now, parameters, motion);
  }

  isSpeechMotionActive(now: number): boolean {
    for (const lane of this.#parameters.values()) if (lane.active(now)) return true;
    for (const lane of this.#stage.values()) if (lane.active(now)) return true;
    return false;
  }

  /** Query after sampling, so an expired release no longer owns its axis. */
  hasForeground(id: string): boolean {
    return this.#parameters.get(id)?.hasForeground ?? false;
  }

  /** The motion and any authored hold; excludes the resting pose and release. */
  isNeutralMotionActive(now: number): boolean {
    return now < this.#neutralUntil;
  }

  #start(clip: MotionClip, now: number, parameters: readonly RuntimePlayerMappingTarget[], neutral?: NeutralMotion): void {
    const kind = neutral?.mode ?? "speech";
    const leadIn = clip.entry === "lead-in" ? SPEECH_MOTION_ENTRY_MS : 0;
    const animationEnd = now + leadIn + clip.durationMs;
    const holdAfterEnd = !neutral && clip.hold?.untilSpeechEnd ? clip.hold.ms : undefined;
    const releaseAt = animationEnd + (holdAfterEnd === undefined ? clip.hold?.ms ?? 0 : SPEECH_MOTION_MAX_OPEN_HOLD_MS);
    this.#neutralUntil = neutral ? releaseAt : -Infinity;
    for (const [id, lane] of this.#parameters) lane.interrupt(now, this.#parameterBase[id] ?? lane.rest);
    for (const [id, lane] of this.#stage) lane.interrupt(now, this.#stageBase[id] ?? lane.rest);

    // Model-bound clips use the model's semantic axes and safe operating ranges.
    // An unbound speech clip remains an authored-track preview.
    const bound = !!neutral || parameters.length > 0;
    const targets = new Map(parameters.map(target => [target.parameterId, target]));
    const axisFor = (id: string) => semanticAxis(id, targets.get(id));
    const tracks = Object.entries(clip.tracks ?? {});
    const yaw = tracks.find(([id]) => axisFor(id) === "face.angle.x");
    let turn: ReturnType<typeof firstTurn> | undefined;
    if (yaw && bound && neutral?.axes?.[yaw[0]] !== "relative" && clip.entry === "preserve-clock") {
      const [id, points] = yaw;
      const base = this.#parameterBase[id] ?? targets.get(id)?.default ?? clip.defaults?.[id] ?? 0;
      turn = firstTurn(points, this.#parameters.get(id)?.sample(now, base) ?? base);
    }
    if (bound) {
      for (const id of [...targets.keys(), ...Object.keys(clip.tracks ?? {}), ...Object.keys(clip.fixed ?? {})]) {
        const axis = axisFor(id);
        if (axis.startsWith("eye.") || axis.startsWith("eyeball.")) this.#eyes.set(axis, id);
      }
    }
    // A fixed lid can open immediately. Preserve the gaze that was visible
    // before that change, not a hidden key underneath the closed eyelids.
    const left = this.#eyes.get("eye.left.open") ?? "param_eye_left_open";
    const right = this.#eyes.get("eye.right.open") ?? "param_eye_right_open";
    const lid = (id: string) => this.#parameters.get(id)?.sample(now, this.#parameterBase[id] ?? 1) ?? this.#parameterBase[id];
    const beforeLeft = lid(left);
    const beforeRight = lid(right);
    const before = gazeVisibility(beforeLeft, beforeRight);
    const after = gazeVisibility(clip.fixed?.[left] ?? beforeLeft, clip.fixed?.[right] ?? beforeRight);
    if (after > before) {
      for (const key of ["eyeball.x", "eyeball.y"]) {
        const id = this.#eyes.get(key);
        const lane = id && this.#parameters.get(id);
        if (id && lane) lane.resumeVisibleGaze(now, this.#parameterBase[id] ?? lane.rest, before / after);
      }
    }
    const addParameter = (id: string, points: MotionTrack, fixed: boolean) => {
      const target = targets.get(id);
      const axis = bound ? axisFor(id) : "";
      if (reservedForLipSync(id, axis)) return;
      const rest = target?.default ?? clip.defaults?.[id] ?? 0;
      const lane = this.#parameters.get(id) ?? new MotionLane();
      const posture = !fixed && !axis.startsWith("eye.") && !axis.startsWith("brow.") &&
        (axis.startsWith("face.angle.") || axis.startsWith("body.angle.") ||
          axis.startsWith("eyeball.") || neutral?.axes?.[id] !== undefined);
      lane.start(now, {
        kind, axis, points, rest, range: target, base: this.#parameterBase[id] ?? rest, turn,
        neutral: !!neutral, mode: neutral?.axes?.[id], entry: fixed ? "fixed" : clip.entry,
        entryMs: Math.min(SPEECH_MOTION_RELEASE_MS, clip.durationMs), linear: false,
        animationEnd, releaseAt: kind === "sustained" && posture ? Infinity : releaseAt, holdAfterEnd,
        velocity: value => bound ? this.#history.velocity(now, value, pose => pose[id]) : 0
      });
      this.#parameters.set(id, lane);
    };
    for (const [id, points] of tracks) addParameter(id, points, false);
    for (const [id, value] of Object.entries(clip.fixed ?? {})) addParameter(id, [[0, value]], true);

    for (const id of stageChannels) {
      const points = clip.stage?.[id];
      if (!points) continue;
      const rest = id === "scale" ? 1 : 0;
      const entry = id === "y" && clip.stageYLeadIn ? "lead-in" : clip.entry;
      // Explicit speech Y/scale end at the last key, independently of voice.
      const explicit = id === "y" || id === "scale";
      const trackEnd = points.length === 1 ? clip.durationMs : points.at(-1)![0];
      const end = now + (entry === "lead-in" ? SPEECH_MOTION_ENTRY_MS : 0) + (explicit ? trackEnd : clip.durationMs);
      const until = neutral ? Math.max(end, releaseAt) : explicit ? end : releaseAt;
      if (neutral) this.#neutralUntil = Math.max(this.#neutralUntil, until);
      const lane = this.#stage.get(id) ?? new MotionLane();
      lane.start(now, {
        kind, axis: bound ? "stage." + id : "", points, rest, entry, base: this.#stageBase[id] ?? rest,
        neutral: !!neutral, mode: neutral?.stageAxes?.[id], range: speechMotionStageRanges[id], turn: undefined,
        linear: id === "scale" && !!clip.stageScaleLinear,
        entryMs: Math.min(id === "scale" ? clip.stageScaleEntryMs ?? SPEECH_MOTION_RELEASE_MS : SPEECH_MOTION_RELEASE_MS, end - now),
        animationEnd: end, releaseAt: kind === "sustained" ? Infinity : until,
        holdAfterEnd: explicit ? undefined : holdAfterEnd,
        velocity: value => bound ? this.#stageHistory.get(id)?.velocity(now, value, v => v) ?? 0 : 0
      });
      this.#stage.set(id, lane);
    }
  }

  end(now: number): void {
    for (const lane of this.#parameters.values()) lane.end(now);
    for (const lane of this.#stage.values()) lane.end(now);
  }

  release(now: number): void {
    this.#release(now, false);
  }

  releaseNeutral(now: number): void {
    this.#neutralUntil = -Infinity;
    this.#release(now, true);
  }

  #release(now: number, neutral: boolean): void {
    for (const [id, lane] of this.#parameters) lane.release(now, this.#parameterBase[id] ?? lane.rest, neutral);
    for (const [id, lane] of this.#stage) lane.release(now, this.#stageBase[id] ?? lane.rest, neutral);
  }

  parameters(now: number, base: Pose): Pose {
    this.#parameterBase = base;
    const values = this.#parameters.size ? { ...base } : base;
    for (const [id, lane] of this.#parameters) {
      const value = lane.sample(now, base[id] ?? lane.rest);
      if (value !== undefined) values[id] = value;
      if (lane.empty) this.#parameters.delete(id);
    }
    // Gate owned gaze after composing both lids; unowned physiology is untouched.
    const left = this.#eyes.get("eye.left.open") ?? "param_eye_left_open";
    const right = this.#eyes.get("eye.right.open") ?? "param_eye_right_open";
    const visible = gazeVisibility(values[left], values[right]);
    if (visible < 1) {
      for (const key of ["eyeball.x", "eyeball.y"]) {
        const id = this.#eyes.get(key);
        const lane = id && this.#parameters.get(id);
        if (id && lane) values[id] = lane.rest + (values[id]! - lane.rest) * visible;
      }
    }
    this.#history.record(now, values);
    return values;
  }

  stage(now: number, id: MotionStageChannel, base: number | null): number | undefined {
    const rest = base ?? (id === "scale" ? 1 : 0);
    this.#stageBase[id] = rest;
    const lane = this.#stage.get(id);
    const value = lane?.sample(now, rest);
    if (lane?.empty) this.#stage.delete(id);
    const history = this.#stageHistory.get(id) ?? new MotionHistory<number>();
    history.record(now, value ?? rest);
    this.#stageHistory.set(id, history);
    return value;
  }

  clear(): void {
    this.#parameters.clear();
    this.#stage.clear();
    this.#eyes.clear();
    this.#history.clear();
    this.#stageHistory.clear();
    this.#parameterBase = {};
    this.#stageBase = {};
    this.#neutralUntil = -Infinity;
  }
}
