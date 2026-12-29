import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { ipcMain } from "electron";
import { expect, it, vi } from "vitest";
import { handTrackingBridgeChannels as hands } from "../../../apps/runtime-player/src/preload/hand-tracking-bridge-channels";
import { inputBridgeChannels as face } from "../../../apps/runtime-player/src/preload/input-bridge-channels";
import { createHandNative } from "../../../apps/runtime-player/src/main/controllers/tracking/hand-native";
import { registerInputBridgeHandlers } from "../../../apps/runtime-player/src/main/controllers/tracking/input-bridge-handlers";
import { RuntimePlayerInputSessionState } from "../../../apps/runtime-player/src/main/controllers/tracking/input-session-state";
import { RuntimePlayerVowelLipsyncState } from "../../../apps/runtime-player/src/main/controllers/tracking/vowel-lipsync-estimator";
import { registerLiveParameterBridgeHandlers } from "../../../apps/runtime-player/src/main/live-parameter-bridge-handlers";
import { RuntimePlayerBodyFollowState } from "../../../apps/runtime-player/src/main/models/two-d/mapping/body-follow-state";
import { RuntimePlayerLiveMappingState } from "../../../apps/runtime-player/src/main/models/two-d/mapping/live-mapping-state";
import { ModelMappingProfileStore } from "../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-profile-store";
import { createModelMappingProfileTestPayload as fixture } from "../../../apps/runtime-player/src/main/models/two-d/mapping/profiles/model-mapping-profile-test-fixtures.test-support";
import { composeRuntimePlayerInputSubsystem as compose } from "../../../apps/runtime-player/src/main/role-composition/input-subsystem";
import { bindSettingsWindow } from "../../../apps/runtime-player/src/main/window-management/control-ipc";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

function mockNative() {
  const run = process.env.W3_D_RUN!;
  expect(run).toMatch(/^[a-f0-9]{32}$/);
  const folder = join("C:/workspace/remie/private/hand-tracking/product/D", run);
  const camera = join(folder, "rtmw-camera.exe");
  expect(realpathSync(camera)).toBe(camera);
  expect(createHash("sha256").update(readFileSync(camera)).digest("hex")).toBe(process.env.W3_D_MOCK_SHA);
  process.env.RUNTIME_PLAYER_HAND_DIR = folder;
  process.env.RUNTIME_PLAYER_HAND_MODEL = join(folder, "dummy.onnx");
  const native = createHandNative({ packaged: false, resourcesPath: folder });
  return { ...native, start: vi.fn(native.start), list: vi.fn(native.list) };
}

function mockWindow() {
  return { isDestroyed: () => false, webContents: { mainFrame: {}, isDestroyed: () => false, send: vi.fn() } };
}

it("keeps the autonomous heart and face receiver live through 2D/3D changes and a busy hand camera", async () => {
  const native = mockNative();
  const path = mkdtempSync(join(process.env.W3_D_CACHE!, "slots-"));
  const windows = { controlWindow: mockWindow(), stageWindow: mockWindow() } as never;
  const settings = mockWindow();
  bindSettingsWindow(windows.controlWindow, settings as never);
  const state = new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] });
  let receive: (frame: string, remote: {address: string; port: number}) => void;
  const stop = vi.fn(async () => {});
  const createReceiver = vi.fn(({ handlers }) => {
    receive = handlers.onMessage;
    return { start: async () => handlers.onListening(), stop };
  });
  const getNative = vi.fn(() => native);
  const userDataPath = join(path, "tracking");
  const liveParameters = registerLiveParameterBridgeHandlers({ windows });
  const deps = {
    userDataPath, windows, liveParameters,
    modelMappingProfileStore: new ModelMappingProfileStore({ userDataPath }),
    bodyFollowState: new RuntimePlayerBodyFollowState(),
    liveMappingState: new RuntimePlayerLiveMappingState(),
    vowelLipsyncState: new RuntimePlayerVowelLipsyncState(),
    resetStageMotion() {}, requestStageMotionRepublish() {},
    createHandNative: getNative,
    registerInputBridgeHandlers: input => registerInputBridgeHandlers({ ...input, state, createReceiver })
  };
  const publishFrame = vi.fn();
  const companion = compose("autonomousHost", {
    ...deps, userDataPath: join(path, "companion"), liveParameters: { publishFrame } as never
  });
  expect(getNative).not.toHaveBeenCalled();
  expect(companion.threeDTracking).toBeUndefined();
  expect(companion.usesTrackingInput).toBe(false);
  const host = compose("trackingHost", deps);
  const invoke = async (channel: string, ...args: unknown[]) => {
    const calls = vi.mocked(ipcMain.handle).mock.calls.filter(([key]) => key === channel);
    expect(calls).toHaveLength(1);
    const sender = settings.webContents;
    return calls[0]![1]({ sender, senderFrame: sender.mainFrame } as never, ...args);
  };
  const cameraId = "synthetic-camera";
  const submit = vi.fn(() => true);
  const channel = { begin: vi.fn(() => true), stop: vi.fn(() => true), submit };
  const stage = { hand: channel, sendInput: vi.fn(), discardPendingInput() {} };
  const bind = () => host.threeDTracking!.bind(stage);
  const status = () => invoke(hands.getStatus);
  const stream = async (next: string) => vi.waitFor(async () => {
    expect((await status()).state).toBe(next);
  }, { timeout: 6000 });
  const heartbeat = async () => {
    const before = publishFrame.mock.calls.length;
    await vi.waitFor(() => expect(publishFrame.mock.calls.length).toBeGreaterThan(before));
  };
  const turn = async (yaw: number) => {
    receive("trackingStatus-1|=head#0," + yaw + ",0,1,1,1|", { address: "127.0.0.1", port: 49983 });
    await vi.waitFor(() => expect(host.getLatestTrackingFrame()?.head?.rotationEulerDeg?.y).toBe(yaw));
  };
  let occupied;
  let unbind = () => {};
  try {
    await companion.setRuntimeExportPayload(fixture({ packageId: "companion" }));
    await heartbeat();
    expect((await status()).preferences.enabled).toBe(false);
    await host.setRuntimeExportPayload(fixture());
    await invoke(face.connect, { receivePort: 49983 });
    await invoke(hands.update, { cameraId, enabled: true });
    await stream("unavailable");
    expect(await invoke(hands.listCameras)).toEqual([]);
    await turn(12);
    await heartbeat();
    expect(native.start).not.toHaveBeenCalled();
    expect(native.list).not.toHaveBeenCalled();
    host.clearRuntimeExport();
    const owner = vi.fn();
    occupied = native.start({ id: cameraId, generation: 1, onObservation: owner, onPreview() {} });
    await vi.waitFor(() => expect(owner).toHaveBeenCalled(), { timeout: 4000 });
    unbind = bind();
    await stream("retrying");
    await turn(15);
    await heartbeat();
    await occupied.stop();
    await stream("running");
    expect(submit).toHaveBeenCalled();
    expect(await invoke(hands.listCameras)).toEqual([{ id: cameraId, name: "Test camera" }]);
    unbind();
    await host.setRuntimeExportPayload(fixture());
    await stream("unavailable");
    expect(channel.stop).toHaveBeenCalled();
    await turn(16);
    await heartbeat();
    host.clearRuntimeExport();
    unbind = bind();
    await stream("running");
    expect(channel.begin.mock.calls.at(-1)![0]).toBeGreaterThan(channel.begin.mock.calls[0]![0]);
    await invoke(hands.update, { enabled: false });
    await stream("off");
    await turn(17);
    await heartbeat();
    expect(createReceiver).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect(getNative).toHaveBeenCalledTimes(1);
    await invoke(face.disconnect);
    expect(stop).toHaveBeenCalledTimes(1);
    expect((await status()).connected).toBe(false);
    await heartbeat();
  } finally {
    unbind();
    await occupied?.stop();
    await Promise.all([host.disconnect(), companion.disconnect()]);
  }
  const last = publishFrame.mock.calls.length;
  await wait(80);
  expect(publishFrame).toHaveBeenCalledTimes(last);
}, 20000);
