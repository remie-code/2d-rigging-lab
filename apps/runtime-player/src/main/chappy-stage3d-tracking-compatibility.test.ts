import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserWindow } from "electron";
import { expect, it, vi } from "vitest";
import type { HandNative, HandNativeExit } from "./controllers/tracking/hand-native";
import { registerInputBridgeHandlers, type RuntimePlayerInputReceiverFactory } from "./controllers/tracking/input-bridge-handlers";
import { RuntimePlayerInputSessionState } from "./controllers/tracking/input-session-state";
import { RuntimePlayerVowelLipsyncState } from "./controllers/tracking/vowel-lipsync-estimator";
import { registerLiveParameterBridgeHandlers } from "./live-parameter-bridge-handlers";
import { RuntimePlayerBodyFollowState } from "./models/two-d/mapping/body-follow-state";
import { RuntimePlayerLiveMappingState } from "./models/two-d/mapping/live-mapping-state";
import { ModelMappingProfileStore } from "./models/two-d/mapping/profiles/model-mapping-profile-store";
import { composeRuntimePlayerInputSubsystem, type RuntimePlayerInputSubsystemDependencies } from "./role-composition/input-subsystem";
import { parseHandObservation } from "./stage/three-d/hand-observation";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

const face = "trackingStatus-1|jawOpen-25|mouthFunnel-0|mouthPucker-0|mouthClose-0|" +
  ["eyeBlink", "mouthSmile", "mouthStretch", "mouthLowerDown", "mouthUpperUp"]
    .map(name => name + "_L-0|" + name + "_R-0|").join("") +
  "=head#1,-12,3,0,0,0|leftEye#-5,2,1|rightEye#6,3,2|";

function destination() {
  return {
    sendInput: vi.fn(), discardPendingInput: vi.fn(),
    hand: { begin: vi.fn(() => true), submit: vi.fn(() => true), stop: vi.fn(() => true) }
  };
}

function harness(userDataPath: string) {
  const hidden = { isDestroyed: () => true } as BrowserWindow;
  const windows = { controlWindow: hidden, stageWindow: hidden };
  let receive!: Parameters<RuntimePlayerInputReceiverFactory>[0]["handlers"]["onMessage"];
  const createReceiver = vi.fn<RuntimePlayerInputReceiverFactory>(({ handlers }) => {
    receive = handlers.onMessage;
    return { start: async () => handlers.onListening(), stop: async () => {} };
  });
  const start = vi.fn<HandNative["start"]>(() => {
    let exit!: (reason: HandNativeExit) => void;
    const closed = new Promise<HandNativeExit>(resolve => { exit = resolve; });
    return { closed, stop: async () => exit("stopped"), setPreview: vi.fn() };
  });
  const createHandNative = vi.fn(() => ({ start, list: async () => [] }));
  const deps: RuntimePlayerInputSubsystemDependencies = {
    windows, userDataPath, createHandNative,
    bodyFollowState: new RuntimePlayerBodyFollowState(),
    liveMappingState: new RuntimePlayerLiveMappingState(),
    vowelLipsyncState: new RuntimePlayerVowelLipsyncState(),
    liveParameters: registerLiveParameterBridgeHandlers({ windows }),
    modelMappingProfileStore: new ModelMappingProfileStore({ userDataPath }),
    resetStageMotion() {}, requestStageMotionRepublish() {},
    registerInputBridgeHandlers: input => registerInputBridgeHandlers({
      ...input, createReceiver, state: new RuntimePlayerInputSessionState({ getLocalIpCandidates: () => [] })
    })
  };
  function handFrame(index: number, seq = 1) {
    const camera = start.mock.calls[index]![0];
    const side = { held: false, lastDetectedUs: null, arm: [null, null, null], hand: Array(21).fill(null) };
    const bytes = Buffer.from(JSON.stringify({
      version: 1, generation: camera.generation, seq, captureUs: 100, ageUs: 2,
      width: 640, height: 480, left: side, right: side
    }));
    const observation = parseHandObservation(bytes);
    if (!observation) throw new Error("Invalid hand fixture");
    camera.onObservation(bytes, 7, observation);
    return bytes;
  }
  return {
    deps, createReceiver, createHandNative, start, handFrame,
    faceFrame: () => receive(face, { address: "127.0.0.1", port: 50000 })
  };
}

it("keeps Remie's live face and hands independent of an autonomous host and retires both together", async () => {
  const root = await mkdtemp(join(tmpdir(), "remie-tracking-"));
  try {
    // Even an autonomous slot with saved camera preferences must never acquire the device.
    const camera = JSON.stringify({ version: 1, enabled: true, cameraId: "synthetic" });
    await writeFile(join(root, "hand-tracking.json"), camera);
    const autonomousPath = join(root, "autonomous");
    await mkdir(autonomousPath);
    await writeFile(join(autonomousPath, "hand-tracking.json"), camera);
    const h = harness(root);
    const host = composeRuntimePlayerInputSubsystem("trackingHost", h.deps);
    const first = destination(), second = destination();
    const input = host.threeDInput;
    if (input.source !== "tracking") throw new Error("Tracking input unavailable");
    let release = input.bind(first);
    try {
      await host.startAutoReceive?.();
      await vi.waitFor(() => expect(h.start).toHaveBeenCalledOnce());
      expect(first.hand.begin).toHaveBeenCalledWith(h.start.mock.calls[0]![0].generation, true, expect.any(Function));
      expect(host.getControlChannelOverlayStore()).toBeNull();
      const other = harness(autonomousPath);
      const autonomous = composeRuntimePlayerInputSubsystem("autonomousHost", other.deps);
      try {
        await autonomous.startAutoReceive?.();
        expect(autonomous.threeDInput.source).toBe("autonomous");
        expect(other.createHandNative).not.toHaveBeenCalled();
        expect(other.createReceiver).not.toHaveBeenCalled();
        autonomous.getControlChannelOverlayStore()!.setOverlay("mouth-open", 1, 1000);
        h.faceFrame();
        expect(first.sendInput).toHaveBeenCalledWith(expect.objectContaining({
          tracked: true, headDeg: { x: 1, y: -12, z: 3 }, motionMirror: true,
          weights: expect.arrayContaining([{ name: "jawOpen", value: 0.25 }])
        }));
        const bytes = h.handFrame(0);
        expect(first.hand.submit).toHaveBeenCalledWith(bytes, 7);
      } finally {
        await autonomous.disconnect();
      }
      h.faceFrame();
      expect(first.sendInput).toHaveBeenCalledTimes(2);
      first.discardPendingInput.mockClear();
      release();
      expect(first.discardPendingInput).toHaveBeenCalledOnce();
      expect(first.hand.stop).toHaveBeenCalledWith(h.start.mock.calls[0]![0].generation);
      h.faceFrame();
      release = input.bind(second);
      await vi.waitFor(() => expect(h.start).toHaveBeenCalledTimes(2));
      h.handFrame(0, 2);
      expect(first.hand.submit).toHaveBeenCalledOnce();
      expect(second.hand.submit).not.toHaveBeenCalled();
      h.handFrame(1);
      h.faceFrame();
      expect(second.hand.submit).toHaveBeenCalledOnce();
      expect(first.sendInput).toHaveBeenCalledTimes(2);
      expect(second.sendInput).toHaveBeenCalledOnce();
      expect(h.createReceiver).toHaveBeenCalledOnce();
    } finally {
      release();
      await host.disconnect();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
