import type { TrackingFrame } from "../../../preload/input-tracking-frame-contract";

export type VowelLabel = "a" | "i" | "u" | "e" | "o";

export const vowelLabels: readonly VowelLabel[] = ["a", "i", "u", "e", "o"];

/**
 * The 8 mouth features used for classification (design §2.1). Left/right ARKit
 * shapes are averaged into a single symmetric feature.
 */
export type VowelFeatureVector = {
  readonly jawOpen: number;
  readonly mouthFunnel: number;
  readonly mouthPucker: number;
  readonly mouthClose: number;
  readonly mouthSmile: number;
  readonly mouthStretch: number;
  readonly mouthLowerDown: number;
  readonly mouthUpperUp: number;
};

/** The six mouth poses use the same feature order as Stage3D FaceResponse. */
export type VowelReferenceVectors = {
  readonly neutral: VowelFeatureVector;
  readonly a: VowelFeatureVector;
  readonly i: VowelFeatureVector;
  readonly u: VowelFeatureVector;
  readonly e: VowelFeatureVector;
  readonly o: VowelFeatureVector;
};

type Vowels = Record<VowelLabel, number>;

export type VowelEstimate = {
  readonly mouthOpen: number;
  readonly vowels: Readonly<Vowels>;
};

const featureKeys: readonly (keyof VowelFeatureVector)[] = [
  "jawOpen",
  "mouthFunnel",
  "mouthPucker",
  "mouthClose",
  "mouthSmile",
  "mouthStretch",
  "mouthLowerDown",
  "mouthUpperUp"
];

const rest: Readonly<Vowels> = { a: 0, i: 0, u: 0, e: 0, o: 0 };
const frameMs = 1000 / 60;
const holdMs = 80;
const releaseMs = 140;
const recoveryMs = 120;
const lipTauMs = 33;

/**
 * Default reference vectors bundled for users who have not calibrated their own
 * vowels. Values are the per-label blendshape means from the primary capture,
 * reduced to the 8 classification features (L/R averaged).
 *
 * Source: test_data/iFaceMocap/vowels/vowel-captures.json (captured 2026-07-06,
 * user's own speech, ~90-frame window mean per label). Baked in so the estimator
 * never reads JSON at runtime; see design §2.2 / §6 "既定参照".
 */
export const defaultVowelReferenceVectors: VowelReferenceVectors = {
  neutral: {
    jawOpen: 0.0448,
    mouthFunnel: 0.02,
    mouthPucker: 0.04,
    mouthClose: 0.0588,
    mouthSmile: 0.036,
    mouthStretch: 0.0794,
    mouthLowerDown: 0.065,
    mouthUpperUp: 0.02
  },
  a: {
    jawOpen: 0.6068,
    mouthFunnel: 0.14,
    mouthPucker: 0.0622,
    mouthClose: 0.1292,
    mouthSmile: 0.0044,
    mouthStretch: 0.2943,
    mouthLowerDown: 0.6024,
    mouthUpperUp: 0.1
  },
  i: {
    jawOpen: 0.1102,
    mouthFunnel: 0.09,
    mouthPucker: 0.03,
    mouthClose: 0.07,
    mouthSmile: 0.1232,
    mouthStretch: 0.1426,
    mouthLowerDown: 0.3339,
    mouthUpperUp: 0.1078
  },
  u: {
    jawOpen: 0.1501,
    mouthFunnel: 0.4659,
    mouthPucker: 0.3961,
    mouthClose: 0.1483,
    mouthSmile: 0.0023,
    mouthStretch: 0.1238,
    mouthLowerDown: 0.1624,
    mouthUpperUp: 0.0466
  },
  e: {
    jawOpen: 0.2356,
    mouthFunnel: 0.1163,
    mouthPucker: 0.0565,
    mouthClose: 0.1164,
    mouthSmile: 0.0496,
    mouthStretch: 0.1571,
    mouthLowerDown: 0.3015,
    mouthUpperUp: 0.0642
  },
  o: {
    jawOpen: 0.2704,
    mouthFunnel: 0.1918,
    mouthPucker: 0.1888,
    mouthClose: 0.226,
    mouthSmile: 0,
    mouthStretch: 0.1279,
    mouthLowerDown: 0.1766,
    mouthUpperUp: 0.038
  }
};

/**
 * Extract the 8 mouth features from a raw tracking frame (design §2.1).
 * Missing blendshapes are treated as 0 (ARKit omits inactive channels).
 */
export function extractVowelFeatureVector(
  frame: Pick<TrackingFrame, "blendshapes">
): VowelFeatureVector {
  const blendshapes = frame.blendshapes;

  return {
    jawOpen: readShape(blendshapes.jawOpen),
    mouthFunnel: readShape(blendshapes.mouthFunnel),
    mouthPucker: readShape(blendshapes.mouthPucker),
    mouthClose: readShape(blendshapes.mouthClose),
    mouthSmile: averageShape(
      blendshapes.mouthSmile_L,
      blendshapes.mouthSmile_R
    ),
    mouthStretch: averageShape(
      blendshapes.mouthStretch_L,
      blendshapes.mouthStretch_R
    ),
    mouthLowerDown: averageShape(
      blendshapes.mouthLowerDown_L,
      blendshapes.mouthLowerDown_R
    ),
    mouthUpperUp: averageShape(
      blendshapes.mouthUpperUp_L,
      blendshapes.mouthUpperUp_R
    )
  };
}

function distance(
  features: VowelFeatureVector,
  reference: VowelFeatureVector
): number {
  let sum = 0;
  for (const key of featureKeys) {
    const delta = features[key] - reference[key];
    sum += delta * delta;
  }
  return Math.sqrt(sum);
}

function ease(value: number, low: number, high: number): number {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

// Scale mixing to the spacing of the five calibrated poses, as in the
// original 2D classifier. Five poses yield ten distances.
function blendTemperature(references: VowelReferenceVectors): number {
  const distances: number[] = [];
  for (const [i, a] of vowelLabels.entries()) {
    for (let j = i + 1; j < vowelLabels.length; j++) {
      distances.push(distance(references[a], references[vowelLabels[j]!]));
    }
  }
  distances.sort((a, b) => a - b);
  return 0.3 * (distances[4]! + distances[5]!) / 2;
}

function mouthTarget(
  features: VowelFeatureVector,
  references: VowelReferenceVectors,
  strengths?: Readonly<Vowels>
): VowelEstimate {
  const activity = distance(features, references.neutral);
  // Ease across the old 0.15 cutoff before applying temporal smoothing.
  if (activity <= 0.09) return { mouthOpen: 0, vowels: rest };
  const temperature = blendTemperature(references);
  const vowels = { ...rest };
  let nearest = Infinity;
  for (const label of vowelLabels) {
    vowels[label] = distance(features, references[label]);
    nearest = Math.min(nearest, vowels[label]);
  }
  const mouthOpen = ease(activity, 0.09, 0.21) * activity / (activity + nearest);
  let total = 0;
  for (const label of vowelLabels) {
    const delta = vowels[label] - nearest;
    const weight = temperature > 0 ? Math.exp(-delta / temperature) : Number(delta === 0);
    vowels[label] = weight * Math.max(0, strengths?.[label] ?? 1);
    total += vowels[label];
  }
  if (total > 0) {
    for (const label of vowelLabels) vowels[label] = vowels[label] / total * mouthOpen;
  }
  return { mouthOpen, vowels };
}

/** One history per live tracking stream. Use observation time, since settings
 * edits and mirror changes can republish a frame without new motion. */
export class RuntimePlayerVowelLipsyncState {
  private mouthOpen = 0;
  private readonly vowels = { ...rest };
  private lastTimestampMs: number | undefined;
  private lostMs = 0;
  private recoveryLeftMs = 0;

  reset(): void {
    this.mouthOpen = 0;
    Object.assign(this.vowels, rest);
    this.lastTimestampMs = undefined;
    this.lostMs = this.recoveryLeftMs = 0;
  }

  estimate(input: {
    readonly timestampMs: number;
    readonly tracked: boolean;
    readonly features: VowelFeatureVector;
    readonly references: VowelReferenceVectors;
    readonly strengthByVowel?: Readonly<Vowels>;
  }): VowelEstimate {
    let dt = this.lastTimestampMs === undefined ? frameMs : input.timestampMs - this.lastTimestampMs;
    if (Number.isFinite(input.timestampMs) && dt > 0) {
      this.lastTimestampMs = input.timestampMs;
      if (input.tracked) {
        // Like StageMotion, account for a long interruption as missing time
        // before giving the new observation one normal response step.
        if (dt > 100) {
          this.loseTracking(dt - frameMs);
          dt = frameMs;
        }
        if (this.lostMs > holdMs) this.recoveryLeftMs = recoveryMs;
        this.lostMs = 0;
        this.recoveryLeftMs = Math.max(0, this.recoveryLeftMs - dt);
        this.blend(
          mouthTarget(input.features, input.references, input.strengthByVowel),
          dt, lipTauMs + 0.5 * this.recoveryLeftMs
        );
      } else {
        this.loseTracking(dt);
      }
    }
    return { mouthOpen: this.mouthOpen, vowels: { ...this.vowels } };
  }

  private loseTracking(dt: number): void {
    this.lostMs += dt;
    if (this.lostMs > holdMs) {
      this.blend({ mouthOpen: 0, vowels: rest }, Math.min(dt, this.lostMs - holdMs), releaseMs);
    }
  }

  private blend(target: VowelEstimate, dt: number, tau: number): void {
    const rate = 1 - Math.exp(-dt / tau);
    this.mouthOpen += rate * (target.mouthOpen - this.mouthOpen);
    for (const label of vowelLabels) {
      this.vowels[label] += rate * (target.vowels[label] - this.vowels[label]);
    }
  }
}

function readShape(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? value : 0;
}

function averageShape(left: number | undefined, right: number | undefined): number {
  if (left === undefined || !Number.isFinite(left)) return readShape(right);
  if (right === undefined || !Number.isFinite(right)) return left;
  return (left + right) / 2;
}
