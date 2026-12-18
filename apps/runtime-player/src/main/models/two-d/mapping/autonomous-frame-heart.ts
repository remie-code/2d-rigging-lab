import type { RuntimePlayerLiveParameterFrame } from "../../../../preload/live-parameter-bridge-contract";
import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../../../preload/runtime-export-bridge-contract";
import type { RuntimePlayerLiveParameterBridgeRegistration } from "../../../live-parameter-bridge-handlers";
import { hashStringToSeed } from "../../../physiology";
import {
  createAutonomousController,
  type AutonomousController,
  type AutonomousControllerOptions
} from "../../../controllers/autonomous/autonomous-controller";
import { resolveSemanticSlotParameterValues } from "./headless-slot-resolver";

export type AutonomousFrameHeartStartInput = {
  /** Loaded payload — its identity stamps every frame's `runtimeExport`. */
  readonly payload: RuntimeExportLoadedPayload;
  /** Auto-mapping slots (身体の知識B). Fed to the head-less resolver each tick. */
  readonly slots: readonly RuntimePlayerMappingSlot[];
  /** Session seed (user-non-exposed, decided by the composer). */
  readonly seed: number;
};

export type AutonomousFrameHeart = Omit<AutonomousController, "start"> & {
  readonly start: (input: AutonomousFrameHeartStartInput) => void;
};

export type CreateAutonomousFrameHeartInput = AutonomousControllerOptions & {
  readonly liveParameters: Pick<
    RuntimePlayerLiveParameterBridgeRegistration,
    "publishFrame"
  >;
  readonly resolveSpeechMotionModelParameters?: (
    nowMs: number,
    parameters: Record<string, number>
  ) => Record<string, number>;
};

/** Bind a model only for this run. The controller owns the timer, semantic
 * history and Stage signal. Direct speech targets apply after slot resolution. */
export function createAutonomousFrameHeart(
  deps: CreateAutonomousFrameHeartInput
): AutonomousFrameHeart {
  const { liveParameters, resolveSpeechMotionModelParameters, ...options } = deps;
  const controller = createAutonomousController(options);
  return {
    ...controller,
    start: ({ payload, slots, seed }) => controller.start({
      seed,
      publishDrive: ({ activations, timestampMs, sequence }) => {
        const parameterValues = resolveSemanticSlotParameterValues({ slots, activations });
        const frame: RuntimePlayerLiveParameterFrame = {
          schemaVersion: "runtime-player-live-parameter-frame-v1",
          runtimeExport: {
            packageId: payload.summary.packageId,
            packageRevision: payload.summary.packageRevision,
            loadedAtIso: payload.loadedAtIso
          },
          sequence,
          producedAtIso: new Date(timestampMs).toISOString(),
          sourceFrameTimestampMs: timestampMs,
          parameterValues: resolveSpeechMotionModelParameters?.(timestampMs, parameterValues) ?? parameterValues
        };
        liveParameters.publishFrame(frame);
      }
    })
  };
}

/**
 * Derive the session seed for a loaded body. User-non-exposed (C2 §5), decided
 * here from the payload identity: same package + same load → same blink; each
 * fresh load (loadedAtIso advances) → its own individual rhythm. Deterministic
 * given the payload (so it is not a source of test non-determinism) and never
 * leaves the process — it is not written into any frame.
 */
export function deriveAutonomousSessionSeed(
  payload: RuntimeExportLoadedPayload
): number {
  return hashStringToSeed(
    `${payload.summary.packageId}:${payload.summary.packageRevision}:${payload.loadedAtIso}`
  );
}
