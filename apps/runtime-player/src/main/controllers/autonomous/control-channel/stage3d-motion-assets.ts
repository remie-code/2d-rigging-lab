import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fields, id, loadMotionAssetFiles, numberIn } from "./motion-asset-files";
import { validateNeutralSelection, type NeutralSelection } from "./neutral-motion-assets";

/** Resolved by the active Unity model, including its optional calibration. */
export type Stage3dMotionCapabilities = {
  readonly speechIds: readonly string[];
  readonly neutralIds: readonly string[];
  readonly faceRoles: readonly string[];
  readonly fingers: boolean;
  readonly legs: boolean;
  readonly chinRight: boolean;
  readonly gaze: boolean;
};

type Approval = { readonly id: string; readonly sha256: string };
type Clip = {
  readonly version: 1;
  readonly id: string;
  readonly durationMs: number;
  readonly entry: Readonly<Record<string, number>>;
  readonly tracks: readonly {
    readonly target: string;
    readonly keys: readonly { readonly timeMs: number; readonly value: readonly number[] }[];
  }[];
  readonly optionalTargets?: readonly string[];
};
export type Stage3dNeutralMotion = Clip & NeutralSelection & { readonly kind: "sustained" | "temporary" };
type Speech = Clip & { readonly kind: "speech" };
export type Stage3dMotionApproval = {
  readonly root: string;
  readonly speech: readonly Approval[];
  readonly neutral: readonly Approval[];
};

const positiveDurations = ["hipsMs", "trunkMs", "neckMs", "headMs", "faceMs", "fingersMs", "releaseMs"];

function validEntry(entry: unknown, durationMs: number) {
  return fields(entry, ["cueMs", "holdMs", ...positiveDurations].join(" ")) &&
    numberIn(entry.cueMs, 0, durationMs) && entry.cueMs < durationMs &&
    numberIn(entry.holdMs, 0, Number.MAX_VALUE) &&
    positiveDurations.every(key => numberIn(entry[key], Number.MIN_VALUE, Number.MAX_VALUE));
}

function dimensions(target: string): number {
  if (/^rotation\.(Hips|Spine|Chest|Neck|Head|(Shoulder|UpperArm|LowerArm|Hand)\.[LR])$/.test(target) ||
      /^finger\.(Thumb|Index|Middle|Ring|Little)[123]\.[LR]$/.test(target)) return 4;
  if (target === "position.Hips") return 3;
  if (target === "gaze.xy") return 2;
  if (target === "gaze.weight" || target === "contact.chinRight" ||
      /^face\.(Blink|EyeSmile|Wink\.[LR]|MouthSmile|Startled|WrySmile)$/.test(target)) return 1;
  throw new Error("unknown target " + target);
}

function validValue(value: unknown, size: number): value is number[] {
  if (!Array.isArray(value) || value.length !== size || !value.every(Number.isFinite)) return false;
  if (size === 4) return Math.abs(value.reduce((sum, v) => sum + v * v, 0) - 1) <= 1e-4;
  if (size === 3) return true;
  return value.every(component => numberIn(component, size === 2 ? -1 : 0, 1));
}

function validateTrack(track: unknown, durationMs: number, temporary: boolean): string {
  if (!fields(track, "target keys") || typeof track.target !== "string" ||
      !Array.isArray(track.keys) || !track.keys.length) throw new Error("invalid track");
  const size = dimensions(track.target);
  let last = -1;
  for (const [index, key] of track.keys.entries()) {
    if (!fields(key, "timeMs value") || !numberIn(key.timeMs, 0, durationMs) ||
        key.timeMs <= last || !validValue(key.value, size)) throw new Error("invalid key for " + track.target);
    // A temporary gesture is an offset. Its first and last poses must be neutral.
    if (temporary && (index === 0 || index === track.keys.length - 1) &&
        key.value.some((component, axis) => axis === 3 ? Math.abs(component) !== 1 : component !== 0)) {
      throw new Error("nonzero gesture endpoint " + track.target);
    }
    last = key.timeMs;
  }
  return track.target;
}

function validateClip(value: unknown, neutral: boolean): asserts value is Speech | Stage3dNeutralMotion {
  const common = "version id kind durationMs entry tracks optionalTargets";
  if (!fields(value, neutral ? common + " description weight cooldownMs when multipliers" : common) ||
      value.version !== 1 || !id(value.id) || value.id === "none" ||
      (neutral ? value.kind !== "temporary" && value.kind !== "sustained" : value.kind !== "speech") ||
      !numberIn(value.durationMs, Number.MIN_VALUE, Number.MAX_VALUE) || !validEntry(value.entry, value.durationMs) ||
      !Array.isArray(value.tracks) || !value.tracks.length) throw new Error("invalid 3D motion fields, kind or timing");
  if (neutral) validateNeutralSelection(value);
  const targets = new Set<string>();
  for (const track of value.tracks) {
    const target = validateTrack(track, value.durationMs, value.kind === "temporary");
    if (targets.has(target)) throw new Error("duplicate target " + target);
    targets.add(target);
  }
  const optional = value.optionalTargets;
  if (optional !== undefined && (!Array.isArray(optional) || new Set(optional).size !== optional.length ||
      !optional.every(target => targets.has(target) && target.startsWith("face.")))) {
    throw new Error("optionalTargets must name distinct face tracks");
  }
}

function supported(target: string, capabilities: Stage3dMotionCapabilities): boolean {
  if (target.startsWith("finger.")) return capabilities.fingers;
  if (target === "position.Hips") return capabilities.legs;
  if (target === "contact.chinRight") return capabilities.chinRight && capabilities.fingers;
  if (target.startsWith("gaze.")) return capabilities.gaze;
  if (target.startsWith("face.")) {
    return capabilities.faceRoles.includes(target.slice(5)) &&
      (target !== "face.Startled" || capabilities.faceRoles.includes("MouthFlat"));
  }
  return true; // The remaining rotation roles are mandatory on all Stage3D models.
}

export function playableStage3dMotion(clip: Clip, capabilities: Stage3dMotionCapabilities): boolean {
  let playable = false;
  for (const { target } of clip.tracks) {
    if (supported(target, capabilities)) playable = true;
    else if (!clip.optionalTargets?.includes(target)) return false;
  }
  return playable;
}

export async function loadStage3dMotionAssets(userData: string, report: (message: string) => void) {
  function parse(neutral: boolean) {
    return (value: unknown, bytes: Buffer) => {
      validateClip(value, neutral);
      const approval = Object.freeze({ id: value.id, sha256: createHash("sha256").update(bytes).digest("hex") });
      return { clip: value, approval };
    };
  }
  const [speech, neutral] = await Promise.all([
    loadMotionAssetFiles(userData, "stage3d-motions/speech", parse(false), report),
    loadMotionAssetFiles(userData, "stage3d-motions/neutral", parse(true), report)
  ]);
  const approval: Stage3dMotionApproval = Object.freeze({
    root: resolve(userData, "stage3d-motions"),
    speech: Object.freeze(Array.from(speech.values(), source => source.approval)),
    neutral: Object.freeze(Array.from(neutral.values(), source => source.approval))
  });
  return {
    approval,
    speech,
    selectNeutral(capabilities: Stage3dMotionCapabilities): readonly Stage3dNeutralMotion[] {
      const ids = new Set(capabilities.neutralIds);
      return Object.freeze(Array.from(neutral.values()).flatMap(({ clip }) =>
        clip.kind !== "speech" && ids.has(clip.id) && playableStage3dMotion(clip, capabilities) ? [clip] : []));
    }
  };
}
