import {
  neutralAttentionValues, neutralFocusValues, neutralParticipationValues, type NeutralContext
} from "./neutral-context";
import { description, fields, id, loadMotionAssetFiles, numberIn, record } from "./motion-asset-files";
import { validateMotionClip, type MotionClip, type MotionStageChannel } from "./two-d-motion-clip";

type AxisMode = "target" | "relative";
type ContextConditions = { readonly [K in keyof NeutralContext]?: readonly NeutralContext[K][] };
type ContextMultipliers = {
  readonly [K in keyof NeutralContext]?: Readonly<Partial<Record<NeutralContext[K], number>>>
};

/** One external definition is both a candidate and a structural playback input. */
export type NeutralMotionAsset = {
  readonly version: 1;
  readonly id: string;
  readonly description: string;
  readonly mode: "sustained" | "temporary";
  readonly clip: MotionClip;
  readonly axes?: Readonly<Record<string, AxisMode>>;
  readonly stageAxes?: Readonly<Partial<Record<MotionStageChannel, AxisMode>>>;
  readonly weight: number;
  readonly cooldownMs: number;
  readonly when?: ContextConditions;
  readonly multipliers?: ContextMultipliers;
};

export type NeutralSelection = Pick<NeutralMotionAsset, "description" | "weight" | "cooldownMs" | "when" | "multipliers">;
export type NeutralMotionSnapshot = { readonly motions: readonly NeutralMotionAsset[] };

const contextValues = {
  attention: neutralAttentionValues, focus: neutralFocusValues, participation: neutralParticipationValues
} satisfies Record<keyof NeutralContext, readonly string[]>;

function validateContextMap(value: unknown, field: "when" | "multipliers"): void {
  if (value === undefined) return;
  if (!record(value) || Object.keys(value).length === 0) throw new Error(`invalid ${field}`);
  for (const [axis, rule] of Object.entries(value)) {
    if (!Object.hasOwn(contextValues, axis)) throw new Error(`unknown ${field} axis ${axis}`);
    const allowed: readonly string[] = contextValues[axis as keyof NeutralContext];
    if (field === "when") {
      if (!Array.isArray(rule) || rule.length === 0 || new Set(rule).size !== rule.length ||
          !rule.every((item) => allowed.includes(item))) throw new Error(`invalid when.${axis}`);
    } else if (!record(rule) || Object.keys(rule).length === 0 ||
        !Object.entries(rule).every(([key, factor]) => allowed.includes(key) && numberIn(factor, 0, 1e6))) {
      throw new Error(`invalid multipliers.${axis}`);
    }
  }
}

function validateAxes(value: unknown, tracks: object | undefined, label: string): void {
  if (value === undefined) return;
  if (!record(value)) throw new Error(`invalid ${label}`);
  for (const [key, mode] of Object.entries(value)) {
    if (!tracks || !Object.hasOwn(tracks, key) || (mode !== "target" && mode !== "relative")) {
      throw new Error(`invalid ${label}.${key}`);
    }
  }
}

export function validateNeutralSelection(value: Record<string, unknown>): void {
  if (!description(value.description)) throw new Error("invalid description");
  if (!numberIn(value.weight, 0, 1e6)) throw new Error("invalid weight");
  if (!numberIn(value.cooldownMs, 0, Number.MAX_SAFE_INTEGER) || !Number.isInteger(value.cooldownMs)) {
    throw new Error("invalid cooldownMs");
  }
  validateContextMap(value.when, "when");
  validateContextMap(value.multipliers, "multipliers");
}

function parseAsset(value: unknown): NeutralMotionAsset {
  if (!fields(value, "version id description mode clip axes stageAxes weight cooldownMs when multipliers") ||
      value.version !== 1 || !id(value.id) || value.id === "none") {
    throw new Error("invalid neutral motion version, fields or id");
  }
  if (value.mode !== "sustained" && value.mode !== "temporary") throw new Error("invalid mode");
  validateNeutralSelection(value);
  validateMotionClip(value.clip, value.id);
  if (value.clip.hold?.untilSpeechEnd) throw new Error("neutral motions cannot hold until speech ends");
  validateAxes(value.axes, value.clip.tracks, "axes");
  validateAxes(value.stageAxes, value.clip.stage, "stageAxes");
  return value as NeutralMotionAsset;
}

export async function loadNeutralMotionSnapshot(
  userData: string, report: (message: string) => void
): Promise<NeutralMotionSnapshot> {
  const sources = await loadMotionAssetFiles(userData, "neutral", parseAsset, report);
  return { motions: Object.freeze(Array.from(sources.values())) };
}

/** Eligibility and authored weights only. Timing, repetition and the option to rest belong to the player. */
export function neutralMotionWeight(asset: NeutralSelection, context: NeutralContext): number {
  const { when, multipliers } = asset;
  const { attention, focus, participation } = context;
  if ((when?.attention && !when.attention.includes(attention)) ||
      (when?.focus && !when.focus.includes(focus)) ||
      (when?.participation && !when.participation.includes(participation))) return 0;
  return asset.weight * (multipliers?.attention?.[attention] ?? 1) *
    (multipliers?.focus?.[focus] ?? 1) * (multipliers?.participation?.[participation] ?? 1);
}
