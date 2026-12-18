import assert from "node:assert/strict";
import { loadRuntimeExportDirectory } from "../../../../apps/runtime-player/src/main/runtime-export-loader/runtime-export-directory-loader.ts";
import { ModelMappingProfileStore } from "../../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-profile-store.ts";
import { RuntimePlayerLiveMappingState } from "../../../../apps/runtime-player/src/main/models/two-d/mapping/live-mapping-state.ts";
import { createRuntimeParameterFrame } from "../../../../apps/runtime-player/src/main/models/two-d/mapping/runtime-parameter-frame.ts";
import { RuntimePlayerBodyFollowState } from "../../../../apps/runtime-player/src/main/models/two-d/mapping/body-follow-state.ts";
import { RuntimePlayerInputSessionState } from "../../../../apps/runtime-player/src/main/controllers/tracking/input-session-state.ts";
import { RuntimePlayerStageMotionRuntime } from "../../../../apps/runtime-player/src/main/stage-motion/stage-motion-runtime.ts";

export async function prepare({ path, slotPath, inputProfile, settings, baseTransform, recordings }) {
  const { payload } = await loadRuntimeExportDirectory(path);
  assert.equal(payload.summary.packageRevision, 2242);
  const store = new ModelMappingProfileStore({ userDataPath: slotPath });
  const loaded = await store.loadProfile(payload);
  assert.equal(loaded.state, "loaded");
  const mapping = new RuntimePlayerLiveMappingState();
  mapping.setRuntimeExportPayload(payload, loaded);
  const slots = mapping.getSlots();
  const names = ["head-horizontal", "head-tilt", "gaze-horizontal", "body-x", "body-z"];
  const lateral = names.map(name => {
    const slot = slots.find(s => s.slotId === name);
    assert(slot.enabled && !slot.invert && slot.target);
    return slot.target.parameterId;
  });
  const cases = [];
  const state = new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] });
  const observe = sample => {
    state.recordReceivedFrame({ receivedAtMs: sample.ms, rawFrame: Buffer.from(sample.raw, "base64").toString("utf8"),
      remote: { address: "127.0.0.1", port: 0 } });
    return state.getLatestTrackingFrame();
  };
  const front = recordings[1][449];
  const neutral = observe(front);
  assert.equal(state.captureLookForward(front.ms).result, "captured");
  const sessionNeutral = state.getSessionNeutral();
  let sequence = 0;
  function pair(label, observations) {
    const poses = [true, false].map(mirror => {
      const bodyFollowState = new RuntimePlayerBodyFollowState();
      const stage = new RuntimePlayerStageMotionRuntime();
      let view, pose;
      for (const trackingFrame of observations) {
        const drive = { trackingFrame, inputProfile, sessionNeutral };
        const args = { ...drive, runtimeExportPayload: payload, slots, bodyFollowState,
          sequence: ++sequence, producedAtMs: trackingFrame.timestampMs, vowelLipsyncEnabled: mapping.isVowelLipsyncEnabled() };
        pose = createRuntimeParameterFrame({ ...args, motionMirror: mirror });
        view = stage.update({ ...drive, baseTransform, settings, mirror }).browserSourceTransform;
      }
      return { label: label + (mirror ? "-on" : "-off"), pose, view };
    });
    const [on, off] = poses;
    assert.equal(on.view.zoomScale, off.view.zoomScale);
    assert.equal(on.view.pan.y, off.view.pan.y);
    for (const [id, value] of Object.entries(on.pose.parameterValues)) {
      const other = off.pose.parameterValues[id];
      assert(Math.abs(other - (lateral.includes(id) ? -value : value)) < 1e-6, label);
    }
    cases.push(...poses);
  }
  pair("front", [neutral]);
  for (const sign of [1, -1]) {
    for (const axis of ["yaw", "roll", "gaze", "position"]) {
      const probe = structuredClone(neutral);
      if (axis === "yaw") probe.head.rotationEulerDeg.y += sign * 24;
      if (axis === "roll") probe.head.rotationEulerDeg.z += sign * 21;
      if (axis === "gaze") {
        probe.eyes.leftEulerDeg.y += sign * 21;
        probe.eyes.rightEulerDeg.y += sign * 19;
      }
      if (axis === "position") probe.head.positionRaw.x += sign * 0.11;
      pair(axis + (sign > 0 ? "-plus" : "-minus"), [probe]);
    }
  }
  for (const [segment, indices] of [[2, [204, 339]], [7, [272, 998]]]) {
    const frames = recordings[segment].slice(0, indices.at(-1) + 1).map(observe);
    for (const i of indices) pair(segment + "-" + i, frames.slice(0, i + 1));
  }
  return { payload, cases };
}
