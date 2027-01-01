import { EventEmitter } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  registerInputBridgeHandlers,
  type RuntimePlayerInputReceiverFactory
} from "../main/controllers/tracking/input-bridge-handlers";
import { createTemporaryDefaultInputProfile } from "../main/controllers/tracking/input-profiles/input-profile-defaults";
import { InputProfileCalibrationSession } from "../main/controllers/tracking/input-profiles/input-profile-calibration-session";
import { InputProfileStore } from "../main/controllers/tracking/input-profiles/input-profile-store";
import { RuntimePlayerInputSessionState } from "../main/controllers/tracking/input-session-state";
import { CalibrationStore } from "../main/controllers/tracking/three-d/calibration-store";
import { composeRuntimePlayerInputSubsystem } from "../main/role-composition/input-subsystem";
import { bindSettingsWindow } from "../main/window-management/control-ipc";
import type { ThreeDInputSample } from "../main/stage/three-d/three-d-runtime";
import type { RuntimePlayerInputProfileStatus } from "./input-profile-bridge-contract";
import { inputProfileBridgeChannels as profileChannels } from "./input-profile-bridge-channels";
import { installRuntimePlayerBridge } from "./runtime-player-bridge";
import type { RuntimePlayerApi } from "./runtime-player-bridge-contract";

const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcMain: { handle: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }
}));
vi.mock("electron", () => electron);

// Exercise the public preload API, real main-process handlers and profile store.
// Only Electron, the external UDP source, and the 2D mapping output are doubles.
async function connect(userDataPath: string) {
  const events = new EventEmitter();
  electron.ipcMain.handle.mockClear();
  electron.ipcRenderer.invoke.mockImplementation(async (channel, request) => {
    const handlers = electron.ipcMain.handle.mock.calls.filter(([key]) => key === channel);
    expect(handlers).toHaveLength(1);
    const sender = settingsWindow.webContents;
    return handlers[0]![1]({ sender, senderFrame: sender.mainFrame }, request);
  });
  electron.ipcRenderer.on.mockImplementation(events.on.bind(events));
  electron.ipcRenderer.removeListener.mockImplementation(events.removeListener.bind(events));
  const controlWindow = {
    isDestroyed: () => false,
    webContents: { mainFrame: {}, isDestroyed: () => false, send: vi.fn() }
  };
  const settingsWindow = {
    isDestroyed: () => false,
    webContents: {
      mainFrame: {},
      isDestroyed: () => false,
      send: (channel: string, status: unknown) => events.emit(channel, {}, structuredClone(status))
    }
  };
  bindSettingsWindow(controlWindow as never, settingsWindow as never);
  let receive!: Parameters<RuntimePlayerInputReceiverFactory>[0]["handlers"]["onMessage"];
  const createReceiver = vi.fn<RuntimePlayerInputReceiverFactory>(({ handlers }) => {
    receive = handlers.onMessage;
    return { start: async () => handlers.onListening(), stop: async () => {} };
  });
  const state = new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] });
  const subsystem = composeRuntimePlayerInputSubsystem("trackingHost", {
    windows: { controlWindow } as never,
    userDataPath,
    liveMappingState: {} as never,
    bodyFollowState: { reset() {} } as never,
    vowelLipsyncState: { reset() {} } as never,
    modelMappingProfileStore: {} as never,
    liveParameters: {} as never,
    resetStageMotion() {},
    requestStageMotionRepublish() {},
    registerInputBridgeHandlers: input => registerInputBridgeHandlers({ ...input, state, createReceiver }),
    registerModelMappingBridgeHandlers: () => ({
      clearLiveParameterFrame() {}, async publishLatestParameterFrame() {}
    }) as never
  });
  installRuntimePlayerBridge();
  const api: RuntimePlayerApi = electron.contextBridge.exposeInMainWorld.mock.calls.at(-1)![1];
  const changes: RuntimePlayerInputProfileStatus[] = [];
  const unsubscribe = api.inputProfile.onStatusChanged(status => changes.push(status));
  await api.input.connect({ receivePort: 51025 });
  if (subsystem.threeDInput.source !== "tracking") throw new Error("Expected a tracking input");
  const tracking = subsystem.threeDInput;
  const samples: ThreeDInputSample[] = [];
  let release = () => {};
  function bind() {
    release = tracking.bind({ sendInput: sample => samples.push(sample), discardPendingInput() {} });
    return release;
  }
  const weights = "jawOpen-25|mouthFunnel-0|mouthPucker-0|mouthClose-0|" +
    ["eyeBlink", "mouthSmile", "mouthStretch", "mouthLowerDown", "mouthUpperUp"]
      .map(name => name + "_L-0|" + name + "_R-0|").join("");
  function frame(x = 1, tracked = true, y = 2) {
    const raw = "trackingStatus-" + Number(tracked) + "|" + weights +
      "=head#" + x + "," + y + ",3,0,0,0|leftEye#-5,2,1|rightEye#6,3,2|";
    receive(raw, { address: "127.0.0.1", port: 51026 });
  }
  function calibrate(x: number) {
    frame(x);
    const pending = api.inputProfile.lookForward();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(90);
      frame(x);
    }
    return pending;
  }
  async function close() {
    unsubscribe();
    release();
    await api.input.disconnect();
  }
  async function fromControl(channel: string, request?: unknown) {
    const handler = electron.ipcMain.handle.mock.calls.find(([name]) => name === channel)![1];
    const sender = controlWindow.webContents;
    return handler({ sender, senderFrame: sender.mainFrame }, request);
  }
  return { profile: api.inputProfile, createReceiver, bind, changes, samples, frame, calibrate, unsubscribe, close, fromControl };
}

describe("inputProfile preload with a Stage binding", () => {
  let userDataPath: string;
  let host: Awaited<ReturnType<typeof connect>>;
  beforeEach(async () => {
    vi.useFakeTimers();
    userDataPath = await mkdtemp(join(tmpdir(), "input-profile-ipc-"));
    const store = new InputProfileStore({ userDataPath });
    for (const profileId of ["third", "second", "first"]) {
      await store.saveProfile({ ...createTemporaryDefaultInputProfile(), profileId, displayName: profileId });
    }
    host = await connect(userDataPath);
  });
  afterEach(async () => {
    await host.close();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(userDataPath, { recursive: true, force: true });
  });

  async function waitForChange(expected: Partial<NonNullable<RuntimePlayerInputProfileStatus["threeDCalibration"]>>) {
    await vi.waitFor(() => expect(host.changes.at(-1)?.threeDCalibration).toMatchObject(expected));
    expect((await host.profile.getStatus()).threeDCalibration).toMatchObject(expected);
  }

  it("allows reading and alignment from the small window but reserves profile edits for settings", async () => {
    host.frame();
    const status = await host.fromControl(profileChannels.getStatus);
    const result = await host.fromControl(profileChannels.lookForward, { kind: "2d", profileId: status.activeProfileId });
    expect(result.result).toBe("ok");
    for (const channel of [profileChannels.setActiveProfile, profileChannels.useTemporaryDefaults,
      profileChannels.startCalibration, profileChannels.cancelCalibration, profileChannels.recordCalibrationSample,
      profileChannels.advanceCalibrationPrompt, profileChannels.finishCalibration]) {
      await expect(host.fromControl(channel, { profileId: "second" })).rejects.toThrow();
    }
    expect((await host.profile.getStatus()).activeProfileId).toBe(status.activeProfileId);
    expect((await host.profile.startCalibration({ mode: "full" })).result).toBe("ok");
    expect((await host.profile.cancelCalibration()).result).toBe("ok");
  });

  it("does not apply 2D controls to a bound 3D model or to a replacement session", async () => {
    const { profile } = host;
    const first = await profile.startCalibration({ mode: "full", profileId: "first" });
    const request = { sessionId: first.status.calibration!.sessionId };
    const release = host.bind();
    await waitForChange({ profileId: "first", phase: "uncalibrated" });
    const actions = [profile.recordCalibrationSample, profile.advanceCalibrationPrompt,
      profile.finishCalibration, profile.cancelCalibration];
    expect(await profile.startCalibration({ mode: "full" })).toMatchObject({ superseded: true });
    for (const action of actions) expect(await action(request)).toMatchObject({ superseded: true });
    release();
    const fresh = (await profile.startCalibration({ mode: "full", profileId: "first" })).status.calibration!;
    expect(fresh.sessionId).not.toBe(request.sessionId);
    for (const action of actions) expect(await action(request)).toMatchObject({ superseded: true });
    expect((await profile.getStatus()).calibration).toEqual(fresh);
    expect((await profile.cancelCalibration({ sessionId: fresh.sessionId })).result).toBe("ok");
  });

  it("invalidates the old partial calibration before it can reselect its former profile", async () => {
    const { profile } = host;
    const first = await profile.startCalibration({ profileId: "first", mode: "section", section: "head-position-left-right" });
    expect(first.status.calibration?.targetProfileId).toBe("first");
    const request = { sessionId: first.status.calibration!.sessionId };
    const save = vi.spyOn(InputProfileCalibrationSession.prototype, "createUpdatedProfile");
    const selection = profile.setActiveProfile({ profileId: "second" });
    expect(await profile.finishCalibration(request)).toMatchObject({ superseded: true });
    expect((await selection).result).toBe("ok");
    expect(await profile.getStatus()).toMatchObject({ activeProfileId: "second", calibration: null });
    expect(await profile.finishCalibration(request)).toMatchObject({ superseded: true });
    expect(await profile.startCalibration({ profileId: "first", mode: "full" })).toMatchObject({ superseded: true });
    expect(save).not.toHaveBeenCalled();
    expect((await new InputProfileStore({ userDataPath }).getSnapshot()).document.activeProfileId).toBe("second");
  });

  it("distinguishes a rejected movement from an accepted sample that needs more repetitions", async () => {
    const { profile } = host;
    const started = await profile.startCalibration({ mode: "full" });
    const request = { sessionId: started.status.calibration!.sessionId };
    host.frame();
    expect((await profile.recordCalibrationSample(request)).result).toBe("ok");
    expect((await profile.advanceCalibrationPrompt(request)).result).toBe("ok");
    const rejected = await profile.recordCalibrationSample(request);
    expect(rejected.result).toBe("validation-error");
    expect(rejected.status.calibration?.currentPrompt).toMatchObject({ rejection: "insufficient-movement", sampleCount: 0 });
    host.frame(1, true, 28);
    const accepted = await profile.recordCalibrationSample(request);
    expect(accepted.result).toBe("ok");
    expect(accepted.status.calibration?.currentPrompt).toMatchObject({ status: "needs-more", sampleCount: 1 });
    expect(accepted.status.calibration?.currentPrompt?.rejection).toBeUndefined();
  });

  it("rejects stale alignment requests across kind, binding generation or profile changes", async () => {
    const two = { kind: "2d", profileId: "first" } as const;
    host.frame();
    expect((await host.profile.lookForward(two)).result).toBe("ok");
    const before = (await host.profile.getStatus()).sessionNeutral;
    const unbind = host.bind();
    await waitForChange({ profileId: "first", phase: "uncalibrated" });
    const { generation } = (await host.profile.getStatus()).threeDCalibration!;
    const three = { kind: "3d", profileId: "first", generation } as const;
    host.frame(11);
    for (const request of [two, { ...three, generation: generation - 1 }, { ...three, profileId: "second" }]) {
      expect(await host.profile.lookForward(request)).toMatchObject({ superseded: true, result: "unavailable" });
    }
    expect((await host.profile.getStatus()).threeDCalibration?.phase).toBe("uncalibrated");
    unbind();
    host.frame(22);
    expect((await host.profile.lookForward(three)).superseded).toBe(true);
    await host.profile.setActiveProfile({ profileId: "second" });
    expect((await host.profile.lookForward(two)).superseded).toBe(true);
    expect((await host.profile.getStatus()).sessionNeutral).toEqual(before);
    expect((await host.profile.lookForward()).result).toBe("ok");
  });

  async function delay2DSave() {
    const { profile } = host;
    const started = await profile.startCalibration({ mode: "full", displayName: "Older 2D" });
    expect(started.result).toBe("ok");
    vi.spyOn(InputProfileCalibrationSession.prototype, "createProfile").mockReturnValue({
      ...createTemporaryDefaultInputProfile(), profileId: "second", displayName: "Older 2D"
    });
    let release!: (fail?: boolean) => void;
    const gate = new Promise<boolean>(resolve => { release = (fail = false) => resolve(fail); });
    const original = InputProfileStore.prototype.saveProfile;
    const write = vi.spyOn(InputProfileStore.prototype, "saveProfile").mockImplementationOnce(
      async function (this: InputProfileStore, ...args) {
        if (await gate) throw new Error("Delayed write failed");
        return original.apply(this, args);
      }
    );
    const pending = profile.finishCalibration({ displayName: "Older 2D" });
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
    return { pending, release, session: started.status.calibration!.sessionId };
  }

  it.each([false, true])("keeps temporary 3D defaults after an old 2D write (rejected: %s)", async fail => {
    const old = await delay2DSave();
    host.bind();
    await waitForChange({ profileId: "first", phase: "uncalibrated" });
    const temporary = await host.profile.useTemporaryDefaults();
    expect(temporary.status.threeDCalibration?.profileId).toBeNull();
    const count = host.changes.length;
    old.release(fail);
    const result = await old.pending;
    expect(await host.profile.getStatus()).toMatchObject({
      profileMode: "temporary-defaults", temporaryDefaultsActive: true, threeDCalibration: { profileId: null }
    });
    expect(host.changes.slice(count).every(status => status.threeDCalibration?.profileId === null)).toBe(true);
    expect(result).toMatchObject({ superseded: true, status: { profileMode: "temporary-defaults" } });
    const store = new InputProfileStore({ userDataPath });
    expect((await store.getSnapshot()).document.activeProfileId).toBe("first");
    expect(await readdir(join(userDataPath, "input-profiles", "ifacialmocap"))).toEqual(["profiles.json"]);
  });

  it("serializes an explicit saved profile choice after the previous 2D write", async () => {
    const old = await delay2DSave();
    host.bind();
    await waitForChange({ profileId: "first", phase: "uncalibrated" });
    const selected = host.profile.setActiveProfile({ profileId: "third" });
    old.release();
    expect(await old.pending).toMatchObject({ superseded: true });
    expect((await selected).result).toBe("ok");
    await waitForChange({ profileId: "third" });
    expect((await host.profile.getStatus()).activeProfileId).toBe("third");
    const stored = await new InputProfileStore({ userDataPath }).getSnapshot();
    expect(stored.document.activeProfileId).toBe("third");
    expect(stored.document.profiles.find(item => item.profileId === "second")?.displayName).toBe("second");
  });

  it("does not reactivate the stale profile if a later explicit choice fails", async () => {
    const old = await delay2DSave();
    host.bind();
    await waitForChange({ profileId: "first", phase: "uncalibrated" });
    const current = host.profile.setActiveProfile({ profileId: "missing" });
    old.release();
    expect(await old.pending).toMatchObject({ superseded: true });
    const result = await current;
    expect(result.superseded).toBeUndefined();
    expect(result).toMatchObject({ result: "unavailable", status: { activeProfileId: "first" } });
    await waitForChange({ profileId: "first" });
    expect((await new InputProfileStore({ userDataPath }).getSnapshot()).document.activeProfileId).toBe("first");
  });

  it("preserves a newer 2D calibration when a previous finish returns", async () => {
    const old = await delay2DSave();
    vi.advanceTimersByTime(1);
    const newer = await host.profile.startCalibration({ mode: "full", displayName: "Current 2D" });
    expect(newer.status.calibration!.sessionId).not.toBe(old.session);
    old.release();
    const result = await old.pending;
    expect((await host.profile.getStatus()).calibration).toEqual(newer.status.calibration);
    expect(result.superseded).toBe(true);
  });

  it("retains the current calibration for retry when its own save fails", async () => {
    const old = await delay2DSave();
    old.release(true);
    const result = await old.pending;
    expect(result.result).toBe("unavailable");
    expect(result.superseded).toBeUndefined();
    expect(result.status.calibration?.sessionId).toBe(old.session);
    expect((await host.profile.finishCalibration({ displayName: "Retry" })).result).toBe("ok");
    expect((await host.profile.getStatus()).calibration).toBeNull();
  });

  it("publishes transitions through the existing subscription and clears the status on detach", async () => {
    const { profile, changes, frame } = host;
    expect((await profile.getStatus()).threeDCalibration).toBeUndefined();
    const release = host.bind();
    await waitForChange({ phase: "uncalibrated", profileId: "first", tracking: "offline", canLookForward: false });
    frame();
    await waitForChange({ tracking: "tracked", canLookForward: true });
    const count = changes.length;
    for (let i = 0; i < 100; i++) {
      frame();
      await vi.advanceTimersByTimeAsync(16);
    }
    expect(changes).toHaveLength(count);
    frame(1, false);
    await waitForChange({ tracking: "untracked", canLookForward: false });
    await vi.advanceTimersByTimeAsync(300);
    await waitForChange({ tracking: "offline", canLookForward: false });
    frame();
    await waitForChange({ tracking: "tracked" });
    release();
    await vi.waitFor(() => expect(changes.at(-1)?.threeDCalibration).toBeUndefined());
    expect((await profile.getStatus()).threeDCalibration).toBeUndefined();
    host.unsubscribe();
    const detached = changes.length;
    await profile.lookForward();
    expect(changes).toHaveLength(detached);
    expect(host.createReceiver).toHaveBeenCalledOnce();
  });

  it.each([148.8, 150, 151])("uses receive time across a %s ms main-process stall", async gap => {
    host.bind();
    await waitForChange({ phase: "uncalibrated" });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    host.frame();
    const capture = host.profile.lookForward();
    // The socket and timer callbacks are both delayed. Drain the queued packets
    // first, keeping sender cadence fixed at 16 ms and dropping no samples.
    for (let due = 0; due <= 832; due += 16) {
      now = due <= 320 ? due : Math.max(due, 320 + gap);
      host.frame();
    }
    expect(host.samples).toHaveLength(54);
    const result = await capture;
    if (gap <= 150) {
      expect(result).toMatchObject({ result: "ok", status: { threeDCalibration: { phase: "ready", valid: true } } });
    } else {
      expect(result).toMatchObject({
        result: "unavailable", status: { threeDCalibration: { phase: "failed", valid: false, canLookForward: true } }
      });
      expect(result.message).toContain("入力が途切れた");
    }
  });

  it("reports failure and retry, preserves a good reference and restores the saved profile after restart", async () => {
    host.bind();
    await waitForChange({ phase: "uncalibrated" });
    host.frame();
    const failed = host.profile.lookForward();
    expect((await host.profile.getStatus()).threeDCalibration).toMatchObject({
      phase: "calibrating", canLookForward: false
    });
    host.frame(1, false);
    expect(await failed).toMatchObject({
      result: "unavailable", status: { threeDCalibration: { phase: "failed", valid: false } }
    });
    host.frame();
    await waitForChange({ phase: "failed", canLookForward: true });
    const result = await host.calibrate(3);
    expect(result).toMatchObject({ result: "ok", status: { threeDCalibration: { phase: "ready", valid: true } } });
    const retry = host.profile.lookForward();
    host.frame(1);
    host.frame(22);
    expect(await retry).toMatchObject({
      result: "unavailable",
      status: { threeDCalibration: { phase: "failed", valid: true, revision: result.status.threeDCalibration!.revision } }
    });
    await host.profile.setActiveProfile({ profileId: "second" });
    await waitForChange({ profileId: "second", valid: false });
    await host.profile.setActiveProfile({ profileId: "first" });
    await waitForChange({ phase: "ready", profileId: "first", valid: true });
    await host.profile.useTemporaryDefaults();
    await waitForChange({ profileId: null, valid: false });
    expect((await host.calibrate(7)).result).toBe("ok");
    await host.close();
    host = await connect(userDataPath);
    host.bind();
    await waitForChange({ phase: "ready", profileId: "first", valid: true });
    host.frame();
    expect(host.samples.at(-1)?.calibration.headDeg.x).toBe(3);
  });

  it("does not let an older selection or its calibration replace session defaults", async () => {
    host.bind();
    await waitForChange({ phase: "uncalibrated", profileId: "first" });
    host.frame();
    const capture = host.profile.lookForward();
    const select = host.profile.setActiveProfile({ profileId: "second" });
    const temporary = host.profile.useTemporaryDefaults();
    expect(await select).toMatchObject({ superseded: true });
    expect(await temporary).toMatchObject({ result: "ok", status: { temporaryDefaultsActive: true } });
    expect(await capture).toMatchObject({ superseded: true });
    await waitForChange({ profileId: null, valid: false, phase: "uncalibrated" });
    expect((await host.calibrate(4)).result).toBe("ok");
    expect(await readdir(userDataPath)).toEqual(["input-profiles"]);
  });

  it("ignores a late save and an obsolete release when the child changes", async () => {
    const releaseOld = host.bind();
    await waitForChange({ phase: "uncalibrated" });
    const saved = await host.calibrate(2);
    const previous = saved.status.threeDCalibration!.generation;
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const original = CalibrationStore.prototype.save;
    const save = vi.spyOn(CalibrationStore.prototype, "save").mockImplementationOnce(
      async function (this: CalibrationStore, ...args) {
        await gate;
        return original.apply(this, args);
      }
    );
    const obsolete = host.calibrate(8);
    expect(save).toHaveBeenCalledOnce();
    host.bind();
    releaseOld();
    resume();
    await save.mock.results[0]!.value;
    expect(await obsolete).toMatchObject({ superseded: true });
    await waitForChange({ phase: "ready", valid: true });
    expect(host.changes.at(-1)!.threeDCalibration!.generation).toBeGreaterThan(previous);
    host.frame();
    expect(host.samples.at(-1)?.calibration.headDeg.x).toBe(2);
    const dir = join(userDataPath, "three-d-calibration");
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(JSON.parse(await readFile(join(dir, files[0]!), "utf8")).pose.headDeg.x).toBe(2);
  });

  it("keeps a damaged calibration intact and lets the user switch to session defaults", async () => {
    host.bind();
    await waitForChange({ phase: "uncalibrated" });
    expect((await host.calibrate(3)).result).toBe("ok");
    await host.profile.useTemporaryDefaults();
    const dir = join(userDataPath, "three-d-calibration");
    const file = join(dir, (await readdir(dir))[0]!);
    await writeFile(file, "{");
    await host.profile.setActiveProfile({ profileId: "first" });
    await waitForChange({ phase: "read-failed", valid: false, canLookForward: false });
    host.frame();
    expect((await host.profile.lookForward()).result).toBe("unavailable");
    expect(await readFile(file, "utf8")).toBe("{");
    await host.profile.useTemporaryDefaults();
    await waitForChange({ phase: "uncalibrated", profileId: null });
    expect((await host.calibrate(2)).result).toBe("ok");
  });
});
