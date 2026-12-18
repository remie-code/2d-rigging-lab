import { describe, expect, it } from "vitest";

import forward from "../../../../../../../test_data/iFaceMocap/01_forward.json";
import near from "../../../../../../../test_data/iFaceMocap/06_near_camera.json";
import far from "../../../../../../../test_data/iFaceMocap/07_far_camera.json";
import type { TrackingFrame } from "../../../../preload/input-tracking-frame-contract";
import { createTemporaryDefaultInputProfile } from "../../../controllers/tracking/input-profiles/input-profile-defaults";
import type { InputProfile } from "../../../controllers/tracking/input-profiles/input-profile-document";
import {
  createModelMappingProfileTestParameter,
  createModelMappingProfileTestPayload
} from "./profiles/model-mapping-profile-test-fixtures.test-support";
import { RuntimePlayerStageMotionRuntime } from "../../../stage-motion/stage-motion-runtime";
import { createResetRuntimePlayerStageViewTransform } from "../../../window-state/window-state-document";
import { runtimePlayerDefaultStageMotionSettings } from "../../../window-state/window-state-stage-motion-settings";
import { RuntimePlayerBodyFollowState } from "./body-follow-state";
import { createAutoMappingSlots } from "./runtime-export-auto-mapping";
import { createRuntimeParameterFrame } from "./runtime-parameter-frame";

const payload = createModelMappingProfileTestPayload({
  parameters: [createModelMappingProfileTestParameter(
    "param_body_angle_y", "Body Angle Y", "body.angle.y", { min: -10, max: 10 }
  )]
});
const slots = createAutoMappingSlots(payload);
const frontPosition = forward.diagnostics.trackingFrame.head.positionRaw;
const nearPosition = near.diagnostics.trackingFrame.head.positionRaw;
const farPosition = far.diagnostics.trackingFrame.head.positionRaw;
const defaults = createTemporaryDefaultInputProfile();
const profile: InputProfile = {
  ...defaults,
  calibration: {
    ...defaults.calibration,
    headPositionRaw: {
      neutral: frontPosition,
      min: farPosition,
      max: nearPosition,
      learnedSigns: { bodyNear: { axis: "z", direction: 1 }, bodyFar: { axis: "z", direction: -1 } }
    }
  }
};
const frame: TrackingFrame = {
  ...forward.diagnostics.trackingFrame,
  source: "ifacialmocap",
  transport: "udp"
};
const mapping = {
  runtimeExportPayload: payload,
  slots,
  inputProfile: profile,
  sequence: 1,
  sessionNeutral: null
};

describe("Body Y forward lean from calibrated head depth", () => {
  it("does not advance a partial forward lean when only the mirror changes", () => {
    const bodyFollowState = new RuntimePlayerBodyFollowState();
    createRuntimeParameterFrame({ ...mapping, trackingFrame: frame, bodyFollowState });
    const input = { ...mapping, trackingFrame: { ...frame, head: { positionRaw: nearPosition } }, bodyFollowState };
    const prior = createRuntimeParameterFrame(input).parameterValues;
    expect(prior.param_body_angle_y).toBe(-2.5);
    bodyFollowState.resetLateral();
    expect(createRuntimeParameterFrame({ ...input, motionMirror: false, reuseUnchangedValues: prior }).parameterValues).toEqual(prior);
    expect(createRuntimeParameterFrame({ ...input, motionMirror: false }).parameterValues.param_body_angle_y).toBe(-4.375);
  });

  it("moves through the recorded range in both directions and rests on the far side", () => {
    const middleZ = (frontPosition.z + nearPosition.z) / 2;
    const positions = [frontPosition.z, middleZ, nearPosition.z, middleZ, frontPosition.z, farPosition.z];
    const values = positions.map((z) => createRuntimeParameterFrame({
      ...mapping,
      trackingFrame: { ...frame, head: { positionRaw: { ...frontPosition, z } } }
    }).parameterValues.param_body_angle_y);
    for (const [index, expected] of [0, -5, -10, -5, 0, 0].entries()) {
      expect(values[index]).toBeCloseTo(expected);
    }
  });

  it("uses Body Follow lag for approaching and returning", () => {
    const bodyFollowState = new RuntimePlayerBodyFollowState();
    const values = [frontPosition, nearPosition, nearPosition, frontPosition].map(
      (positionRaw) => createRuntimeParameterFrame({
        ...mapping, trackingFrame: { ...frame, head: { positionRaw } }, bodyFollowState
      }).parameterValues.param_body_angle_y
    );
    expect(values).toEqual([0, -2.5, -4.375, -3.28125]);
  });

  it("omits Body Y when a position, calibration, or eligible target is missing", () => {
    const noTarget = createModelMappingProfileTestPayload();
    for (const input of [
      { ...mapping, trackingFrame: { ...frame, head: {} } },
      { ...mapping, trackingFrame: frame, inputProfile: defaults },
      { ...mapping, trackingFrame: frame, runtimeExportPayload: noTarget, slots: createAutoMappingSlots(noTarget) }
    ]) {
      expect(createRuntimeParameterFrame(input).parameterValues).not.toHaveProperty("param_body_angle_y");
    }
  });

  it.each([false, true])("drives the model with Stage Motion enabled=%s", (enabled) => {
    const trackingFrame = { ...frame, head: { positionRaw: nearPosition } };
    const stage = new RuntimePlayerStageMotionRuntime().update({
      inputProfile: profile,
      trackingFrame,
      sessionNeutral: null,
      baseTransform: createResetRuntimePlayerStageViewTransform(),
      settings: { ...runtimePlayerDefaultStageMotionSettings, enabled }
    });
    expect(stage.browserSourceTransform.zoomScale).toBeCloseTo(enabled ? 1.06 : 1);
    expect(createRuntimeParameterFrame({ ...mapping, trackingFrame }).parameterValues).toEqual({
      param_body_angle_y: -10
    });
  });
});
