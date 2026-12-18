import { describe, expect, it, vi } from "vitest";
import { runtimePlayerMappingSlotIds } from "../../preload/model-mapping-bridge-contract";

import { registerInputBridgeHandlers } from "../controllers/tracking/input-bridge-handlers";
import { registerInputProfileBridgeHandlers } from "../controllers/tracking/input-profile-bridge-handlers";
import { createTemporaryDefaultInputProfile } from "../controllers/tracking/input-profiles/input-profile-defaults";
import type { InputProfile } from "../controllers/tracking/input-profiles/input-profile-document";
import { RuntimePlayerInputSessionState } from "../controllers/tracking/input-session-state";
import { RuntimePlayerBodyFollowState } from "../models/two-d/mapping/body-follow-state";
import { RuntimePlayerLiveMappingState } from "../models/two-d/mapping/live-mapping-state";
import { registerLiveParameterBridgeHandlers } from "../live-parameter-bridge-handlers";
import { registerModelMappingBridgeHandlers } from "../models/two-d/mapping/model-mapping-bridge-handlers";
import {
  createModelMappingProfileTestParameter,
  createModelMappingProfileTestPayload
} from "../models/two-d/mapping/profiles/model-mapping-profile-test-fixtures.test-support";
import { DEFAULT_PHYSIOLOGY_CONFIG, type PhysiologyConfig } from "../physiology";
import { deriveStagePresenceStageMotionSettings } from "../presence/stage-presence-drive";
import {
  composeRuntimePlayerInputSubsystem,
  runtimePlayerInputSubsystemComposers,
  type RuntimePlayerInputSubsystemDependencies
} from "./input-subsystem";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

/**
 * These tests pin the single composition-root role selection: the Tracking Host
 * assembles the three input registrars; the Autonomous Host assembles none (no
 * UDP receiver / input registrars exist in its composition).
 */

function createFakeInputBridgeRegistration() {
  return {
    state: {
      getLatestTrackingFrame: vi.fn(() => null),
      getSessionNeutral: vi.fn(() => null)
    },
    disconnect: vi.fn(async () => ({}))
  };
}

function createFakeModelMappingRegistration() {
  return {
    publishStatus: vi.fn(),
    setRuntimeExportPayload: vi.fn(async () => ({})),
    clearRuntimeExport: vi.fn(() => ({})),
    flushPendingProfileSave: vi.fn(async () => {}),
    publishLatestParameterFrame: vi.fn(async () => {}),
    clearLiveParameterFrame: vi.fn()
  };
}

function createFakeHeart() {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    isRunning: vi.fn(() => false),
    getLatestStageMotionSignal: vi.fn(() => ({
      horizontal: 0.5,
      depth: -0.5,
      stageYOffsetPx: 0,
      timestampMs: 1234
    }))
  };
}

function createDependencies(): {
  readonly deps: RuntimePlayerInputSubsystemDependencies;
  readonly registerInputBridgeHandlers: ReturnType<typeof vi.fn>;
  readonly registerInputProfileBridgeHandlers: ReturnType<typeof vi.fn>;
  readonly registerModelMappingBridgeHandlers: ReturnType<typeof vi.fn>;
  readonly liveParametersClear: ReturnType<typeof vi.fn>;
  readonly createAutonomousFrameHeart: ReturnType<typeof vi.fn>;
  readonly heart: ReturnType<typeof createFakeHeart>;
} {
  const registerInputBridgeHandlers = vi.fn(() =>
    createFakeInputBridgeRegistration()
  );
  const registerInputProfileBridgeHandlers = vi.fn(() => ({
    getActiveInputProfile: vi.fn(async () => null)
  }));
  const registerModelMappingBridgeHandlers = vi.fn(() =>
    createFakeModelMappingRegistration()
  );
  const liveParametersClear = vi.fn();
  const heart = createFakeHeart();
  const createAutonomousFrameHeart = vi.fn(() => heart);

  const deps = {
    windows: {} as never,
    userDataPath: "/tmp/slot",
    liveMappingState: {} as never,
    bodyFollowState: { reset: vi.fn() } as never,
    vowelLipsyncState: { reset: vi.fn() } as never,
    modelMappingProfileStore: {} as never,
    liveParameters: { clear: liveParametersClear } as never,
    resetStageMotion: vi.fn(),
    requestStageMotionRepublish: vi.fn(),
    registerInputBridgeHandlers:
      registerInputBridgeHandlers as never,
    registerInputProfileBridgeHandlers:
      registerInputProfileBridgeHandlers as never,
    registerModelMappingBridgeHandlers:
      registerModelMappingBridgeHandlers as never,
    createAutonomousFrameHeart: createAutonomousFrameHeart as never
  } satisfies RuntimePlayerInputSubsystemDependencies;

  return {
    deps,
    registerInputBridgeHandlers,
    registerInputProfileBridgeHandlers,
    registerModelMappingBridgeHandlers,
    liveParametersClear,
    createAutonomousFrameHeart,
    heart
  };
}

function createFakeRuntimeExportPayload(
  overrides: Partial<{
    packageId: string;
    packageRevision: number;
    loadedAtIso: string;
  }> = {}
) {
  return {
    artifacts: {
      model: {
        inputManifest: {
          externalInputParameterIds: [],
          computedDynamicsOutputParameterIds: [],
          hiddenDirectControlParameterIds: []
        },
        parameters: []
      }
    },
    summary: {
      packageId: overrides.packageId ?? "pkg-alpha",
      packageRevision: overrides.packageRevision ?? 1
    },
    loadedAtIso: overrides.loadedAtIso ?? "2026-07-10T00:00:00.000Z"
  } as never;
}

function createTrackingHarness(
  getActiveInputProfile: () => Promise<InputProfile | null> =
    async () => createTemporaryDefaultInputProfile()
) {
  const { deps } = createDependencies();
  const state = new RuntimePlayerInputSessionState({
    nowMs: () => 1016,
    getLocalIpCandidates: () => []
  });
  const window = { isDestroyed: () => true };
  const windows = { controlWindow: window, stageWindow: window } as never;
  const liveParameters = registerLiveParameterBridgeHandlers({ windows });
  const subsystem = composeRuntimePlayerInputSubsystem("trackingHost", {
    ...deps,
    windows,
    liveParameters,
    bodyFollowState: new RuntimePlayerBodyFollowState(),
    liveMappingState: new RuntimePlayerLiveMappingState(),
    registerInputBridgeHandlers: input => registerInputBridgeHandlers({ ...input, state }),
    registerInputProfileBridgeHandlers: input => ({
      ...registerInputProfileBridgeHandlers(input),
      getActiveInputProfile
    }),
    registerModelMappingBridgeHandlers: ({ profileStore: _store, ...input }) =>
      registerModelMappingBridgeHandlers(input)
  });
  const remote = { address: "127.0.0.1", port: 49983 };
  state.recordReceivedFrame({ rawFrame: "=head#0,5,0,1,2,3|", remote, receivedAtMs: 1000 });
  expect(state.captureLookForward().result).toBe("captured");
  state.recordReceivedFrame({ rawFrame: "=head#0,-10,0,4,5,6|", remote });
  return { state, remote, liveParameters, subsystem };
}

describe("Runtime Player input subsystem composition", () => {
  it("exposes exactly one composer per host role", () => {
    expect(Object.keys(runtimePlayerInputSubsystemComposers).sort()).toEqual([
      "autonomousHost",
      "trackingHost"
    ]);
  });

  it("Tracking Host assembles the three input registrars", () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "trackingHost",
      harness.deps
    );

    expect(subsystem.usesTrackingInput).toBe(true);
    expect(harness.registerInputBridgeHandlers).toHaveBeenCalledTimes(1);
    expect(harness.registerInputProfileBridgeHandlers).toHaveBeenCalledTimes(1);
    expect(harness.registerModelMappingBridgeHandlers).toHaveBeenCalledTimes(1);
  });

  it("remaps the same calibrated tracking sample on model change and clears it on disconnect", async () => {
    const { liveParameters, subsystem } = createTrackingHarness();
    expect(subsystem.getLatestTrackingFrame()?.head).toEqual({
      rotationEulerDeg: { x: 0, y: -10, z: 0 },
      positionRaw: { x: 4, y: 5, z: 6 }
    });
    expect(subsystem.getSessionNeutral()).toMatchObject({
      headRotationEulerDeg: { x: 0, y: 5, z: 0 },
      headPositionRaw: { x: 1, y: 2, z: 3 }
    });

    for (const packageId of ["first", "second"]) {
      const parameterId = packageId + "_yaw";
      await subsystem.setRuntimeExportPayload(createModelMappingProfileTestPayload({
        packageId,
        parameters: [createModelMappingProfileTestParameter(parameterId, "Face Angle X", "face.angle.x")]
      }));
      await subsystem.publishLatestParameterFrame();
      const frame = liveParameters.getLatestFrame();
      expect(frame?.runtimeExport.packageId).toBe(packageId);
      expect(frame?.sourceFrameTimestampMs).toBe(1016);
      expect(frame?.parameterValues).toEqual({ [parameterId]: 15 });
    }

    await subsystem.disconnect();
    expect(subsystem.getLatestTrackingFrame()).toBeNull();
    expect(liveParameters.getLatestFrame()).toBeNull();
    await subsystem.publishLatestParameterFrame();
    expect(liveParameters.getLatestFrame()).toBeNull();
  });

  it.each([
    ["detach", true], ["reload", true], ["disconnect", true], ["reset", true],
    ["new frame", true], ["same frame", false], ["exchange", false], ["reconnect", false]
  ] as const)(
    "ignores a stale profile after %s (profile available = %s)",
    async (change, available) => {
      const profile = createTemporaryDefaultInputProfile();
      let finish!: (result: InputProfile | null) => void;
      const delayed = new Promise<InputProfile | null>(resolve => { finish = resolve; });
      const getProfile = vi.fn(async (): Promise<InputProfile | null> => profile)
        .mockReturnValueOnce(delayed);
      const { state, remote, liveParameters, subsystem } = createTrackingHarness(getProfile);
      const publish = vi.spyOn(liveParameters, "publishFrame");
      const clear = vi.spyOn(liveParameters, "clear");
      const model = createModelMappingProfileTestPayload();
      await subsystem.setRuntimeExportPayload(model);
      const pending = subsystem.publishLatestParameterFrame();
      expect(getProfile).toHaveBeenCalledTimes(1);
      if (change === "detach") subsystem.clearRuntimeExport();
      if (change === "reload") await subsystem.setRuntimeExportPayload(model);
      if (change === "disconnect" || change === "reconnect") await subsystem.disconnect();
      if (change === "exchange") {
        subsystem.clearRuntimeExport();
        await subsystem.setRuntimeExportPayload(createModelMappingProfileTestPayload({ packageId: "fresh" }));
      }
      if (change === "reset") subsystem.clearLiveParameterFrame();
      if (change === "new frame" || change === "reconnect") {
        state.recordReceivedFrame({ rawFrame: "=head#0,-2,0,4,5,6|", remote, receivedAtMs: 1032 });
      }
      if (["new frame", "same frame", "exchange", "reconnect"].includes(change)) {
        await subsystem.publishLatestParameterFrame();
        expect(liveParameters.getLatestFrame()?.sequence).toBe(1);
      }
      const current = liveParameters.getLatestFrame();
      publish.mockClear();
      clear.mockClear();
      finish(available ? profile : null);
      await pending;
      expect(publish).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(liveParameters.getLatestFrame()).toBe(current);
    }
  );

  it("Tracking Host has no frame heart / generator (blink is tracking-driven)", async () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "trackingHost",
      harness.deps
    );

    // The generator + frame heart are Autonomous-Host-only. The tracking
    // composer must never construct one, and loading a Runtime Export on the
    // tracking host must not start a heartbeat.
    expect(harness.createAutonomousFrameHeart).not.toHaveBeenCalled();
    await subsystem.setRuntimeExportPayload(
      createFakeRuntimeExportPayload()
    );
    subsystem.clearRuntimeExport();
    await subsystem.disconnect();
    expect(harness.createAutonomousFrameHeart).not.toHaveBeenCalled();
    expect(harness.heart.start).not.toHaveBeenCalled();
  });

  it("Autonomous Host assembles no input registrars (no UDP / tracking path)", () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    expect(subsystem.usesTrackingInput).toBe(false);
    expect(harness.registerInputBridgeHandlers).not.toHaveBeenCalled();
    expect(harness.registerInputProfileBridgeHandlers).not.toHaveBeenCalled();
    expect(harness.registerModelMappingBridgeHandlers).not.toHaveBeenCalled();
  });

  it("Autonomous Host keeps the static tracking-side seams", async () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    expect(subsystem.getLatestTrackingFrame()).toBeNull();
    expect(subsystem.getSessionNeutral()).toBeNull();
    await expect(subsystem.getActiveInputProfile()).resolves.toBeNull();
    await expect(subsystem.flushPendingProfileSave()).resolves.toBeUndefined();
    // publishLatestParameterFrame stays a no-op: the heart is the sole frame
    // source, so the load handler's void publishLatestParameterFrame() cannot
    // race the heartbeat.
    await expect(subsystem.publishLatestParameterFrame()).resolves.toBeUndefined();

    // Clearing live parameters still flushes the shared registration so no stale
    // frame lingers, matching the historical pre-mapping default.
    subsystem.clearLiveParameterFrame();
    expect(harness.liveParametersClear).toHaveBeenCalledTimes(1);
  });

  it("Autonomous Host starts the frame heart on load and stops it on unload/quit", async () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    // Exactly one heart is constructed for the composition, wired to the shared
    // publishFrame seam (sanitization boundary preserved). No config provider is
    // in these deps, so the config seam forwards `undefined` (heart falls back to
    // the universal-default config = C2 behavior).
    expect(harness.createAutonomousFrameHeart).toHaveBeenCalledTimes(1);
    // The heart is also wired the C4 Domain B overlay provider (a function that
    // reads the composition's overlay store snapshot). The config seam still
    // forwards `undefined` here (no provider in these deps = C2 fallback).
    expect(harness.createAutonomousFrameHeart.mock.calls[0]?.[0]).toEqual({
      liveParameters: harness.deps.liveParameters,
      getPhysiologyConfig: undefined,
      getChannelOverlay: expect.any(Function),
      getSpeechStageYOffsetPx: expect.any(Function),
      getSpeechStageScale: expect.any(Function),
      getSpeechPresenceInput: expect.any(Function),
      resolveSpeechMotionModelParameters: expect.any(Function)
    });

    // Load = heartbeat start, with auto-mapping slots and a non-exposed seed.
    await subsystem.setRuntimeExportPayload(
      createFakeRuntimeExportPayload({ packageId: "pkg-x", packageRevision: 2 })
    );
    expect(harness.heart.start).toHaveBeenCalledTimes(1);
    const startArg = harness.heart.start.mock.calls[0]?.[0];
    expect(startArg.payload.summary.packageId).toBe("pkg-x");
    expect(Array.isArray(startArg.slots)).toBe(true);
    expect(startArg.slots).toHaveLength(runtimePlayerMappingSlotIds.length);
    expect(typeof startArg.seed).toBe("number");

    // Unload stops the heart (timer disposed).
    subsystem.clearRuntimeExport();
    expect(harness.heart.stop).toHaveBeenCalledTimes(1);

    // Quit stops the heart too (no timer leak, quit never blocked).
    await subsystem.disconnect();
    expect(harness.heart.stop).toHaveBeenCalledTimes(2);
  });

  it("Autonomous Host forwards the physiology config provider to the heart (裁定3)", () => {
    const harness = createDependencies();
    const physiologyConfigProvider = vi.fn(() => DEFAULT_PHYSIOLOGY_CONFIG);

    composeRuntimePlayerInputSubsystem("autonomousHost", {
      ...harness.deps,
      physiologyConfigProvider
    });

    // The config seam reaches the heart only through the autonomous composer.
    // The overlay provider (Domain B) is wired alongside it.
    expect(harness.createAutonomousFrameHeart.mock.calls[0]?.[0]).toEqual({
      liveParameters: harness.deps.liveParameters,
      getPhysiologyConfig: physiologyConfigProvider,
      getChannelOverlay: expect.any(Function),
      getSpeechStageYOffsetPx: expect.any(Function),
      getSpeechStageScale: expect.any(Function),
      getSpeechPresenceInput: expect.any(Function),
      resolveSpeechMotionModelParameters: expect.any(Function)
    });
  });

  it("Tracking Host ignores the physiology config provider (role差は合成テーブル1点)", () => {
    const harness = createDependencies();
    const physiologyConfigProvider = vi.fn(() => DEFAULT_PHYSIOLOGY_CONFIG);

    composeRuntimePlayerInputSubsystem("trackingHost", {
      ...harness.deps,
      physiologyConfigProvider
    });

    // The tracking composer builds no heart and never reads the provider.
    expect(harness.createAutonomousFrameHeart).not.toHaveBeenCalled();
    expect(physiologyConfigProvider).not.toHaveBeenCalled();
  });

  it("Autonomous Host restart (load→load) re-starts the same heart (no second heart)", async () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    await subsystem.setRuntimeExportPayload(createFakeRuntimeExportPayload());
    await subsystem.setRuntimeExportPayload(
      createFakeRuntimeExportPayload({ loadedAtIso: "2026-07-10T00:01:00.000Z" })
    );

    // One heart instance; start called per load (the heart disposes its own
    // prior timer internally — see autonomous-frame-heart.test.ts).
    expect(harness.createAutonomousFrameHeart).toHaveBeenCalledTimes(1);
    expect(harness.heart.start).toHaveBeenCalledTimes(2);
  });

  // --- C3 Domain D: Stage Presence supply seam --------------------------------

  it("Tracking Host never drives Stage Presence (getStageMotionDrive → null)", () => {
    const harness = createDependencies();
    const physiologyConfigProvider = vi.fn(
      (): PhysiologyConfig => ({
        ...DEFAULT_PHYSIOLOGY_CONFIG,
        stagePresence: { enabled: true, strength: 1 }
      })
    );

    const subsystem = composeRuntimePlayerInputSubsystem("trackingHost", {
      ...harness.deps,
      physiologyConfigProvider
    });

    // The role difference is expressed HERE as data: the tracking subsystem returns
    // null so the composition root keeps its existing head-position Stage Motion.
    expect(subsystem.getStageMotionDrive()).toBeNull();
  });

  it("supplies speech Stage Y when there is no Stage Presence config", () => {
    const harness = createDependencies();
    harness.heart.getLatestStageMotionSignal.mockReturnValue({
      horizontal: 0.5,
      depth: -0.5,
      stageYOffsetPx: -32,
      timestampMs: 1234
    });
    const subsystem = composeRuntimePlayerInputSubsystem("autonomousHost", harness.deps);
    expect(subsystem.getStageMotionDrive()).toMatchObject({
      settings: { enabled: false },
      stageYOffsetPx: -32
    });
  });

  it("Autonomous Host supplies a Stage Presence drive from posture + config (Domain D)", () => {
    const harness = createDependencies();
    const physiologyConfigProvider = vi.fn(
      (): PhysiologyConfig => ({
        ...DEFAULT_PHYSIOLOGY_CONFIG,
        stagePresence: { enabled: true, strength: 1 }
      })
    );

    const subsystem = composeRuntimePlayerInputSubsystem("autonomousHost", {
      ...harness.deps,
      physiologyConfigProvider
    });

    const drive = subsystem.getStageMotionDrive();
    expect(drive).not.toBeNull();
    // Posture signal from the heart (body-x → horizontal, body-z → depth).
    expect(drive?.horizontalInput).toBe(0.5);
    expect(drive?.depthInput).toBe(-0.5);
    expect(drive?.timestampMs).toBe(1234);
    // Settings derived from the Physiology stagePresence config, NOT window-state.
    expect(drive?.settings).toEqual(
      deriveStagePresenceStageMotionSettings({ enabled: true, strength: 1 })
    );
    expect(harness.heart.getLatestStageMotionSignal).toHaveBeenCalled();
  });

  it("Autonomous Host still supplies a (disabled) drive when Stage Presence is off", () => {
    const harness = createDependencies();
    const physiologyConfigProvider = vi.fn(
      (): PhysiologyConfig => ({
        ...DEFAULT_PHYSIOLOGY_CONFIG,
        stagePresence: { enabled: false, strength: 0.3 }
      })
    );

    const subsystem = composeRuntimePlayerInputSubsystem("autonomousHost", {
      ...harness.deps,
      physiologyConfigProvider
    });

    // Off is carried in settings.enabled (the runtime returns base for it); the seam
    // still expresses「Autonomous drives Stage Presence」as data.
    expect(subsystem.getStageMotionDrive()?.settings.enabled).toBe(false);
  });

  it("Autonomous Host returns null drive with no physiology config provider", () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    // Without a provider there is no stagePresence field → Stage Motion stays inert
    // exactly as before Domain D (no regression for compositions lacking a state).
    expect(subsystem.getStageMotionDrive()).toBeNull();
  });

  // --- C4 Domain B: Control Channel overlay store seam ------------------------

  it("Tracking Host has no Control Channel overlay store (channel = autonomous専有)", () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "trackingHost",
      harness.deps
    );

    // The role difference is DATA: the tracking composition has no channel, so
    // the composition root wires no Channel server for it (no runtime role query).
    expect(subsystem.getControlChannelOverlayStore()).toBeNull();
  });

  it("Autonomous Host exposes ONE overlay store shared with the heart's overlay provider", () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    const store = subsystem.getControlChannelOverlayStore();
    expect(store).not.toBeNull();

    // The heart was wired a getChannelOverlay provider reading THIS store.
    const heartArg = harness.createAutonomousFrameHeart.mock.calls[0]?.[0];
    expect(typeof heartArg.getChannelOverlay).toBe("function");

    // Same instance: an overlay written through the exposed store (what Domain C
    // hands the Channel server) is visible through the heart's provider — and
    // honours the wall-clock TTL boundary (live strictly before expiresAtMs).
    store?.setOverlay("eye-blink-left", 0.3, 1000);
    expect(heartArg.getChannelOverlay(500)).toEqual({ "eye-blink-left": 0.3 });
    expect(heartArg.getChannelOverlay(999)).toEqual({ "eye-blink-left": 0.3 });
    // C5 §2.3: at the drive boundary the slot ENTERS release (still present, easing),
    // and is gone only after the universal release window (1000 + 400).
    expect(heartArg.getChannelOverlay(1400)).toEqual({});
  });

  it("Autonomous overlay store is idle at rest (empty snapshot ⇒ C2/C3 baseline)", () => {
    const harness = createDependencies();

    const subsystem = composeRuntimePlayerInputSubsystem(
      "autonomousHost",
      harness.deps
    );

    // Before any channel intent the store is empty, so the heart's overlay merge
    // is byte-identical to the pure activations (no channel ⇒ no override).
    const heartArg = harness.createAutonomousFrameHeart.mock.calls[0]?.[0];
    expect(heartArg.getChannelOverlay(12345)).toEqual({});
  });
});
