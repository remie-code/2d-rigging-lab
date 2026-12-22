import { bindSettingsWindow } from "../../../window-management/control-ipc";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => ({
  ipcMainHandle: vi.fn()
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: electronMocks.ipcMainHandle
  }
}));

import { modelMappingBridgeChannels } from "../../../../preload/model-mapping-bridge-channels";
import type {
  RuntimePlayerMappingActionResult
} from "../../../../preload/model-mapping-bridge-contract";
import { RuntimePlayerBodyFollowState } from "./body-follow-state";
import { RuntimePlayerLiveMappingState } from "./live-mapping-state";
import { createModelMappingRuntimeExportIdentity } from "./profiles/model-mapping-export-identity";
import type { ModelMappingProfileDocument } from "./profiles/model-mapping-profile-document";
import { ModelMappingProfileStore } from "./profiles/model-mapping-profile-store";
import {
  createModelMappingProfileTestParameter,
  createModelMappingProfileTestPayload
} from "./profiles/model-mapping-profile-test-fixtures.test-support";
import { registerModelMappingBridgeHandlers } from "./model-mapping-bridge-handlers";
import { createTemporaryDefaultInputProfile } from "../../../controllers/tracking/input-profiles/input-profile-defaults";
import type { InputProfile } from "../../../controllers/tracking/input-profiles/input-profile-document";
import type { TrackingObservationSource } from "../../../controllers/tracking/tracking-drive";
import type { RuntimePlayerLiveParameterBridgeRegistration } from "../../../live-parameter-bridge-handlers";
import type { RuntimePlayerWindowSet } from "../../../window-management/runtime-player-windows";

type IpcHandler = (event?: unknown, ...args: unknown[]) => unknown;

let handlers: Map<string, IpcHandler>;

beforeEach(() => {
  handlers = new Map();
  electronMocks.ipcMainHandle.mockReset();
  electronMocks.ipcMainHandle.mockImplementation(
    (channel: string, handler: IpcHandler) => {
      handlers.set(channel, handler);
    }
  );
});

describe("registerModelMappingBridgeHandlers", () => {
  it("keeps lip history across packets but clears it on toggle, loss of profile, reset and switch", async () => {
    const { bridge, readProfile, observe, live } = createFrameHarness();
    const parameters = [
      createModelMappingProfileTestParameter("open", "Mouth Open", "mouth.open", { min: 0, max: 1 }),
      createModelMappingProfileTestParameter("a", "Mouth Vowel A", "mouth.vowel.a", { min: 0, max: 1 })
    ];
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload({ parameters }));
    const profile = createTemporaryDefaultInputProfile();
    readProfile.mockResolvedValue(profile);
    const latest = () => vi.mocked(live.publishFrame).mock.lastCall![0].parameterValues;
    const publish = async (timestampMs: number) => {
      observe.mockReturnValue({ ...trackingSample(timestampMs), blendshapes: { jawOpen: 0.4 } });
      await bridge.publishLatestParameterFrame();
      return latest();
    };
    const first = await publish(0);
    expect(first.a).toBeGreaterThan(0);
    expect((await publish(50)).open).toBeGreaterThan(first.open!);
    await invokeHandler(modelMappingBridgeChannels.setVowelLipsyncEnabled, { enabled: false });
    expect(latest()).toEqual({ open: 0.5 });
    await invokeHandler(modelMappingBridgeChannels.setVowelLipsyncEnabled, { enabled: true });
    expect(latest()).toEqual(first);

    await publish(100);
    readProfile.mockResolvedValue(null);
    await bridge.publishLatestParameterFrame();
    readProfile.mockResolvedValue(profile);
    expect(await publish(150)).toEqual(first);
    await publish(200);
    bridge.clearLiveParameterFrame();
    expect(await publish(250)).toEqual(first);
    await publish(300);
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload({ parameters, packageId: "other" }));
    expect(await publish(350)).toEqual(first);
  });

  it("blocks every write after a failed read and leaves the original file intact", async () => {
    const userDataPath = await mkdtemp(path.join(os.tmpdir(), "motion-model-mapping-"));
    const profileStore = new ModelMappingProfileStore({ userDataPath });
    const payload = createModelMappingProfileTestPayload();
    const registration = registerModelMappingBridgeHandlers({
      windows: createFakeWindows(), mappingState: new RuntimePlayerLiveMappingState(), profileStore,
      inputState: createFakeInputState(), liveParameters: createFakeLiveParameters(), getActiveInputProfile: async () => null
    });
    const { profileFilePath } = await profileStore.loadProfile(payload);
    await mkdir(path.dirname(profileFilePath), { recursive: true });
    await writeFile(profileFilePath, "invalid JSON");
    const save = vi.spyOn(profileStore, "saveProfile");
    const current = await registration.setRuntimeExportPayload(payload);
    expect(current.profileStatus.kind).toBe("load-warning");
    for (const channel of [modelMappingBridgeChannels.regenerateAutoMapping,
      modelMappingBridgeChannels.resetToAutoMap,
      modelMappingBridgeChannels.retryProfileSave,
      modelMappingBridgeChannels.updateSlot,
      modelMappingBridgeChannels.setVowelLipsyncEnabled]) {
      await expect(Promise.resolve().then(() => invokeHandler(channel, current.runtimeExport))).rejects.toThrow("読み込めなかった");
    }
    await registration.flushPendingProfileSave();
    expect(save).not.toHaveBeenCalled();
    expect(await readFile(profileFilePath, "utf8")).toBe("invalid JSON");
  });

  it("retains unsaved changes after a failed pre-switch flush and retries on the same export", async () => {
    const userDataPath = await mkdtemp(path.join(os.tmpdir(), "motion-model-mapping-"));
    const profileStore = new ModelMappingProfileStore({ userDataPath });
    const payload = createModelMappingProfileTestPayload();
    const registration = registerModelMappingBridgeHandlers({
      windows: createFakeWindows(), mappingState: new RuntimePlayerLiveMappingState(), profileStore,
      inputState: createFakeInputState(), liveParameters: createFakeLiveParameters(), getActiveInputProfile: async () => null
    });
    const save = vi.spyOn(profileStore, "saveProfile").mockRejectedValueOnce(new Error("write failed"));
    await registration.setRuntimeExportPayload(payload);
    await invokeHandler(modelMappingBridgeChannels.updateSlot, { slotId: "body-z", smoothing: .25 });
    registration.setProfileWritesBlocked!(true);
    await expect(registration.flushPendingProfileSave()).rejects.toThrow("write failed");
    expect(invokeHandler(modelMappingBridgeChannels.getStatus)).toMatchObject({ profileStatus: { kind: "save-failed" } });
    registration.setProfileWritesBlocked!(false);
    expect(await invokeHandler(modelMappingBridgeChannels.retryProfileSave)).toMatchObject({ result: "ok" });
    expect(save).toHaveBeenCalledTimes(2);
    expect(invokeHandler(modelMappingBridgeChannels.getStatus)).toMatchObject({ profileStatus: { kind: "saved" } });
    expect((await profileStore.loadProfile(payload)).profile?.slots.find(slot => slot.slotId === "body-z")).toMatchObject({ smoothing: .25 });
  });

  it("restores only the selected slot", async () => {
    const { bridge } = createFrameHarness();
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload());
    await invokeHandler(modelMappingBridgeChannels.updateSlot, { slotId: "body-z", smoothing: .2, bodyPositionStrength: 1 });
    await invokeHandler(modelMappingBridgeChannels.updateSlot, { slotId: "body-x", smoothing: .3 });
    const result = await invokeHandler<Promise<RuntimePlayerMappingActionResult>>(modelMappingBridgeChannels.updateSlot,
      { slotId: "body-z", reset: true });
    expect(result.result).toBe("ok");
    expect(result.status.slots.find(s => s.slotId === "body-z")).toMatchObject({ smoothing: .75, bodyPositionStrength: .4 });
    expect(result.status.slots.find(s => s.slotId === "body-x")).toMatchObject({ smoothing: .3 });
  });

  it("requires the settings frame and rejects edits, resets and retries from a previous load", async () => {
    const { bridge } = createFrameHarness();
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload());
    const main = controlWindow.webContents;
    expect(() => handlers.get(modelMappingBridgeChannels.getStatus)!({ sender: main, senderFrame: main.mainFrame })).toThrow();
    const sender = settingsWindow.webContents;
    const event = { sender, senderFrame: sender.mainFrame };
    const status = handlers.get(modelMappingBridgeChannels.getStatus)!(event) as { runtimeExport: object };
    const stale = { ...status.runtimeExport, loadedAtIso: "previous" };
    for (const channel of [modelMappingBridgeChannels.regenerateAutoMapping,
      modelMappingBridgeChannels.resetToAutoMap,
      modelMappingBridgeChannels.retryProfileSave,
      modelMappingBridgeChannels.updateSlot,
      modelMappingBridgeChannels.setVowelLipsyncEnabled]) {
      const handler = handlers.get(channel)!;
      await expect(Promise.resolve().then(() => handler(event, stale, stale))).rejects.toThrow("モデル");
      bridge.setProfileWritesBlocked!(true);
      await expect(Promise.resolve().then(() => handler(event, status.runtimeExport, status.runtimeExport))).rejects.toThrow("切替中");
      bridge.setProfileWritesBlocked!(false);
    }
  });

  it("clears once across unconfigured packets, resumes immediately and clears on the next loss", async () => {
    const { bridge, readProfile, observe, live, smooth } = createFrameHarness();
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload());
    for (let i = 0; i < 120; ++i) {
      observe.mockReturnValue(trackingSample(i));
      await bridge.publishLatestParameterFrame();
    }
    expect(readProfile).toHaveBeenCalledTimes(120);
    expect(live.clear).toHaveBeenCalledOnce();
    expect(live.publishFrame).not.toHaveBeenCalled();
    expect(smooth).not.toHaveBeenCalled();

    const profile = createTemporaryDefaultInputProfile();
    readProfile.mockResolvedValue(profile);
    await bridge.publishLatestParameterFrame();
    await bridge.publishLatestParameterFrame();
    expect(live.publishFrame).toHaveBeenCalledTimes(2);
    expect(live.publishFrame).toHaveBeenLastCalledWith(expect.objectContaining({
      sequence: 2, sourceFrameTimestampMs: 119
    }));
    expect(smooth).toHaveBeenCalled();
    smooth.mockClear();
    readProfile.mockResolvedValue(null);
    await bridge.publishLatestParameterFrame();
    await bridge.publishLatestParameterFrame();
    expect(live.clear).toHaveBeenCalledTimes(2);
    expect(smooth).not.toHaveBeenCalled();
    readProfile.mockResolvedValue(profile);
    await bridge.publishLatestParameterFrame();
    expect(live.publishFrame).toHaveBeenLastCalledWith(expect.objectContaining({ sequence: 3 }));
  });

  it("starts a new clear interval on attach, same-model reload, replacement and detach", async () => {
    const { bridge, readProfile, observe, live } = createFrameHarness();
    const model = createModelMappingProfileTestPayload();
    const other = createModelMappingProfileTestPayload({ packageId: "other" });
    const repeat = async () => {
      await bridge.publishLatestParameterFrame();
      await bridge.publishLatestParameterFrame();
    };
    await repeat();
    expect(live.clear).toHaveBeenCalledOnce();
    observe.mockReturnValue(null);
    for (const payload of [model, model, other]) {
      await bridge.setRuntimeExportPayload(payload);
      await repeat();
    }
    expect(readProfile).not.toHaveBeenCalled();
    expect(live.clear).toHaveBeenCalledTimes(4);
    observe.mockReturnValue(trackingSample(2));
    await repeat();
    expect(readProfile).toHaveBeenCalledTimes(2);
    expect(live.clear).toHaveBeenCalledTimes(4);
    bridge.clearRuntimeExport();
    await repeat();
    expect(live.clear).toHaveBeenCalledTimes(5);
    expect(live.publishFrame).not.toHaveBeenCalled();
  });

  it("always sends explicit resets and discards the profile read they interrupt", async () => {
    const { bridge, readProfile, live, smooth } = createFrameHarness();
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload());
    await bridge.publishLatestParameterFrame();
    let complete!: (profile: InputProfile) => void;
    readProfile.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const pending = bridge.publishLatestParameterFrame();
    bridge.clearLiveParameterFrame();
    bridge.clearLiveParameterFrame();
    complete(createTemporaryDefaultInputProfile());
    await pending;
    expect(live.clear).toHaveBeenCalledTimes(3);
    await bridge.publishLatestParameterFrame();
    await bridge.publishLatestParameterFrame();
    expect(live.clear).toHaveBeenCalledTimes(4);
    expect(live.publishFrame).not.toHaveBeenCalled();
    expect(smooth).not.toHaveBeenCalled();
  });

  it.each([true, false])("ignores late reads when the newer profile is available: %s", async available => {
    const { bridge, readProfile, live } = createFrameHarness();
    const profile = createTemporaryDefaultInputProfile();
    await bridge.setRuntimeExportPayload(createModelMappingProfileTestPayload());
    let complete!: (profile: InputProfile | null) => void;
    readProfile.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }))
      .mockResolvedValueOnce(available ? profile : null);
    const pending = bridge.publishLatestParameterFrame();
    await bridge.publishLatestParameterFrame();
    complete(available ? null : profile);
    await pending;
    expect(live.clear).toHaveBeenCalledTimes(available ? 0 : 1);
    expect(live.publishFrame).toHaveBeenCalledTimes(available ? 1 : 0);
    await bridge.publishLatestParameterFrame();
    expect(live.clear).toHaveBeenCalledOnce();
  });

  it("retries an automatic clear that failed before delivery", async () => {
    const { bridge, live } = createFrameHarness();
    vi.mocked(live.clear).mockImplementationOnce(() => { throw new Error("delivery"); });
    await expect(bridge.publishLatestParameterFrame()).rejects.toThrow("delivery");
    await bridge.publishLatestParameterFrame();
    await bridge.publishLatestParameterFrame();
    expect(live.clear).toHaveBeenCalledTimes(2);
  });

  it.each(["detach", "replace"])("discards delayed mapping profile loads after %s", async change => {
    const mappingState = new RuntimePlayerLiveMappingState();
    const profileStore = new ModelMappingProfileStore({ userDataPath: "unused" });
    const old = createModelMappingProfileTestPayload({ packageId: "old" });
    const fresh = createModelMappingProfileTestPayload({ packageId: "fresh" });
    let resume!: () => void;
    const delay = new Promise<void>(resolve => { resume = resolve; });
    vi.spyOn(profileStore, "loadProfile").mockImplementation(async payload => {
      if (payload === old) await delay;
      return {
        identity: createModelMappingRuntimeExportIdentity(payload),
        profileFilePath: "unused", profile: null, state: "missing", warningMessages: []
      };
    });
    const registration = registerModelMappingBridgeHandlers({
      windows: createFakeWindows(),
      inputState: createFakeInputState(),
      mappingState,
      profileStore,
      liveParameters: createFakeLiveParameters(),
      getActiveInputProfile: async () => null
    });
    const pending = registration.setRuntimeExportPayload(old);
    if (change === "detach") registration.clearRuntimeExport();
    else await registration.setRuntimeExportPayload(fresh);
    resume();
    await pending;
    expect(mappingState.getRuntimeExportPayload()).toBe(change === "detach" ? null : fresh);
  });

  it("resetToAutoMap regenerates mapping, resets Body Follow, and saves defaults immediately", async () => {
    const userDataPath = await mkdtemp(
      path.join(os.tmpdir(), "runtime-player-model-mapping-bridge-")
    );
    const payload = createModelMappingProfileTestPayload();
    const mappingState = new RuntimePlayerLiveMappingState();
    const bodyFollowState = new CountingBodyFollowState();
    const profileStore = new ModelMappingProfileStore({ userDataPath });
    const registration = registerModelMappingBridgeHandlers({
      windows: createFakeWindows(),
      inputState: createFakeInputState(),
      mappingState,
      bodyFollowState,
      profileStore,
      liveParameters: createFakeLiveParameters(),
      getActiveInputProfile: async () => null
    });
    await registration.setRuntimeExportPayload(payload);
    mappingState.updateSlot({
      slotId: "body-z",
      bodyRotationStrength: 1.2,
      bodyPositionStrength: 0.1,
      smoothing: 0.2
    });
    bodyFollowState.apply({
      slotId: "body-z",
      targetValue: 7,
      smoothing: 0.75
    });

    const result = await invokeHandler<Promise<RuntimePlayerMappingActionResult>>(
      modelMappingBridgeChannels.resetToAutoMap
    );

    const identity = createModelMappingRuntimeExportIdentity(payload);
    const savedProfile = JSON.parse(
      await readFile(profileStore.getProfileFilePath(identity), "utf8")
    ) as ModelMappingProfileDocument;
    const savedBodyZ = savedProfile.slots.find((slot) =>
      slot.slotId === "body-z"
    );

    expect(result).toMatchObject({
      result: "ok",
      message: "Reset to Auto Map saved.",
      status: {
        profileStatus: {
          kind: "saved"
        }
      }
    });
    expect(bodyFollowState.resetCalls).toBe(1);
    expect(savedBodyZ).toMatchObject({
      bodyRotationStrength: 0.25,
      bodyPositionStrength: 0.4,
      smoothing: 0.75
    });
  });
});

function trackingSample(timestampMs: number) {
  return { timestampMs, blendshapes: {}, head: { rotationEulerDeg: { x: 0, y: -15, z: 0 } } };
}

function createFrameHarness() {
  const live = createFakeLiveParameters();
  const bodyFollowState = new RuntimePlayerBodyFollowState();
  const smooth = vi.spyOn(bodyFollowState, "apply");
  const observe = vi.fn<TrackingObservationSource["getLatestTrackingFrame"]>()
    .mockReturnValue(trackingSample(1));
  const readProfile = vi.fn<() => Promise<InputProfile | null>>().mockResolvedValue(null);
  const bridge = registerModelMappingBridgeHandlers({
    windows: createFakeWindows(),
    inputState: { getLatestTrackingFrame: observe, getSessionNeutral: () => null },
    mappingState: new RuntimePlayerLiveMappingState(),
    liveParameters: live,
    bodyFollowState,
    getActiveInputProfile: readProfile
  });
  return { bridge, readProfile, observe, live, smooth };
}

class CountingBodyFollowState extends RuntimePlayerBodyFollowState {
  resetCalls = 0;

  override reset(): void {
    this.resetCalls += 1;
    super.reset();
  }
}

function invokeHandler<TResult>(
  channel: string,
  ...args: unknown[]
): TResult {
  const handler = handlers.get(channel);
  expect(handler).toBeTypeOf("function");
  const sender = settingsWindow.webContents;
  const event = { sender, senderFrame: sender.mainFrame };
  if (channel !== modelMappingBridgeChannels.getStatus) {
    const status = handlers.get(modelMappingBridgeChannels.getStatus)!(event) as { runtimeExport: unknown };
    args.push(status.runtimeExport);
  }
  return handler?.(event, ...args) as TResult;
}

let controlWindow: ReturnType<typeof createFakeWindow>;
let settingsWindow: ReturnType<typeof createFakeWindow>;

function createFakeWindows(): RuntimePlayerWindowSet {
  controlWindow = createFakeWindow();
  settingsWindow = createFakeWindow();
  bindSettingsWindow(controlWindow as unknown as RuntimePlayerWindowSet["controlWindow"],
    settingsWindow as unknown as RuntimePlayerWindowSet["controlWindow"]);
  return {
    controlWindow: controlWindow as unknown as RuntimePlayerWindowSet["controlWindow"],
    stageWindow: createFakeWindow() as unknown as RuntimePlayerWindowSet["stageWindow"]
  };
}

function createFakeWindow() {
  return {
    webContents: {
      mainFrame: {},
      isDestroyed: vi.fn(() => false),
      send: vi.fn()
    },
    isDestroyed: vi.fn(() => false)
  };
}

function createFakeInputState(): TrackingObservationSource {
  return {
    getLatestTrackingFrame: vi.fn(() => null),
    getSessionNeutral: vi.fn(() => null)
  };
}

function createFakeLiveParameters(): RuntimePlayerLiveParameterBridgeRegistration {
  return {
    publishFrame: vi.fn(),
    clear: vi.fn(),
    getLatestFrame: vi.fn(() => null)
  } as unknown as RuntimePlayerLiveParameterBridgeRegistration;
}
