import { expect, it } from "vitest";
import { createTemporaryDefaultInputProfile } from "./input-profiles/input-profile-defaults";
import { captureTrackingObservation } from "./tracking-drive";

it("preserves observed head pose, calibration and temporary neutral without a device session", () => {
  const trackingFrame = {
    timestampMs: 52, blendshapes: {},
    head: {
      positionRaw: { x: 1, y: 2, z: 3 },
      rotationEulerDeg: { x: -4, y: -5, z: -6 }
    }
  } as const;
  const inputProfile = createTemporaryDefaultInputProfile();
  let sessionNeutral = {
    capturedAtIso: new Date(40).toISOString(), frameTimestampMs: 40,
    headPositionRaw: { x: 2, y: 3, z: 4 },
    headRotationEulerDeg: { x: 1, y: 3, z: 0 }
  };
  const observation = captureTrackingObservation({
    getLatestTrackingFrame: () => trackingFrame,
    getSessionNeutral: () => sessionNeutral
  });
  expect(observation?.isCurrent()).toBe(true);
  const drive = observation?.withProfile(inputProfile);
  expect(drive).toEqual({ trackingFrame, sessionNeutral, inputProfile });
  sessionNeutral = { ...sessionNeutral, frameTimestampMs: 52 };
  expect(observation?.isCurrent()).toBe(false);
  expect(drive?.sessionNeutral?.frameTimestampMs).toBe(40);
});
