import type { RuntimePlayerMappingSlot, RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import { fields, id, numberIn, record } from "./motion-asset-files";

export type MotionTrack = readonly (readonly [timeMs: number, value: number])[];
export const speechMotionStageRanges = {
  y: { min: -200, max: 200 },
  scale: { min: 0.1, max: 10 },
  horizontal: { min: -1, max: 1 },
  depth: { min: -1, max: 1 }
} as const;
export type MotionStageChannel = keyof typeof speechMotionStageRanges;
export type MotionClip = {
  readonly entry: "lead-in" | "preserve-clock";
  readonly durationMs: number;
  readonly tracks?: Readonly<Record<string, MotionTrack>>;
  readonly fixed?: Readonly<Record<string, number>>;
  readonly defaults?: Readonly<Record<string, number>>;
  readonly hold?: { readonly ms: number; readonly untilSpeechEnd?: boolean };
  readonly stage?: Readonly<Partial<Record<MotionStageChannel, MotionTrack>>>;
  readonly stageYLeadIn?: boolean;
  readonly stageScaleLinear?: boolean;
  readonly stageScaleEntryMs?: number;
};

function validateTrack(value: unknown, durationMs: number, min: number, max: number): boolean {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1024 || value[0]?.[0] !== 0) return false;
  let last = -1;
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2 || !numberIn(point[0], 0, durationMs) ||
        point[0] <= last || !numberIn(point[1], min, max)) return false;
    last = point[0];
  }
  return true;
}

export function validateMotionClip(value: unknown, label: string): asserts value is MotionClip {
  if (!fields(value, "entry durationMs tracks fixed defaults hold stage stageYLeadIn stageScaleLinear stageScaleEntryMs") ||
      (value.entry !== "lead-in" && value.entry !== "preserve-clock") ||
      !numberIn(value.durationMs, 1, 10_000) || !Number.isInteger(value.durationMs)) {
    throw new Error(`${label}: invalid clip fields, entry or durationMs`);
  }
  const durationMs = value.durationMs;
  const tracks = value.tracks === undefined ? {} : value.tracks;
  const fixed = value.fixed === undefined ? {} : value.fixed;
  const defaults = value.defaults === undefined ? {} : value.defaults;
  if (!record(tracks) || !record(fixed) || !record(defaults)) throw new Error(`${label}: invalid parameter maps`);
  for (const [name, points] of Object.entries(tracks)) {
    if (!id(name) || Object.hasOwn(fixed, name) || !validateTrack(points, durationMs, -1e6, 1e6)) {
      throw new Error(`${label}: invalid or conflicting track ${name}`);
    }
  }
  for (const [name, scalar] of Object.entries(fixed)) {
    if (!id(name) || !numberIn(scalar, -1e6, 1e6)) throw new Error(`${label}: invalid fixed value ${name}`);
  }
  for (const [name, scalar] of Object.entries(defaults)) {
    if (!(Object.hasOwn(tracks, name) || Object.hasOwn(fixed, name)) || !numberIn(scalar, -1e6, 1e6)) {
      throw new Error(`${label}: invalid default ${name}`);
    }
  }
  if (value.hold !== undefined && (!fields(value.hold, "ms untilSpeechEnd") ||
      !numberIn(value.hold.ms, 0, 30_000) || !Number.isInteger(value.hold.ms) ||
      (value.hold.untilSpeechEnd !== undefined && typeof value.hold.untilSpeechEnd !== "boolean"))) {
    throw new Error(`${label}: invalid hold`);
  }
  if (value.stage !== undefined) {
    if (!fields(value.stage, "y scale horizontal depth")) throw new Error(`${label}: invalid Stage fields`);
    for (const [channel, points] of Object.entries(value.stage)) {
      const { min, max } = speechMotionStageRanges[channel as MotionStageChannel];
      if (!validateTrack(points, durationMs, min, max)) throw new Error(`${label}: invalid Stage track ${channel}`);
    }
  }
  if ((value.stageYLeadIn !== undefined &&
        (typeof value.stageYLeadIn !== "boolean" || !record(value.stage) || !value.stage.y)) ||
      (value.stageScaleLinear !== undefined &&
        (typeof value.stageScaleLinear !== "boolean" || !record(value.stage) || !value.stage.scale)) ||
      (value.stageScaleEntryMs !== undefined &&
        (!numberIn(value.stageScaleEntryMs, 1, 400) || !record(value.stage) || !value.stage.scale))) {
    throw new Error(`${label}: invalid Stage timing option`);
  }
  if (![tracks, fixed, value.stage ?? {}].some((map) => Object.keys(map).length > 0)) {
    throw new Error(`${label}: clip contains no controls`);
  }
}

export function speechMotionModelIssue(
  clip: MotionClip,
  parameters: readonly RuntimePlayerMappingTarget[] | null,
  slots: readonly RuntimePlayerMappingSlot[] | null
): string | null {
  if (parameters === null) return "No model is loaded.";
  for (const name of [...Object.keys(clip.tracks ?? {}), ...Object.keys(clip.fixed ?? {})]) {
    const parameter = parameters.find(({ parameterId }) => parameterId === name);
    if (!parameter) return `Missing writable model parameter: ${name}.`;
    if (slots?.some((slot) => slot.group === "mouth" &&
        slot.target?.parameterId === name)) return `Model parameter ${name} is reserved for lip sync.`;
    const expected = clip.defaults?.[name];
    if (expected !== undefined && parameter.default !== expected) {
      return `Model parameter ${name} requires default ${expected}; found ${parameter.default}.`;
    }
    const values = clip.tracks?.[name]?.map(([, value]) => value) ?? [clip.fixed![name]!];
    if (values.some((value) => value < parameter.min || value > parameter.max)) {
      return `Model parameter ${name} has insufficient range [${parameter.min}, ${parameter.max}].`;
    }
  }
  return null;
}
