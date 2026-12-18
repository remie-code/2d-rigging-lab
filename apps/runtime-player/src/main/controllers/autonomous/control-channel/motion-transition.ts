import type { MotionClip, MotionStageChannel, MotionTrack } from "./speech-motion-assets";
import type { RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";

export const SPEECH_MOTION_ENTRY_MS = 180;
export const SPEECH_MOTION_RELEASE_MS = 400;
export const SPEECH_MOTION_MAX_OPEN_HOLD_MS = 30_000;

type AxisMode = "target" | "relative";
export type NeutralMotion = {
  readonly clip: MotionClip;
  readonly mode: "sustained" | "temporary";
  readonly axes?: Readonly<Record<string, AxisMode>>;
  readonly stageAxes?: Readonly<Partial<Record<MotionStageChannel, AxisMode>>>;
};

export function blendMotion(from: number, to: number, fraction: number): number {
  const t = Math.max(0, Math.min(1, fraction));
  const eased = t * t * t * (t * (t * 6 - 15) + 10);
  return from + (to - from) * eased;
}

export function sampleMotionTrack(points: MotionTrack, elapsed: number, linear = false): number {
  let [fromTime, from] = points[0]!;
  for (let index = 1; index < points.length; index += 1) {
    const [toTime, to] = points[index]!;
    if (elapsed <= toTime) {
      const fraction = (elapsed - fromTime) / (toTime - fromTime);
      return linear ? from + (to - from) * Math.max(0, fraction) : blendMotion(from, to, fraction);
    }
    fromTime = toTime;
    from = to;
  }
  return from;
}

export function semanticAxis(id: string, parameter?: RuntimePlayerMappingTarget): string {
  const alias = parameter?.projectPresetAlias ?? id;
  return alias.startsWith("param_") ? alias.slice(6).replaceAll("_", ".") : alias;
}

export function reservedForLipSync(id: string, axis: string): boolean {
  return axis.startsWith("mouth.") || id.startsWith("param_mouth_");
}

type Range = Pick<RuntimePlayerMappingTarget, "min" | "max">;

export function bounded(value: number, range?: Range): number {
  return range ? Math.max(range.min, Math.min(range.max, value)) : value;
}

// Measure the displayed trajectory, including physiology, releases and interruptions.
// One observation per timestamp. Never extrapolate across a stalled frame source.
export class MotionHistory<T> {
  readonly #frames: { time: number; value: T }[] = [];

  record(time: number, value: T): void {
    if (time < (this.#frames.at(-1)?.time ?? time)) this.#frames.length = 0;
    if (time === this.#frames.at(-1)?.time) this.#frames.pop();
    while (this.#frames.length && this.#frames[0]!.time < time - 125) this.#frames.shift();
    this.#frames.push({ time, value });
  }

  velocity(now: number, current: number, read: (value: T) => number | undefined): number {
    for (const { time, value } of this.#frames) {
      const previous = read(value);
      if (previous !== undefined && now - time >= 16 && now - time <= 125) return (current - previous) / (now - time);
    }
    return 0;
  }

  clear(): void {
    this.#frames.length = 0;
  }
}

// Some authored turns include a short stationary key or a small intermediate
// step. Join at the first extremum, not at that step back toward the centre.
export function firstTurn(points: MotionTrack, from: number) {
  const start = points[0]![1];
  let index = 1;
  while (index + 1 < points.length) {
    const value = points[index]![1];
    if ((value - start) * (points[index + 1]![1] - value) < 0) break;
    index++;
  }
  const [time, goal] = points[index] ?? points[0]!;
  return { time, goal, start, from };
}

type Profile = { tau: number; limit: number; drift: number; keep: number; tail: number };
const profiles = new Map<string, Profile>([
  ["face.angle.x", { tau: 115, limit: 1.1, drift: 0.13, keep: 1, tail: 1800 }],
  ["face.angle.y", { tau: 135, limit: 1.15, drift: 0.24, keep: 0.49, tail: 800 }],
  ["face.angle.z", { tau: 178, limit: 1.6, drift: 0.44, keep: 0.84, tail: 1650 }],
  ["body.angle.x", { tau: 225, limit: 1.1, drift: 0.46, keep: 0.95, tail: 2300 }],
  ["body.angle.y", { tau: 205, limit: 1.1, drift: 0.46, keep: 0.94, tail: 1950 }],
  ["body.angle.z", { tau: 215, limit: 1.06, drift: 0.46, keep: 0.94, tail: 2100 }],
  ["stage.y", { tau: 170, limit: 1.7, drift: 0, keep: 1, tail: SPEECH_MOTION_RELEASE_MS }],
  ["stage.scale", { tau: 190, limit: 0.005, drift: 0, keep: 1, tail: SPEECH_MOTION_RELEASE_MS }]
]);

export type CurveInput = {
  axis: string;
  mode: AxisMode | undefined;
  neutral: boolean;
  points: MotionTrack;
  range: Range | undefined;
  entry: MotionClip["entry"] | "fixed";
  entryMs: number;
  linear: boolean;
  from: number;
  anchor: number | undefined;
  velocity: number;
  base: number;
  rest: number;
  turn: ReturnType<typeof firstTurn> | undefined;
};

export function createMotionCurve(input: CurveInput) {
  const { axis, mode, neutral, points, range, entry, entryMs, linear, from, velocity, rest, turn } = input;
  const profile = profiles.get(axis);
  const gaze = axis === "eyeball.x" || axis === "eyeball.y";
  const start = points[0]![1];
  const automatic = profile && axis !== "face.angle.x" && entry === "preserve-clock" && start === rest;
  const relative = mode === "relative" || (mode === undefined && automatic);
  const tau = profile?.tau ?? (gaze ? 65 : 145);
  const limit = profile?.limit ?? (range ? (range.max - range.min) * 0.035 : 0);
  const momentum = Math.max(-limit, Math.min(limit, velocity * tau));
  const arrive = mode === undefined && turn && axis === "face.angle.x" ? turn.time : points[1]?.[0];
  const join = mode === "target" && axis !== "stage.scale" && !axis.startsWith("eye.")
    ? arrive || entryMs : Math.min(entryMs, arrive || entryMs);
  const last = points.at(-1)!;
  const before = points.at(-2);
  const tail = !neutral && profile && axis !== "face.angle.y" && before && points.length > 2 && last[1] === rest;
  const anchor = relative ? input.anchor ?? from : undefined;
  const excursion = relative ? points.reduce((peak, [, value]) => Math.max(peak, Math.abs(value - start)), 0) : 0;

  function sample(elapsed: number, base: number): number {
    if (entry === "fixed") return start;
    if (elapsed === 0) return from;
    const carried = momentum * (1 - Math.exp(-elapsed / tau));
    const leadIn = entry === "lead-in" ? SPEECH_MOTION_ENTRY_MS : 0;
    if (elapsed < leadIn && !relative) return blendMotion(from + carried, start, elapsed / leadIn);
    const time = Math.max(0, elapsed - leadIn);
    let value = sampleMotionTrack(points, time, linear);
    if (tail && time > before[0]) {
      // An authored return to the default is a hand-off. Slow that final
      // segment before centre; the live layer below completes it at its own pace.
      const t = Math.min(1, (time - before[0]) / (last[0] - before[0]));
      // Keep the same lingering pose near rest. Ease into a fuller return
      // over the first eighth of the range on the opposite side of rest.
      const opposition = (rest - from) * Math.sign(before[1] - rest);
      const span = range ? (before[1] > rest ? rest - range.min : range.max - rest) : Math.abs(before[1] - rest);
      const onset = blendMotion(0.1, 0.4, span > 0 ? opposition / (span / 8) : 0);
      const eased = t <= onset ? t : onset + (1 - Math.exp(-5 * (t - onset))) / 5;
      value = blendMotion(before[1], rest, eased);
    }
    const drift = neutral && profile ? (base - input.base) * profile.drift * blendMotion(0, 1, time / 950) : 0;
    if (relative) {
      // Retain one anchor across consecutive relative moves. Repeated shifts
      // must not integrate to a hard stop or multiply zoom without bound.
      const settle = blendMotion(0, 1, time / Math.min(1280, last[0] || entryMs));
      // Also account for a fast early peak, even when an interruption keeps
      // restarting a long clip well before the time-based easing can settle.
      const progress = excursion > 0 ? Math.abs(value - start) / excursion : 0;
      const offset = (anchor! - from) * Math.max(settle, progress);
      const keep = neutral ? 1 : profile?.keep ?? 1;
      const origin = rest + (from + offset + carried - rest) * (1 - (1 - keep) * settle);
      const delta = axis === "stage.scale" ? origin * (value / start - 1) : value - start;
      const room = !range ? Infinity : delta > 0 ? range.max - origin : origin - range.min;
      const span = !range ? 0 : delta > 0 ? range.max - rest : rest - range.min;
      const gain = span > 0 ? Math.max(0, Math.min(1, room / (0.58 * span))) : 1;
      return origin + delta * gain + drift;
    }
    if (leadIn) return value + drift;
    if (axis === "face.angle.x" && turn && mode === undefined && time < turn.time) {
      return blendMotion(from + carried, turn.goal, time / turn.time) + drift;
    }
    if (axis === "eyeball.x" && mode === undefined && turn && time < turn.time) {
      // Reduce the authored eye lead when already facing the destination.
      // For a straight-ahead track, let the eyes lead the returning head.
      const distance = turn.goal - turn.start;
      const remaining = turn.goal - turn.from;
      const fade = blendMotion(1, 0, time / turn.time);
      if (Math.abs(distance) > 0.001 && (value - start) * distance > 0) {
        value += (value - start) * (Math.max(0, Math.min(1, remaining / distance)) - 1) * fade;
      } else if (points[1]?.[1] === start) {
        value += Math.max(-0.49, Math.min(0.49, (turn.start - turn.from) * 0.022))
          * blendMotion(0, 1, time / Math.min(turn.time / 2, 280)) * fade;
      }
    }
    return value + blendMotion(from + carried - start, 0, time / join) + drift;
  }

  return { sample, anchor, releaseMs: tail ? profile.tail : SPEECH_MOTION_RELEASE_MS };
}
