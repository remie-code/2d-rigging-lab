import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import a from "../../../../../../../test_data/iFaceMocap/vowels/vowel_a.json";
import e from "../../../../../../../test_data/iFaceMocap/vowels/vowel_e.json";
import i from "../../../../../../../test_data/iFaceMocap/vowels/vowel_i.json";
import neutral from "../../../../../../../test_data/iFaceMocap/vowels/vowel_neutral.json";
import o from "../../../../../../../test_data/iFaceMocap/vowels/vowel_o.json";
import u from "../../../../../../../test_data/iFaceMocap/vowels/vowel_u.json";
import { createTemporaryDefaultInputProfile } from "../../../controllers/tracking/input-profiles/input-profile-defaults";
import { createModelMappingRuntimeExportIdentity } from "./profiles/model-mapping-export-identity";
import { createModelMappingProfileDocument } from "./profiles/model-mapping-profile-slots";
import { ModelMappingProfileStore } from "./profiles/model-mapping-profile-store";
import {
  createModelMappingProfileTestParameter as parameter,
  createModelMappingProfileTestPayload
} from "./profiles/model-mapping-profile-test-fixtures.test-support";
import { RuntimePlayerLiveMappingState } from "./live-mapping-state";
import { createAutoMappingSlots } from "./runtime-export-auto-mapping";
import { createRuntimeParameterFrame } from "./runtime-parameter-frame";

const weight = { min: 0, max: 1 };
const center = { x: 0, y: 0, z: 0 };
const near = { ...center, z: 1 };
const defaults = createTemporaryDefaultInputProfile();
const inputProfile = {
  ...defaults,
  calibration: {
    ...defaults.calibration,
    mouth: { ...defaults.calibration.mouth, smileMin: 0, smileMax: 0.52 },
    headPositionRaw: {
      neutral: center,
      min: { ...center, z: -1 },
      max: near,
      learnedSigns: {
        bodyNear: { axis: "z", direction: 1 },
        bodyFar: { axis: "z", direction: -1 }
      } as const
    }
  }
};

describe("Closed-eye smile tracking", () => {
  it.each([true, false])("restores an older mapping profile (eye smile supported: %s)", async (supported) => {
    const payload = createModelMappingProfileTestPayload({
      parameters: [
        parameter("param_mouth_smile", "Mouth Smile", "mouth.smile", weight),
        parameter("param_mouth_open", "Mouth Open", "mouth.open", weight),
        parameter("param_eye_left_open", "Eye Left Open", "eye.left.open", { ...weight, default: 1 }),
        parameter("param_body_angle_y", "Body Angle Y", "body.angle.y", { min: -10, max: 10 }),
        ...(supported ? [parameter("param_shared_laughter", "Shared Laughter", "param_shared_laughter", weight)] : [])
      ]
    });
    const identity = createModelMappingRuntimeExportIdentity(payload);
    const userDataPath = await mkdtemp(join(tmpdir(), "runtime-player-eye-smile-"));
    try {
      const store = new ModelMappingProfileStore({ userDataPath });
      const savedSlots = createAutoMappingSlots(payload)
        .filter((slot) => slot.slotId !== "eye-smile" && slot.slotId !== "body-y")
        .map((slot) => slot.slotId === "mouth-smile" ? { ...slot, strength: 0.8 } : slot);
      const savedAt = "2026-06-23T00:00:00.000Z";
      await store.saveProfile({
        identity,
        profile: createModelMappingProfileDocument({
          identity, slots: savedSlots, createdAtIso: savedAt, updatedAtIso: savedAt
        })
      });
      const mapping = new RuntimePlayerLiveMappingState();
      const status = mapping.setRuntimeExportPayload(payload, await store.loadProfile(payload));
      expect(status.profileStatus.kind).toBe("restored");
      expect(status.slots.find((slot) => slot.slotId === "mouth-smile")?.strength).toBe(0.8);
      expect(status.slots.find((slot) => slot.slotId === "eye-smile")).toMatchObject({
        enabled: supported,
        target: supported ? { parameterId: "param_shared_laughter" } : null
      });

      const frame = (blendshapes: Record<string, number>) => createRuntimeParameterFrame({
        runtimeExportPayload: payload,
        slots: mapping.getSlots(),
        inputProfile,
        sessionNeutral: null,
        sequence: 1,
        trackingFrame: {
          source: "ifacialmocap",
          transport: "udp",
          timestampMs: 0,
          head: { positionRaw: near },
          blendshapes
        }
      }).parameterValues;
      const expectSmile = (values: ReturnType<typeof frame>, expected: number) => {
        expect(values.param_mouth_smile).toBeCloseTo(expected * 0.8);
        if (supported) {
          expect(values.param_shared_laughter).toBeCloseTo(expected);
        } else {
          expect(values).not.toHaveProperty("param_shared_laughter");
        }
      };

      for (const expected of [0, 0.5, 1, 0.5, 0]) {
        const values = frame({
          mouthSmile_L: expected * 0.52,
          mouthSmile_R: expected * 0.52,
          jawOpen: 0.4,
          eyeBlink_L: 0.85
        });
        expectSmile(values, expected);
        expect(values.param_eye_left_open).toBeLessThan(0.5);
        expect(values.param_mouth_open).toBeGreaterThan(0);
        expect(values.param_body_angle_y).toBe(-10);
      }
      for (const [recording, expected] of [
        [neutral, 0.07], [a, 0.008], [i, 0.24], [u, 0.004], [e, 0.10], [o, 0]
      ] as const) {
        expectSmile(frame(Object.fromEntries(
          Object.entries(recording.blendshapes).map(([name, { mean }]) => [name, mean])
        )), expected);
      }
    } finally {
      await rm(userDataPath, { recursive: true, force: true });
    }
  });
});
