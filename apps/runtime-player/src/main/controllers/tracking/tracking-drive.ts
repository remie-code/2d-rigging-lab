import type { RuntimePlayerInputSessionNeutralSnapshot } from "../../../preload/input-profile-bridge-contract";
import type { TrackingFrame } from "../../../preload/input-tracking-frame-contract";
import type { InputProfile } from "./input-profiles/input-profile-document";

export type TrackingObservation = Pick<TrackingFrame, "timestampMs" | "blendshapes" | "head" | "eyes">;

/** The device adapter supplies normalized observations. Keep raw head position,
 * rotation and both calibration sources available to each body interpretation. */
export type TrackingDrive = {
  readonly trackingFrame: TrackingObservation;
  readonly sessionNeutral: RuntimePlayerInputSessionNeutralSnapshot | null;
  readonly inputProfile: InputProfile;
};

export type TrackingObservationSource = {
  readonly getLatestTrackingFrame: () => TrackingObservation | null;
  readonly getSessionNeutral: () => RuntimePlayerInputSessionNeutralSnapshot | null;
};

/** Capture the frame and temporary neutral together, before reading the profile.
 * A device reset or a new neutral invalidates this observation during the read. */
export function captureTrackingObservation(source: TrackingObservationSource) {
  const trackingFrame = source.getLatestTrackingFrame();
  if (!trackingFrame) return null;
  const sessionNeutral = source.getSessionNeutral();
  return {
    isCurrent: () => source.getLatestTrackingFrame() === trackingFrame &&
      source.getSessionNeutral() === sessionNeutral,
    withProfile: (inputProfile: InputProfile): TrackingDrive =>
      ({ trackingFrame, sessionNeutral, inputProfile })
  };
}
