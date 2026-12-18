import { describe, expect, it } from "vitest";

import type { TrackingFrame } from "../../preload/input-tracking-frame-contract";
import type {
  RuntimePlayerStageViewTransform
} from "../../preload/runtime-player-bridge-contract";
import type { InputProfile } from "../controllers/tracking/input-profiles/input-profile-document";
import type {
  RuntimePlayerStageMotionSettings
} from "../../preload/runtime-player-bridge-contract";
import { runtimePlayerDefaultStageMotionSettings } from "../window-state/window-state-stage-motion-settings";
import { parseRuntimePlayerStageViewTransform } from "../window-state/window-state-document";
import { RuntimePlayerStageMotionRuntime } from "./stage-motion-runtime";
import {
  deriveStagePresenceStageMotionSettings,
  STAGE_PRESENCE_MAX_HORIZONTAL_STRENGTH_PX
} from "../presence/stage-presence-drive";

describe("RuntimePlayerStageMotionRuntime", () => {
  it.each([false, true])("switches just lateral history in place with horizontal invert=%s", invert => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const settings = {
      ...runtimePlayerDefaultStageMotionSettings, enabled: true,
      horizontal: { ...runtimePlayerDefaultStageMotionSettings.horizontal, invert }
    };
    const baseTransform = createTransform({ zoomScale: 2, pan: { x: 10, y: -5 } });
    const update = (mirror: boolean, x: number, z: number) => runtime.update({
      baseTransform, settings, mirror, inputProfile: createInputProfile(), sessionNeutral: null,
      trackingFrame: createTrackingFrame({ x, z })
    }).browserSourceTransform;
    const initial = update(true, 0.5, 0.5);
    // Same timestamp, different depth. The existing depth filter must not jump.
    const switched = update(false, 0.5, 1);
    expect(switched.zoomScale).toBe(initial.zoomScale);
    expect(switched.pan.y).toBe(initial.pan.y);
    expect(switched.pan.x - initial.pan.x).toBeCloseTo(invert ? 80 : -80);
    expect(update(true, -1, -1)).toEqual(initial);
    expect(baseTransform.pan).toEqual({ x: 10, y: -5 });
  });

  it.each([false, true])("composes speech Stage Y and scale with Presence enabled=%s", (enabled) => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const settings = deriveStagePresenceStageMotionSettings({ enabled, strength: 1 });
    function frame(y: number, zoomScale: number, stageYOffsetPx: number, speechStageScale = 1) {
      return runtime.update({
        baseTransform: createTransform({ zoomScale, pan: { x: 15, y } }),
        settings: runtimePlayerDefaultStageMotionSettings,
        trackingFrame: null,
        inputProfile: null,
        sessionNeutral: null,
        drive: { settings, horizontalInput: 1, depthInput: 1, timestampMs: 1000, stageYOffsetPx, speechStageScale }
      });
    }

    const offset = frame(40, 2, -65);
    expect(offset.browserSourceTransform).toEqual(createTransform({
      zoomScale: 2 * (enabled ? 1.15 : 1),
      pan: { x: expect.closeTo(enabled ? 377 : 15, 9), y: expect.closeTo(enabled ? 263 : -25, 9) }
    }));
    expect(offset.nativeDisplayTransform).toEqual(offset.browserSourceTransform);
    expect(frame(-20, 0.75, -65).browserSourceTransform.pan.y).toBeCloseTo(enabled ? 23 : -85, 9);
    const depthOnly = frame(-20, 0.75, 0, 0.948);
    expect(depthOnly.browserSourceTransform.zoomScale).toBeCloseTo(0.75 * (enabled ? 1.15 : 1) * 0.948);
    expect(depthOnly.nativeDisplayTransform).toEqual(depthOnly.browserSourceTransform);
    const restored = frame(-20, 0.75, 0);
    expect(restored.browserSourceTransform.pan.y).toBeCloseTo(enabled ? 88 : -20, 9);
    expect(restored.nativeDisplayTransform).toEqual(enabled ? restored.browserSourceTransform : null);
  });

  it("keeps the old Spout2 point across moving speech and smoothed posture samples without changing the saved view", () => {
    const baseTransform = parseRuntimePlayerStageViewTransform({
      coordinateSpace: "stage-viewport-px-v1", zoomScale: 1.25, pan: { x: 185, y: -320 }
    })!;
    const runtime = new RuntimePlayerStageMotionRuntime();
    const settings = deriveStagePresenceStageMotionSettings({ enabled: true, strength: 1 });
    // Arbitrary model point after the original 1080 x 1920 fit, relative to top left.
    const oldPoint = { x: 660, y: 480 };
    let lateral = 0;
    let depth = 0;
    for (const [i, signed] of [1, -1, 0, 0.5].entries()) {
      const speechStageScale = 1 - i * 0.026;
      const stageYOffsetPx = i * -13;
      const { browserSourceTransform: view, nativeDisplayTransform } = runtime.update({
        baseTransform, settings: runtimePlayerDefaultStageMotionSettings,
        trackingFrame: null, inputProfile: null, sessionNeutral: null,
        drive: {
          settings, horizontalInput: signed, depthInput: signed, timestampMs: i * 32,
          speechStageScale, stageYOffsetPx
        }
      });
      const amount = i === 0 ? 1 : 1 - Math.exp(-settings.reaction * 0.032);
      lateral += (signed * settings.horizontal.strengthPx - lateral) * amount;
      depth += (signed * settings.scale.strength - depth) * amount;
      const oldZoom = 1.25 * (1 + depth) * speechStageScale;
      expect(view.zoomScale).toBeCloseTo(oldZoom, 10);
      expect(540 + view.pan.x + (oldPoint.x - 540) * view.zoomScale)
        .toBeCloseTo(oldPoint.x * oldZoom + 185 + lateral, 9);
      expect(960 + view.pan.y + (oldPoint.y - 960) * view.zoomScale)
        .toBeCloseTo(oldPoint.y * oldZoom - 320 + stageYOffsetPx, 9);
      expect(nativeDisplayTransform).toEqual(view);
      expect(baseTransform).toEqual(createTransform({ zoomScale: 1.25, pan: { x: 320, y: -80 } }));
    }
  });

  it("composes base Stage transform with calibrated horizontal and near depth input", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const result = runtime.update({
      baseTransform: createTransform({
        zoomScale: 2,
        pan: { x: 10, y: -5 }
      }),
      settings: {
        ...runtimePlayerDefaultStageMotionSettings,
        enabled: true
      },
      trackingFrame: createTrackingFrame({
        x: 0.5,
        z: 0.5
      }),
      inputProfile: createInputProfile(),
      sessionNeutral: null
    });

    expect(result.browserSourceTransform).toEqual({
      zoomScale: 2.06,
      pan: {
        x: expect.closeTo(82.4, 9),
        y: expect.closeTo(52.6, 9)
      },
      coordinateSpace: "stage-frame-center-v2"
    });
    expect(result.nativeDisplayTransform).toEqual(
      result.browserSourceTransform
    );
  });

  it("returns base transform and clears native override when input is unavailable", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const baseTransform = createTransform({
      zoomScale: 1,
      pan: { x: 4, y: 8 }
    });

    const result = runtime.update({
      baseTransform,
      settings: {
        ...runtimePlayerDefaultStageMotionSettings,
        enabled: true
      },
      trackingFrame: null,
      inputProfile: createInputProfile(),
      sessionNeutral: null
    });

    expect(result.browserSourceTransform).toEqual(baseTransform);
    expect(result.nativeDisplayTransform).toBeNull();
  });

  // --- C3 Domain D: Stage Presence posture drive ------------------------------

  it("drives the Stage transform from a posture drive WITHOUT a tracking frame", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const settings = deriveStagePresenceStageMotionSettings({
      enabled: true,
      strength: 1
    });
    const result = runtime.update({
      baseTransform: createTransform({ zoomScale: 1, pan: { x: 10, y: -5 } }),
      settings: runtimePlayerDefaultStageMotionSettings,
      // No tracking frame / calibration at all — the candidate-c path bypasses them.
      trackingFrame: null,
      inputProfile: null,
      sessionNeutral: null,
      drive: {
        settings,
        horizontalInput: 1,
        depthInput: 1,
        timestampMs: 1000
      }
    });

    // First frame: smoothing returns the target directly. horizontal 1 × strengthPx
    // (200 at full strength) added to base pan.x 10 ⇒ 210; depth 1 × scale.strength
    // (0.15) ⇒ zoomScale ×1.15. Derived from settings so it tracks the §12 gain map.
    expect(result.browserSourceTransform).toEqual({
      zoomScale: 1 + settings.scale.strength,
      pan: {
        x: expect.closeTo(10 + settings.horizontal.strengthPx + 540 * settings.scale.strength, 9),
        y: expect.closeTo(-5 + 960 * settings.scale.strength, 9)
      },
      coordinateSpace: "stage-frame-center-v2"
    });
    expect(result.nativeDisplayTransform).toEqual(result.browserSourceTransform);
    // Only the sanitized composed transform crosses — no raw signal / seed leaks.
    expect(Object.keys(result.browserSourceTransform).sort()).toEqual([
      "coordinateSpace",
      "pan",
      "zoomScale"
    ]);
  });

  it("returns the base transform when the Stage Presence drive is disabled", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const baseTransform = createTransform({ zoomScale: 2, pan: { x: 4, y: 8 } });
    const settings = deriveStagePresenceStageMotionSettings({
      enabled: false,
      strength: 1
    });
    const result = runtime.update({
      baseTransform,
      settings: runtimePlayerDefaultStageMotionSettings,
      trackingFrame: null,
      inputProfile: null,
      sessionNeutral: null,
      drive: {
        settings,
        horizontalInput: 1,
        depthInput: 1,
        timestampMs: 1000
      }
    });

    // Off ⇒ the pure calculator returns the base transform; the native override is
    // cleared so it matches the tracking disabled case (「off で base に戻る」).
    expect(result.browserSourceTransform).toEqual(baseTransform);
    expect(result.nativeDisplayTransform).toBeNull();
  });

  it("uses the drive settings, never the window-state settings, when driven", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    // A window-state settings object that WOULD move the stage hard if it were used.
    const loudWindowSettings: RuntimePlayerStageMotionSettings = {
      ...runtimePlayerDefaultStageMotionSettings,
      enabled: true,
      horizontal: { strengthPx: 1000, limitPx: 1000, invert: false }
    };
    const driveSettings = deriveStagePresenceStageMotionSettings({
      enabled: true,
      strength: 0.5
    });
    const result = runtime.update({
      baseTransform: createTransform({ zoomScale: 1, pan: { x: 0, y: 0 } }),
      settings: loudWindowSettings,
      trackingFrame: null,
      inputProfile: null,
      sessionNeutral: null,
      drive: {
        settings: driveSettings,
        horizontalInput: 1,
        depthInput: 0,
        timestampMs: 1000
      }
    });

    // strength 0.5 ⇒ convex gain 0.25 ⇒ 200 × 0.25 = 50px (drive), NOT 1000
    // (window-state) — the drive settings win. Derived from the drive settings so it
    // tracks the §12 gain map.
    expect(result.browserSourceTransform.pan.x).toBe(
      driveSettings.horizontal.strengthPx
    );
  });

  it("takes the drive path even when a valid tracking frame is present", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const result = runtime.update({
      baseTransform: createTransform({ zoomScale: 1, pan: { x: 0, y: 0 } }),
      settings: {
        ...runtimePlayerDefaultStageMotionSettings,
        enabled: true
      },
      // A fully valid tracking frame + profile that WOULD produce a positive offset.
      trackingFrame: createTrackingFrame({ x: 0.5, z: 0.5 }),
      inputProfile: createInputProfile(),
      sessionNeutral: null,
      drive: {
        settings: deriveStagePresenceStageMotionSettings({
          enabled: true,
          strength: 1
        }),
        horizontalInput: -1,
        depthInput: 0,
        timestampMs: 1000
      }
    });

    // The drive (−1 × 200px at full strength = −200) wins, proving the tracking path
    // is bypassed. (§12 full-strength gain.)
    expect(result.browserSourceTransform.pan.x).toBe(
      -STAGE_PRESENCE_MAX_HORIZONTAL_STRENGTH_PX
    );
  });

  it("smooths across drive frames using the drive timestamps", () => {
    const runtime = new RuntimePlayerStageMotionRuntime();
    const settings = deriveStagePresenceStageMotionSettings({
      enabled: true,
      strength: 1
    });
    const base = createTransform({ zoomScale: 1, pan: { x: 0, y: 0 } });

    // Frame 1: initialized false ⇒ jumps to target (+strengthPx = +200 at full).
    const first = runtime.update({
      baseTransform: base,
      settings: runtimePlayerDefaultStageMotionSettings,
      trackingFrame: null,
      inputProfile: null,
      sessionNeutral: null,
      drive: { settings, horizontalInput: 1, depthInput: 0, timestampMs: 0 }
    });
    expect(first.browserSourceTransform.pan.x).toBe(
      STAGE_PRESENCE_MAX_HORIZONTAL_STRENGTH_PX
    );

    // Frame 2: target drops to 0; with a finite elapsed the offset eases toward 0
    // (strictly between 0 and the previous 200 — frame-rate-independent smoothing).
    const second = runtime.update({
      baseTransform: base,
      settings: runtimePlayerDefaultStageMotionSettings,
      trackingFrame: null,
      inputProfile: null,
      sessionNeutral: null,
      drive: { settings, horizontalInput: 0, depthInput: 0, timestampMs: 16 }
    });
    expect(second.browserSourceTransform.pan.x).toBeGreaterThan(0);
    expect(second.browserSourceTransform.pan.x).toBeLessThan(
      STAGE_PRESENCE_MAX_HORIZONTAL_STRENGTH_PX
    );
  });
});

function createTransform(input: {
  readonly zoomScale: number;
  readonly pan: RuntimePlayerStageViewTransform["pan"];
}): RuntimePlayerStageViewTransform {
  return {
    zoomScale: input.zoomScale,
    pan: input.pan,
    coordinateSpace: "stage-frame-center-v2"
  };
}

function createTrackingFrame(position: {
  readonly x: number;
  readonly z: number;
}): TrackingFrame {
  return {
    source: "ifacialmocap",
    timestampMs: 1000,
    transport: "udp",
    blendshapes: {},
    head: {
      positionRaw: {
        x: position.x,
        y: 0,
        z: position.z
      }
    }
  };
}

function createInputProfile(): InputProfile {
  return {
    profileId: "profile_fixture",
    displayName: "Profile fixture",
    source: "ifacialmocap",
    transport: "udp",
    createdAtIso: "2026-06-23T00:00:00.000Z",
    updatedAtIso: "2026-06-23T00:00:00.000Z",
    calibration: {
      headRotationEulerDeg: {
        neutral: { x: 0, y: 0, z: 0 },
        min: { x: -1, y: -1, z: -1 },
        max: { x: 1, y: 1, z: 1 },
        learnedSigns: {}
      },
      eyes: {
        neutral: { x: 0, y: 0, z: 0 },
        min: { x: -1, y: -1, z: -1 },
        max: { x: 1, y: 1, z: 1 },
        blinkLeftMin: 0,
        blinkLeftMax: 1,
        blinkRightMin: 0,
        blinkRightMax: 1,
        learnedSigns: {}
      },
      mouth: {
        jawOpenMin: 0,
        jawOpenMax: 1,
        smileMin: 0,
        smileMax: 1
      },
      headPositionRaw: {
        neutral: { x: 0, y: 0, z: 0 },
        min: { x: -1, y: -1, z: -1 },
        max: { x: 1, y: 1, z: 1 },
        learnedSigns: {
          bodyLeft: { axis: "x", direction: -1 },
          bodyRight: { axis: "x", direction: 1 },
          bodyNear: { axis: "z", direction: 1 },
          bodyFar: { axis: "z", direction: -1 }
        }
      }
    }
  };
}
