import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ipcMain } from "electron";
import { describe, expect, it, vi } from "vitest";
import { inputBridgeChannels } from "../../preload/input-bridge-channels";
import { inputProfileBridgeChannels } from "../../preload/input-profile-bridge-channels";
import { inputPreferencesBridgeChannels } from "../../preload/input-preferences-bridge-channels";
import { bindSettingsWindow } from "../window-management/control-ipc";
import { modelMappingBridgeChannels } from "../../preload/model-mapping-bridge-channels";
import { runtimePlayerMappingSlotIds } from "../../preload/model-mapping-bridge-contract";

import {
  registerInputBridgeHandlers,
  type RuntimePlayerInputReceiverFactory
} from "../controllers/tracking/input-bridge-handlers";
import { InputProfileStore } from "../controllers/tracking/input-profiles/input-profile-store";
import type { ThreeDInputSample, ThreeDRuntime } from "../stage/three-d/three-d-runtime";
import { registerInputProfileBridgeHandlers } from "../controllers/tracking/input-profile-bridge-handlers";
import { createTemporaryDefaultInputProfile } from "../controllers/tracking/input-profiles/input-profile-defaults";
import type { InputProfile } from "../controllers/tracking/input-profiles/input-profile-document";
import { RuntimePlayerInputSessionState } from "../controllers/tracking/input-session-state";
import { RuntimePlayerVowelLipsyncState } from "../controllers/tracking/vowel-lipsync-estimator";
import { RuntimePlayerBodyFollowState } from "../models/two-d/mapping/body-follow-state";
import { RuntimePlayerLiveMappingState } from "../models/two-d/mapping/live-mapping-state";
import { registerLiveParameterBridgeHandlers } from "../live-parameter-bridge-handlers";
import { registerModelMappingBridgeHandlers } from "../models/two-d/mapping/model-mapping-bridge-handlers";
import { ModelMappingProfileStore } from "../models/two-d/mapping/profiles/model-mapping-profile-store";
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
    setProfileWritesBlocked: vi.fn(),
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
    flushPendingSave: vi.fn(async () => {}),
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

function createControlWindow() {
  return { isDestroyed: () => false, webContents: { isDestroyed: () => false, mainFrame: {}, send: vi.fn() } };
}

async function openSwitchingHost(userDataPath: string) {
  const hidden = { isDestroyed: () => true };
  const controlWindow = createControlWindow();
  const windows = { controlWindow, stageWindow: hidden } as never;
  const settings = createControlWindow();
  bindSettingsWindow(controlWindow as never, settings as never);
  const state = new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] });
  const ipc = vi.mocked(ipcMain.handle);
  ipc.mockClear();
  const liveParameters = registerLiveParameterBridgeHandlers({ windows });
  const liveMappingState = new RuntimePlayerLiveMappingState();
  const modelMappingProfileStore = new ModelMappingProfileStore({ userDataPath });
  let receive!: Parameters<RuntimePlayerInputReceiverFactory>[0]["handlers"]["onMessage"];
  const createReceiver = vi.fn<RuntimePlayerInputReceiverFactory>(({ handlers }) => {
    receive = handlers.onMessage;
    return { start: async () => handlers.onListening(), stop: async () => {} };
  });
  let published: void | Promise<void>;
  const host = composeRuntimePlayerInputSubsystem("trackingHost", {
    windows, userDataPath, liveParameters, liveMappingState, modelMappingProfileStore,
    bodyFollowState: new RuntimePlayerBodyFollowState(),
    vowelLipsyncState: new RuntimePlayerVowelLipsyncState(),
    resetStageMotion() {}, requestStageMotionRepublish() {},
    registerInputBridgeHandlers: input => registerInputBridgeHandlers({
      ...input, state, createReceiver,
      onTrackingFrame: (...args) => {
        published = input.onTrackingFrame!(...args);
        return published;
      }
    })
  });
  function invoke(channel: string, ...args: unknown[]) {
    const calls = ipc.mock.calls.filter(([key]) => key === channel);
    expect(calls).toHaveLength(1);
    const sender = settings.webContents;
    return calls[0]![1]({ sender, senderFrame: sender.mainFrame } as never, ...args);
  }
  const sent: ThreeDInputSample[] = [];
  if (host.threeDInput.source !== "tracking") throw new Error("Expected a tracking input");
  const tracking = host.threeDInput;
  let unbind = () => {};
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  async function select3D() {
    host.clearLiveParameterFrame();
    host.clearRuntimeExport();
    unbind = tracking.bind({ sendInput: sample => sent.push(sample), discardPendingInput() {} });
    await vi.waitFor(() => expect(tracking.getStatus().loading).toBe(false));
  }
  async function select2D(expected: "auto-mapped" | "restored" = "auto-mapped") {
    unbind();
    const model = createModelMappingProfileTestPayload({
      parameters: [createModelMappingProfileTestParameter("yaw", "Face Angle X", "face.angle.x")]
    });
    await host.setRuntimeExportPayload(model);
    expect(liveMappingState.getStatus().profileStatus.kind).toBe(expected);
  }
  async function turn(yaw: number) {
    now += 90;
    const raw = "trackingStatus-1|jawOpen-25|mouthFunnel-0|mouthPucker-0|mouthClose-0|" +
      ["eyeBlink", "mouthSmile", "mouthStretch", "mouthLowerDown", "mouthUpperUp"]
        .map(name => name + "_L-0|" + name + "_R-0|").join("") +
      "=head#1," + yaw + ",3,0,0,0|leftEye#-5,2,1|rightEye#6,3,2|";
    receive(raw, { address: "127.0.0.1", port: 51020 });
    await published;
    expect(host.getLatestTrackingFrame()?.head?.rotationEulerDeg?.y).toBe(yaw);
    return liveParameters.getLatestFrame();
  }
  async function close() {
    unbind();
    clock.mockRestore();
    await host.flushPendingProfileSave();
    await host.disconnect();
  }
  await invoke(inputBridgeChannels.connect, { receivePort: 51021 });
  return { host, liveMappingState, liveParameters, sent, select3D, select2D, turn, invoke, settings, createReceiver, state, close };
}

describe("Runtime Player input subsystem composition", () => {
  it("sends each selected profile's raw blink ranges independently of the 3D forward pose", async () => {
    const root = await mkdtemp(join(tmpdir(), "blink-profile-"));
    const store = new InputProfileStore({ userDataPath: root });
    const base = createTemporaryDefaultInputProfile();
    const save = (profileId: string, left: number, right: number) => store.saveProfile({
      ...base, profileId, calibration: {
        ...base.calibration, eyes: {
          ...base.calibration.eyes, blinkLeftMin: .02, blinkLeftMax: left,
          blinkRightMin: .04, blinkRightMax: right
        }
      }
    });
    await save("partial", .02, .75);
    await save("both", .95, .88);
    const h = await openSwitchingHost(root);
    const both = { leftMin: .02, leftMax: .95, rightMin: .04, rightMax: .88 };
    const partial = { leftMin: 0, leftMax: 1, rightMin: .04, rightMax: .75 };
    try {
      await h.select3D();
      await h.turn(3);
      expect(h.sent.at(-1)).toMatchObject({ blinkCalibration: both, calibration: { valid: false } });
      await h.invoke(inputProfileBridgeChannels.setActiveProfile, { profileId: "partial" });
      await h.turn(4);
      expect(h.sent.at(-1)?.blinkCalibration).toEqual(partial);
      await h.select2D();
      await h.invoke(inputProfileBridgeChannels.setActiveProfile, { profileId: "both" });
      await h.select3D();
      await h.turn(5);
      expect(h.sent.at(-1)?.blinkCalibration).toEqual(both);
      await h.invoke(inputProfileBridgeChannels.useTemporaryDefaults);
      await h.turn(6);
      expect(h.sent.at(-1)?.blinkCalibration).toEqual({ leftMin: 0, leftMax: 1, rightMin: 0, rightMax: 1 });
    } finally {
      await h.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("republishes 2D and 3D from the same observation without restarting a stopped receiver", async () => {
    const root = await mkdtemp(join(tmpdir(), "motion-mirror-"));
    const h = await openSwitchingHost(root);
    const mirror = (motionMirror: boolean) =>
      h.invoke(inputPreferencesBridgeChannels.update, { motionMirror });
    try {
      await h.select2D();
      await h.invoke(inputProfileBridgeChannels.useTemporaryDefaults);
      expect((await h.turn(10))?.parameterValues.yaw).toBe(-10);
      await mirror(false);
      expect(h.liveParameters.getLatestFrame()?.parameterValues.yaw).toBe(10);
      await h.select3D();
      await h.turn(12);
      const sample = h.sent.at(-1)!;
      expect(sample.motionMirror).toBe(false);
      await mirror(true);
      expect(h.sent.at(-1)).toMatchObject({ motionMirror: true, observedMs: sample.observedMs, headDeg: sample.headDeg });
      await h.invoke(inputBridgeChannels.disconnect);
      await h.select2D();
      await h.host.startAutoReceive?.();
      expect(h.state.getStatus().connectionState).toBe("idle");
      expect(h.createReceiver).toHaveBeenCalledOnce();
    } finally {
      await h.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("drains an accepted profile selection before shutdown completes", async () => {
    const root = await mkdtemp(join(tmpdir(), "selection-drain-"));
    const store = new InputProfileStore({ userDataPath: root });
    for (const profileId of ["first", "second"]) await store.saveProfile({ ...createTemporaryDefaultInputProfile(), profileId });
    const h = await openSwitchingHost(root);
    let release!: () => void;
    const deferred = new Promise<void>(resolve => { release = resolve; });
    const original = InputProfileStore.prototype.setActiveProfileId;
    const save = vi.spyOn(InputProfileStore.prototype, "setActiveProfileId").mockImplementationOnce(
      async function(this: InputProfileStore, ...args) {
        await deferred;
        return original.apply(this, args);
      }
    );
    try {
      const operation = h.invoke(inputProfileBridgeChannels.setActiveProfile, { profileId: "first" });
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
      const done = vi.fn();
      const shutdown = h.host.disconnect().then(done);
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(done).not.toHaveBeenCalled();
      release();
      await Promise.all([operation, shutdown]);
      expect((await new InputProfileStore({ userDataPath: root }).getSnapshot()).document.activeProfileId).toBe("first");
    } finally {
      release();
      save.mockRestore();
      await h.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([false, true])("switches 3D to auto-mapped 2D and back with a saved input profile = %s", async saved => {
    const root = await mkdtemp(join(tmpdir(), "switching-host-"));
    const store = new InputProfileStore({ userDataPath: root });
    if (saved) await store.saveProfile({ ...createTemporaryDefaultInputProfile(), profileId: "saved" });
    let h = await openSwitchingHost(root);
    try {
      await h.select3D();
      await h.turn(3);
      const result = h.invoke(inputProfileBridgeChannels.lookForward);
      for (let i = 0; i < 10; i++) await h.turn(3);
      expect((await result).result).toBe("ok");
      await h.turn(-8);
      const reference = h.sent.at(-1)!.calibration;
      expect(reference).toMatchObject({ valid: true, headDeg: { y: 3 } });

      await h.select2D();
      if (!saved) {
        expect(await h.host.getActiveInputProfile()).toBeNull();
        expect(await h.turn(-10)).toBeNull();
        expect(await h.turn(10)).toBeNull();
        expect(h.state.getStatus().connectionState).toBe("receiving");
        expect((await h.invoke(inputProfileBridgeChannels.useTemporaryDefaults)).result).toBe("ok");
        expect(h.liveParameters.getLatestFrame()?.parameterValues.yaw).toBe(-10);
      }
      expect((await h.turn(-10))?.parameterValues.yaw).toBe(10);
      expect((await h.turn(10))?.parameterValues.yaw).toBe(-10);
      await h.select3D();
      await h.turn(8);
      expect(h.sent.at(-1)).toMatchObject({ calibration: reference, headDeg: { y: 8 } });
      expect(h.createReceiver).toHaveBeenCalledOnce();
      await h.close();
      expect((await readdir(root)).sort()).toEqual(saved ? ["input-profiles", "three-d-calibration"] : []);

      h = await openSwitchingHost(root);
      await h.select3D();
      await h.turn(12);
      expect(h.sent.at(-1)?.calibration.valid).toBe(saved);
      if (saved) expect(h.sent.at(-1)?.calibration.headDeg.y).toBe(3);
      await h.select2D();
      const restored = await h.turn(10);
      if (saved) expect(restored?.parameterValues.yaw).toBe(-10);
      else expect(restored).toBeNull();
    } finally {
      await h.close();
      await rm(root, { recursive: true, force: true });
    }
  });
  it("keeps an explicitly disabled mapping off across a 3D switch and temporary input selection", async () => {
    const root = await mkdtemp(join(tmpdir(), "switching-disabled-"));
    const h = await openSwitchingHost(root);
    try {
      await h.select2D();
      const slotId = "head-horizontal";
      const disabled = await h.invoke(modelMappingBridgeChannels.updateSlot, { slotId, enabled: false }, h.liveMappingState.getStatus().runtimeExport);
      expect(disabled.result).toBe("ok");
      await h.host.flushPendingProfileSave();
      expect(h.liveMappingState.getStatus().profileStatus.kind).toBe("saved");
      await h.select3D();
      await h.turn(5);
      await h.select2D("restored");
      expect((await h.invoke(inputProfileBridgeChannels.useTemporaryDefaults)).result).toBe("ok");
      expect(h.liveMappingState.getSlots().find(slot => slot.slotId === slotId)).toMatchObject({
        enabled: false, status: "disabled", target: { parameterId: "yaw" }
      });
      for (const yaw of [-10, 10]) {
        const frame = await h.turn(yaw);
        expect(frame).not.toBeNull();
        expect(frame?.parameterValues).not.toHaveProperty("yaw");
      }
      expect(h.createReceiver).toHaveBeenCalledOnce();
    } finally {
      await h.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("exposes exactly one composer per host role", () => {
    expect(Object.keys(runtimePlayerInputSubsystemComposers).sort()).toEqual([
      "autonomousHost",
      "trackingHost"
    ]);
  });

  it("Tracking Host assembles the three input registrars", () => {
    const harness = createDependencies();
    const bindAutonomousThreeD = vi.fn();
    const subsystem = composeRuntimePlayerInputSubsystem("trackingHost", {
      ...harness.deps, bindAutonomousThreeD
    });

    expect(subsystem.usesTrackingInput).toBe(true);
    expect(subsystem.threeDInput.source).toBe("tracking");
    expect(subsystem.threeDInput.bind).toBeTypeOf("function");
    expect(subsystem.getControlChannelOverlayStore()).toBeNull();
    expect(bindAutonomousThreeD).not.toHaveBeenCalled();
    expect(harness.registerInputBridgeHandlers).toHaveBeenCalledTimes(1);
    expect(harness.registerInputProfileBridgeHandlers).toHaveBeenCalledTimes(1);
    expect(harness.registerModelMappingBridgeHandlers).toHaveBeenCalledTimes(1);
  });

  it("forwards the model write barrier and propagates mapping flush failures to Stage", async () => {
    const harness = createDependencies();
    const mapping = createFakeModelMappingRegistration();
    harness.registerModelMappingBridgeHandlers.mockReturnValueOnce(mapping);
    const subsystem = composeRuntimePlayerInputSubsystem("trackingHost", harness.deps);
    subsystem.setProfileWritesBlocked?.(true);
    mapping.flushPendingProfileSave.mockRejectedValueOnce(new Error("mapping save failed"));
    await expect(subsystem.flushPendingProfileSave()).rejects.toThrow("mapping save failed");
    subsystem.setProfileWritesBlocked?.(false);
    expect(mapping.setProfileWritesBlocked.mock.calls).toEqual([[true], [false]]);
  });

  it("routes the same receiver and Look Forward IPC between 2D and 3D without changing the 2D profile", async () => {
    const userDataPath = await mkdtemp(join(tmpdir(), "tracking-host-"));
    const store = new InputProfileStore({ userDataPath });
    const state = new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] });
    const controlWindow = createControlWindow();
    const settings = createControlWindow();
    bindSettingsWindow(controlWindow as never, settings as never);
    const ipc = vi.mocked(ipcMain.handle);
    ipc.mockClear();
    function invoke(channel: string, request?: unknown) {
      const calls = ipc.mock.calls.filter(([key]) => key === channel);
      expect(calls).toHaveLength(1);
      const sender = channel === inputProfileBridgeChannels.useTemporaryDefaults || channel === inputBridgeChannels.connect
        ? settings.webContents : controlWindow.webContents;
      return calls[0]![1]({ sender, senderFrame: sender.mainFrame } as never, request);
    }
    let receive!: Parameters<RuntimePlayerInputReceiverFactory>[0]["handlers"]["onMessage"];
    const createReceiver = vi.fn<RuntimePlayerInputReceiverFactory>(({ handlers }) => {
      receive = handlers.onMessage;
      return { start: async () => handlers.onListening(), stop: async () => {} };
    });
    const subsystem = composeRuntimePlayerInputSubsystem("trackingHost", {
      ...createDependencies().deps,
      windows: { controlWindow } as never,
      userDataPath,
      registerInputBridgeHandlers: input => registerInputBridgeHandlers({ ...input, state, createReceiver }),
      registerInputProfileBridgeHandlers: input => registerInputProfileBridgeHandlers({ ...input, store })
    });
    const remote = { address: "127.0.0.1", port: 51020 };
    const raw = "trackingStatus-1|jawOpen-25|mouthFunnel-0|mouthPucker-0|mouthClose-0|" +
      ["eyeBlink", "mouthSmile", "mouthStretch", "mouthLowerDown", "mouthUpperUp"]
        .map(name => name + "_L-0|" + name + "_R-0|").join("") +
      "=head#1,2,3,0,0,0|leftEye#-5,2,1|rightEye#6,3,2|";
    const tracking = subsystem.threeDInput;
    if (tracking.source !== "tracking") throw new Error("Expected a tracking input");
    const sent: ThreeDInputSample[] = [];
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      await store.saveProfile({ ...createTemporaryDefaultInputProfile(), profileId: "saved" });
      const original = await readFile(store.getProfileFilePath(), "utf8");
      await invoke(inputBridgeChannels.connect, { receivePort: 51021 });
      receive("=head#9,8,7,0,0,0|", remote);
      expect(await invoke(inputProfileBridgeChannels.lookForward)).toMatchObject({ result: "ok" });
      const neutral = subsystem.getSessionNeutral();
      expect(neutral?.headRotationEulerDeg?.x).toBe(9);
      const unbind = tracking.bind({ sendInput: sample => sent.push(sample), discardPendingInput() {} });
      await vi.waitFor(() => expect(tracking.getStatus()).toMatchObject({ profileId: "saved", loading: false }));
      const result = invoke(inputProfileBridgeChannels.lookForward);
      for (let i = 0; i < 10; i++) {
        now += 90;
        receive(raw, remote);
      }
      expect(await result).toMatchObject({ result: "ok" });
      const observedMs = now;
      const record = state.recordReceivedFrame.bind(state);
      vi.spyOn(state, "recordReceivedFrame").mockImplementationOnce(input => {
        now += 15;
        return record(input);
      });
      receive(raw, remote);
      expect(sent).toHaveLength(11);
      expect(sent.at(-1)).toMatchObject({
        tracked: true, observedMs,
        calibration: { valid: true, leftEyeDeg: { x: -5 }, rightEyeDeg: { x: 6 } }
      });
      expect(subsystem.getSessionNeutral()).toEqual(neutral);
      expect(await readFile(store.getProfileFilePath(), "utf8")).toBe(original);
      await invoke(inputProfileBridgeChannels.useTemporaryDefaults);
      expect(tracking.getStatus()).toMatchObject({ profileId: null, valid: false });
      const cancelled = invoke(inputProfileBridgeChannels.lookForward);
      receive("=head#5,4,3,0,0,0|", remote);
      expect(await cancelled).toMatchObject({ result: "unavailable" });
      expect(subsystem.getSessionNeutral()).toEqual(neutral);
      unbind();
      expect(await invoke(inputProfileBridgeChannels.lookForward)).toMatchObject({ result: "ok" });
      expect(subsystem.getSessionNeutral()?.headRotationEulerDeg?.x).toBe(5);
      expect(createReceiver).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
      await subsystem.disconnect();
      await rm(userDataPath, { recursive: true, force: true });
    }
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
    expect(subsystem.threeDInput).toEqual({ source: "autonomous", bindBeforeOutput: true });
    expect(harness.registerInputBridgeHandlers).not.toHaveBeenCalled();
    expect(harness.registerInputProfileBridgeHandlers).not.toHaveBeenCalled();
    expect(harness.registerModelMappingBridgeHandlers).not.toHaveBeenCalled();
  });

  it("binds only the autonomous driver and releases each body before starting its replacement", async () => {
    const harness = createDependencies();
    const createHandNative = vi.fn();
    const release = [vi.fn(), vi.fn(), vi.fn(), vi.fn()] as const;
    const bindAutonomousThreeD = vi.fn()
      .mockResolvedValueOnce(release[0]).mockResolvedValueOnce(release[1])
      .mockResolvedValueOnce(release[2]).mockResolvedValueOnce(release[3]);
    const host = composeRuntimePlayerInputSubsystem("autonomousHost", {
      ...harness.deps, createHandNative, bindAutonomousThreeD
    });
    const runtime = {
      pid: 1, sendInput: vi.fn(), discardPendingInput: vi.fn(),
      get hand(): never { throw new Error("Autonomous input must not read hand tracking"); },
      setOutput: vi.fn(), setFrame: vi.fn(), setView: vi.fn(), setPreview: vi.fn(), ping: vi.fn(), stop: vi.fn()
    } satisfies ThreeDRuntime;
    const { source, bind } = host.threeDInput;
    if (source !== "autonomous" || !bind) throw new Error("Expected an autonomous driver");
    const context = {
      manifest: { manifestPath: "m", directoryPath: "d", modelName: "m", packageId: "p", sha256: "0".repeat(64) },
      isCurrent: () => true, fail: vi.fn()
    };
    expect(host.threeDInput).not.toHaveProperty("getStatus");
    expect(host.startAutoReceive).toBeUndefined();
    expect(host.getMotionMirror).toBeUndefined();
    await host.setRuntimeExportPayload(createFakeRuntimeExportPayload());
    const releaseFirst = await bind(runtime, context);
    expect(harness.heart.stop).toHaveBeenCalledBefore(bindAutonomousThreeD);
    expect(bindAutonomousThreeD.mock.calls[0]?.[0]).toBe(runtime);
    const firstContext = bindAutonomousThreeD.mock.calls[0]?.[1];
    expect(firstContext.isCurrent()).toBe(true);
    const releaseSecond = await bind(runtime, context);
    expect(firstContext.isCurrent()).toBe(false);
    expect(release[0]).toHaveBeenCalledOnce();
    releaseFirst();
    expect(release[1]).not.toHaveBeenCalled();
    harness.heart.start.mockClear();
    await host.setRuntimeExportPayload(createFakeRuntimeExportPayload());
    expect(release[1]).toHaveBeenCalledBefore(harness.heart.start);
    releaseSecond();
    await bind(runtime, context);
    host.clearRuntimeExport();
    expect(release[2]).toHaveBeenCalledOnce();
    const releaseLast = await bind(runtime, context);
    await host.disconnect();
    releaseLast();
    for (const unbind of release) expect(unbind).toHaveBeenCalledOnce();
    expect(createHandNative).not.toHaveBeenCalled();
    expect(harness.registerInputBridgeHandlers).not.toHaveBeenCalled();
    expect(harness.registerInputProfileBridgeHandlers).not.toHaveBeenCalled();
    expect(runtime.sendInput).not.toHaveBeenCalled();
    expect(runtime.discardPendingInput).not.toHaveBeenCalled();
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

  it("retains the current speech clock through an exchange but forgets other input and clears speech on quit", async () => {
    const host = composeRuntimePlayerInputSubsystem("autonomousHost", createDependencies().deps);
    const store = host.getControlChannelOverlayStore()!;
    const reference = composeRuntimePlayerInputSubsystem("autonomousHost", createDependencies().deps)
      .getControlChannelOverlayStore()!;
    await host.setRuntimeExportPayload(createFakeRuntimeExportPayload());
    for (const channel of [store, reference]) {
      channel.openSpeechStream("current", 1000);
      channel.appendSpeechStream("current", [{ timeMs: 0, vowel: "a", s: 0.6 }], 1000);
    }
    store.setOverlay("head-horizontal", 0.7, 2000);
    host.clearRuntimeExport();
    for (const channel of [store, reference]) {
      expect(channel.appendSpeechStream("current", [{ timeMs: 180, vowel: "i", s: 0.8 }], 1120)).toBe(true);
    }
    await host.setRuntimeExportPayload(createFakeRuntimeExportPayload({ packageId: "other" }));
    expect(store.speechStreamCursor()).toEqual({ utteranceId: "current", lastTimeMs: 180, moraCount: 2 });
    const live = store.snapshot(1180);
    expect(live["mouth-vowel-i"]).toBeGreaterThan(0);
    expect(live).toEqual(reference.snapshot(1180));
    expect(live).not.toHaveProperty("head-horizontal");
    await host.disconnect();
    expect(store.speechStreamCursor()).toBeNull();
    expect(store.snapshot(1200)).toEqual({});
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
