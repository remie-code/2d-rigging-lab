import type { RuntimePlayerInputSessionNeutralSnapshot } from "../../../../preload/input-profile-bridge-contract";
import type { RuntimePlayerLiveParameterFrame } from "../../../../preload/live-parameter-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import type { TrackingVector3 } from "../../../../preload/input-tracking-frame-contract";
import type {
  InputProfileCalibration,
  InputProfileLearnedSign
} from "../../../controllers/tracking/input-profiles/input-profile-document";
import {
  findSemanticSlotDefinition,
  type SemanticSlotDefinition
} from "./semantic-slot-definitions";
import type { RuntimePlayerBodyFollowState } from "./body-follow-state";
import { normalizeInputProfileHeadPositionDepth } from "../../../controllers/tracking/input-profiles/input-profile-head-position-normalization";
import { resolveSemanticSlotParameterValues } from "./headless-slot-resolver";
import {
  defaultVowelReferenceVectors,
  extractVowelFeatureVector,
  RuntimePlayerVowelLipsyncState,
  type VowelEstimate,
  type VowelLabel
} from "../../../controllers/tracking/vowel-lipsync-estimator";
import { convertInputProfileVowelCalibrationToReferences } from "../../../controllers/tracking/input-profiles/input-profile-vowel-references";
import type { TrackingDrive, TrackingObservation } from "../../../controllers/tracking/tracking-drive";

export type CreateRuntimeParameterFrameInput = TrackingDrive & {
  readonly motionMirror?: boolean;
  /** Reuse non-lateral outputs when only direction changed on this observation. */
  readonly reuseUnchangedValues?: RuntimePlayerLiveParameterFrame["parameterValues"];
  readonly runtimeExportPayload: RuntimeExportLoadedPayload;
  readonly slots: readonly RuntimePlayerMappingSlot[];
  readonly sequence: number;
  readonly producedAtMs?: number;
  readonly bodyFollowState?: RuntimePlayerBodyFollowState;
  /**
   * Whether vowel lipsync is enabled for the active model (design §3.2). When
   * false (or omitted) the estimator is short-circuited and no vowel
   * parameterId is emitted. Defaults to false to keep callers that never opt in
   * on the mouth-open-only path.
   */
  readonly vowelLipsyncEnabled?: boolean;
  readonly vowelLipsyncState?: RuntimePlayerVowelLipsyncState;
};

export function createRuntimeParameterFrame<T extends CreateRuntimeParameterFrameInput>(
  input: T
): RuntimePlayerLiveParameterFrame {
  const vowelLipsyncEnabled = input.vowelLipsyncEnabled ?? false;

  // Shared vowel estimator: run at most once per frame and memoize, so the five
  // vowel slots read a single classification result (design §3 "共有推定器").
  // When disabled the estimator is never invoked (short-circuit, zero cost).
  let vowelEstimate: VowelEstimate | null = null;
  const readVowelEstimate = (): VowelEstimate => {
    if (vowelEstimate === null) {
      const state = input.vowelLipsyncState ?? new RuntimePlayerVowelLipsyncState();
      const calibration = input.inputProfile.calibration;
      const samples = calibration.vowels ?? calibration.legacyVowels;
      vowelEstimate = state.estimate({
        timestampMs: input.trackingFrame.timestampMs,
        // Older senders omit trackingStatus. A zero can repeat stale shapes.
        tracked: input.trackingFrame.blendshapes.trackingStatus !== 0,
        features: extractVowelFeatureVector(input.trackingFrame),
        references: samples === undefined
          ? defaultVowelReferenceVectors
          : convertInputProfileVowelCalibrationToReferences(samples),
        strengthByVowel: collectVowelStrengths(input.slots)
      });
    }

    return vowelEstimate;
  };

  // Stage 1 — activation: turn TrackingFrame + calibration (and the shared vowel
  // estimate / body-smoothing memory) into one scalar per slot. The scalar is
  // exactly what the transform stage used to receive inline; the head-less
  // resolver (stage 2) is agnostic to how it was produced, which is what lets
  // the autonomous generator reuse the same mapping knowledge.
  const activations: Record<string, number | null> = {};
  for (const slot of input.slots) {
    if (!slot.enabled || slot.target === null) {
      continue;
    }

    const definition = findSemanticSlotDefinition(slot.slotId);
    const lateral = slot.slotId === "head-horizontal" || slot.slotId === "head-tilt" ||
      slot.slotId === "gaze-horizontal" || slot.slotId === "body-x" || slot.slotId === "body-z";
    if (input.reuseUnchangedValues && !lateral) continue;

    // Toggle OFF: do not emit any vowel parameterId (design §3.2 — keys are not
    // published rather than published as 0), and never run the estimator.
    if (definition.sourceKind === "mouth-vowel" && !vowelLipsyncEnabled) {
      continue;
    }

    const activation = computeSlotActivation({
      definition,
      slot,
      trackingFrame: input.trackingFrame,
      sessionNeutral: input.sessionNeutral,
      calibration: input.inputProfile.calibration,
      ...(definition.sourceKind === "mouth-vowel" ||
      (definition.sourceKind === "mouth-open" && vowelLipsyncEnabled)
        ? { readVowelEstimate }
        : {})
    });
    // Apply direction after learned signs and asymmetric input ranges, before
    // the resolver's per-target inversion, physical range and body smoothing.
    activations[slot.slotId] = input.motionMirror === false && lateral && activation !== null
      ? -activation : activation;
  }

  // Stage 2 — resolve: shared head-less slot→parameter transform.
  const parameterValues = resolveSemanticSlotParameterValues({
    slots: input.slots,
    activations,
    ...(input.bodyFollowState === undefined
      ? {}
      : { bodyFollowState: input.bodyFollowState })
  });

  const producedAtMs = input.producedAtMs ?? Date.now();

  return {
    schemaVersion: "runtime-player-live-parameter-frame-v1",
    runtimeExport: {
      packageId: input.runtimeExportPayload.summary.packageId,
      packageRevision: input.runtimeExportPayload.summary.packageRevision,
      loadedAtIso: input.runtimeExportPayload.loadedAtIso
    },
    sequence: input.sequence,
    producedAtIso: new Date(producedAtMs).toISOString(),
    sourceFrameTimestampMs: input.trackingFrame.timestampMs,
    parameterValues: input.reuseUnchangedValues ? { ...input.reuseUnchangedValues, ...parameterValues } : parameterValues
  };
}

/**
 * Stage 1 dispatch. Returns the per-slot scalar the resolver consumes: an
 * activation (0..1) for weight/vowel kinds, a normalized value (-1..1) for
 * centered/body kinds, or `null` when the source is missing/non-finite. The
 * transform, invert/strength application, body smoothing, and clamp all live in
 * the resolver — this stage only reads the tracking signal.
 */
function computeSlotActivation(input: {
  readonly definition: SemanticSlotDefinition;
  readonly slot: RuntimePlayerMappingSlot;
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly calibration: InputProfileCalibration;
  readonly readVowelEstimate?: () => VowelEstimate;
}): number | null {
  switch (input.definition.sourceKind) {
    case "head-centered":
    case "body-x":
      // body-x shares head-rotation normalization with head-centered; the two
      // diverge only in the transform (body-x adds smoothing, done in stage 2).
      return computeHeadRotationNormalized(input);
    case "gaze-centered":
      return computeGazeNormalized(input);
    case "blink-left":
      return readRangeActivation(
        input.trackingFrame.blendshapes.eyeBlink_L,
        input.calibration.eyes.blinkLeftMin,
        input.calibration.eyes.blinkLeftMax
      );
    case "blink-right":
      return readRangeActivation(
        input.trackingFrame.blendshapes.eyeBlink_R,
        input.calibration.eyes.blinkRightMin,
        input.calibration.eyes.blinkRightMax
      );
    case "mouth-open":
      // Filter opening alongside the five shapes, even when all strengths are zero.
      if (input.readVowelEstimate !== undefined) {
        return input.readVowelEstimate().mouthOpen;
      }
      return readRangeActivation(
        input.trackingFrame.blendshapes.jawOpen,
        input.sessionNeutral?.jawOpen ?? input.calibration.mouth.jawOpenMin,
        input.calibration.mouth.jawOpenMax
      );
    case "mouth-smile":
      return readRangeActivation(
        readMouthSmile(input.trackingFrame),
        input.sessionNeutral?.mouthSmile ?? input.calibration.mouth.smileMin,
        input.calibration.mouth.smileMax
      );
    case "mouth-vowel":
      return computeVowelActivation(input);
    case "body-y": {
      const depth = normalizeInputProfileHeadPositionDepth({
        current: input.trackingFrame.head.positionRaw,
        sessionNeutral: input.sessionNeutral,
        calibration: input.calibration.headPositionRaw
      });
      // Lean forward on the negative side of Body Y. Receding rests at neutral.
      return depth === null ? null : -Math.max(0, depth);
    }
    case "body-z":
      return computeBodyZNormalized(input);
  }
}

function computeHeadRotationNormalized(input: {
  readonly definition: SemanticSlotDefinition;
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly calibration: InputProfileCalibration;
}): number | null {
  const rotation = input.trackingFrame.head.rotationEulerDeg;
  if (rotation === undefined) {
    return null;
  }

  const sign = getHeadPositiveSign(input.definition, input.calibration);
  return readCenteredNormalizedValue({
    current: rotation[sign.axis],
    sessionNeutral: input.sessionNeutral?.headRotationEulerDeg?.[sign.axis],
    profileNeutral: input.calibration.headRotationEulerDeg.neutral[sign.axis],
    profileMin: input.calibration.headRotationEulerDeg.min[sign.axis],
    profileMax: input.calibration.headRotationEulerDeg.max[sign.axis],
    positiveDirection: sign.direction
  });
}

function computeGazeNormalized(input: {
  readonly definition: SemanticSlotDefinition;
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly calibration: InputProfileCalibration;
}): number | null {
  const sign = getGazePositiveSign(input.definition, input.calibration);
  const current = averageAxis([
    input.trackingFrame.eyes?.leftEulerDeg,
    input.trackingFrame.eyes?.rightEulerDeg
  ], sign.axis);

  if (current === null) {
    return null;
  }

  const sessionNeutral = averageAxis([
    input.sessionNeutral?.leftEyeEulerDeg,
    input.sessionNeutral?.rightEyeEulerDeg
  ], sign.axis);

  return readCenteredNormalizedValue({
    current,
    sessionNeutral,
    profileNeutral: input.calibration.eyes.neutral[sign.axis],
    profileMin: input.calibration.eyes.min[sign.axis],
    profileMax: input.calibration.eyes.max[sign.axis],
    positiveDirection: sign.direction
  });
}

function computeVowelActivation(input: {
  readonly definition: SemanticSlotDefinition;
  readonly readVowelEstimate?: () => VowelEstimate;
}): number | null {
  const vowelLabel = input.definition.vowelLabel;
  if (vowelLabel === undefined || input.readVowelEstimate === undefined) {
    return null;
  }

  // Strength is already folded into the blend. The resolver only maps its range.
  return input.readVowelEstimate().vowels[vowelLabel];
}

function computeBodyZNormalized(input: {
  readonly definition: SemanticSlotDefinition;
  readonly slot: RuntimePlayerMappingSlot;
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly calibration: InputProfileCalibration;
}): number | null {
  const rotationComponent = readBodyZRotationComponent(input);
  const positionComponent = readBodyZPositionComponent(input);

  if (rotationComponent === null && positionComponent === null) {
    return null;
  }

  return clamp(
    (rotationComponent ?? 0) + (positionComponent ?? 0),
    -1,
    1
  );
}

function readCenteredNormalizedValue(input: {
  readonly current: number;
  readonly sessionNeutral: number | null | undefined;
  readonly profileNeutral: number;
  readonly profileMin: number;
  readonly profileMax: number;
  readonly positiveDirection: -1 | 1;
}): number | null {
  if (
    !Number.isFinite(input.current) ||
    !Number.isFinite(input.profileNeutral) ||
    !Number.isFinite(input.profileMin) ||
    !Number.isFinite(input.profileMax) ||
    (
      input.sessionNeutral !== null &&
      input.sessionNeutral !== undefined &&
      !Number.isFinite(input.sessionNeutral)
    )
  ) {
    return null;
  }

  const neutral = input.sessionNeutral ?? input.profileNeutral;
  const signedCurrent = (input.current - neutral) * input.positiveDirection;
  const signedProfileMin =
    (input.profileMin - input.profileNeutral) * input.positiveDirection;
  const signedProfileMax =
    (input.profileMax - input.profileNeutral) * input.positiveDirection;
  const positiveRange = Math.max(
    0.0001,
    ...[signedProfileMin, signedProfileMax].filter(Number.isFinite)
  );
  const negativeRange = Math.max(
    0.0001,
    ...[-signedProfileMin, -signedProfileMax].filter(Number.isFinite)
  );
  const normalized = signedCurrent >= 0
    ? signedCurrent / positiveRange
    : signedCurrent / negativeRange;

  return clamp(normalized, -1, 1);
}

/**
 * Use neutral bias for disabled or missing slots. Strength is applied once
 * when the estimator normalizes the filtered channels for this model.
 */
function collectVowelStrengths(
  slots: readonly RuntimePlayerMappingSlot[]
): Record<VowelLabel, number> {
  const strengths: Record<VowelLabel, number> = {
    a: 1,
    i: 1,
    u: 1,
    e: 1,
    o: 1
  };

  for (const slot of slots) {
    if (!slot.enabled || slot.target === null) {
      continue;
    }

    const definition = findSemanticSlotDefinition(slot.slotId);
    if (
      definition.sourceKind === "mouth-vowel" &&
      definition.vowelLabel !== undefined
    ) {
      strengths[definition.vowelLabel] = slot.strength;
    }
  }

  return strengths;
}

function readBodyZRotationComponent(input: {
  readonly definition: SemanticSlotDefinition;
  readonly slot: RuntimePlayerMappingSlot;
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly calibration: InputProfileCalibration;
}): number | null {
  const rotation = input.trackingFrame.head.rotationEulerDeg;
  if (rotation === undefined) {
    return null;
  }

  const sign = getHeadPositiveSign(input.definition, input.calibration);
  const normalized = readCenteredNormalizedValue({
    current: rotation[sign.axis],
    sessionNeutral: input.sessionNeutral?.headRotationEulerDeg?.[sign.axis],
    profileNeutral: input.calibration.headRotationEulerDeg.neutral[sign.axis],
    profileMin: input.calibration.headRotationEulerDeg.min[sign.axis],
    profileMax: input.calibration.headRotationEulerDeg.max[sign.axis],
    positiveDirection: sign.direction
  });

  if (normalized === null) {
    return null;
  }

  return normalized *
    (input.slot.bodyRotationInvert === true ? -1 : 1) *
    (input.slot.bodyRotationStrength ?? 0);
}

function readBodyZPositionComponent(input: {
  readonly slot: RuntimePlayerMappingSlot;
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly calibration: InputProfileCalibration;
}): number | null {
  const position = input.trackingFrame.head.positionRaw;
  const positionCalibration = input.calibration.headPositionRaw;
  const sign = positionCalibration?.learnedSigns.bodyRight;

  if (
    position === undefined ||
    positionCalibration === undefined ||
    sign === undefined
  ) {
    return null;
  }

  const normalized = readCenteredNormalizedValue({
    current: position[sign.axis],
    sessionNeutral: input.sessionNeutral?.headPositionRaw?.[sign.axis],
    profileNeutral: positionCalibration.neutral[sign.axis],
    profileMin: positionCalibration.min[sign.axis],
    profileMax: positionCalibration.max[sign.axis],
    positiveDirection: sign.direction
  });

  if (normalized === null) {
    return null;
  }

  return normalized *
    (input.slot.bodyPositionInvert === true ? -1 : 1) *
    (input.slot.bodyPositionStrength ?? 0);
}

function getHeadPositiveSign(
  definition: SemanticSlotDefinition,
  calibration: InputProfileCalibration
): InputProfileLearnedSign {
  if (
    definition.slotId === "head-horizontal" ||
    definition.slotId === "body-x"
  ) {
    return calibration.headRotationEulerDeg.learnedSigns.faceRight ??
      definition.fallbackPositiveSign!;
  }
  if (definition.slotId === "head-vertical") {
    return calibration.headRotationEulerDeg.learnedSigns.lookUp ??
      definition.fallbackPositiveSign!;
  }

  return calibration.headRotationEulerDeg.learnedSigns.tiltRight ??
    definition.fallbackPositiveSign!;
}

function getGazePositiveSign(
  definition: SemanticSlotDefinition,
  calibration: InputProfileCalibration
): InputProfileLearnedSign {
  if (definition.slotId === "gaze-horizontal") {
    return calibration.eyes.learnedSigns.eyesRight ??
      definition.fallbackPositiveSign!;
  }

  return calibration.eyes.learnedSigns.eyesUp ??
    definition.fallbackPositiveSign!;
}

function readRangeActivation(
  value: number | undefined,
  min: number,
  max: number
): number | null {
  if (value === undefined || !Number.isFinite(value)) {
    return null;
  }

  const range = max - min;
  if (!Number.isFinite(range) || Math.abs(range) < 0.0001) {
    return null;
  }

  return clamp((value - min) / range, 0, 1);
}

function readMouthSmile(frame: TrackingObservation): number | undefined {
  const left = frame.blendshapes.mouthSmile_L;
  const right = frame.blendshapes.mouthSmile_R;

  if (left !== undefined && right !== undefined) {
    return (left + right) / 2;
  }

  return left ?? right;
}

function averageAxis(
  values: readonly (TrackingVector3 | undefined)[],
  axis: keyof TrackingVector3
): number | null {
  const axisValues = values
    .map((value) => value?.[axis])
    .filter((value): value is number =>
      value !== undefined && Number.isFinite(value)
    );

  if (axisValues.length === 0) {
    return null;
  }

  return axisValues.reduce((sum, value) => sum + value, 0) / axisValues.length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
