import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import type { RuntimePlayerLiveParameterFrame } from "../../../preload/live-parameter-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../../preload/runtime-export-bridge-contract";
import { NeutralChannelState } from "./control-channel/channel-neutral-state";
import { RuntimePlayerControlChannelServer } from "./control-channel/channel-server";
import { createControlChannelWebSocketUrl } from "./control-channel/channel-url";
import { RuntimePlayerControlChannelDiagnosticLog, type RuntimePlayerControlChannelDiagnosticSink } from "./control-channel/fire-diagnostics";
import { loadNeutralMotionSnapshot, type NeutralMotionSnapshot } from "./control-channel/neutral-motion-assets";
import { DEFAULT_FULL_PHYSIOLOGY_CONFIG, DEFAULT_PHYSIOLOGY_CONFIG, type PhysiologyConfig } from "../../physiology";
import { createAutonomousFrameHeart } from "../../models/two-d/mapping/autonomous-frame-heart";
import { composeStaticInputSubsystem, type RuntimePlayerInputSubsystemDependencies } from "../../role-composition/input-subsystem";

const fixturePath = fileURLToPath(new URL("./control-channel/fixtures/", import.meta.url));
const fixtures = await loadNeutralMotionSnapshot(fixturePath, () => {});
const settle = fixtures.motions.find(asset => asset.mode === "sustained")!;
const epoch = 1_800_000_000_000;

function model(remapMouth = false): RuntimeExportLoadedPayload {
  const parameters = [
    "face.angle.x", "body.angle.x", "face.angle.y", "eyeball.y", "eye.left.open", "eye.right.open",
    ...(remapMouth ? [] : ["mouth.open"])
  ].map(axis => ({
    parameterId: "param_" + axis.replaceAll(".", "_"), displayName: axis,
    projectPresetAlias: remapMouth && axis === "face.angle.x" ? "mouth.open" : axis,
    min: axis.includes("angle") ? -30 : axis === "eyeball.y" ? -1 : 0,
    max: axis.includes("angle") ? 30 : 1, default: axis.startsWith("eye.") ? 1 : 0,
    runtimeRole: "external-input", externalInput: true, valueSource: "authoredInput", readOnly: false
  }));
  return {
    summary: { packageId: "test", packageRevision: 1 }, loadedAtIso: "2026-11-01T00:00:00.000Z",
    artifacts: { model: { parameters, inputManifest: {
      externalInputParameterIds: parameters.map(item => item.parameterId),
      computedDynamicsOutputParameterIds: [], hiddenDirectControlParameterIds: []
    } } }
  } as unknown as RuntimeExportLoadedPayload;
}

function compose(snapshot: NeutralMotionSnapshot, diagnosticSink: RuntimePlayerControlChannelDiagnosticSink) {
  let now = epoch;
  let tick: (() => void) | undefined;
  let frame: RuntimePlayerLiveParameterFrame;
  let config = DEFAULT_PHYSIOLOGY_CONFIG;
  const channel = new NeutralChannelState();
  const subsystem = composeStaticInputSubsystem({
    liveParameters: { publishFrame: (value: RuntimePlayerLiveParameterFrame) => { frame = value; } },
    physiologyConfigProvider: () => config,
    createAutonomousFrameHeart: deps => createAutonomousFrameHeart({
      ...deps, now: () => now,
      setIntervalFn: fn => {
        tick = fn;
        return 1 as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => { tick = undefined; }
    })
  } as RuntimePlayerInputSubsystemDependencies);
  const store = subsystem.getControlChannelOverlayStore()!;
  store.configureNeutralMotion({ snapshot, channel, random: () => 0, diagnosticSink });
  return {
    store, channel, subsystem, clock: () => now,
    setConfig: (value: PhysiologyConfig) => { config = value; },
    sample: (time: number) => {
      now = epoch + time;
      if (!tick) throw new Error("Frame heart stopped");
      tick();
      if (frame.sourceFrameTimestampMs !== now) throw new Error("Frame timestamp mismatch");
      return frame.parameterValues;
    }
  };
}

it("drives the same stage and model from a closed server, then reports real starts to its live socket and local log", async () => {
  const profile = await mkdtemp(join(tmpdir(), "autonomous-neutral-"));
  let server: RuntimePlayerControlChannelServer | undefined;
  let socket: WebSocket | undefined;
  try {
    await cp(join(fixturePath, "neutral-motions"), join(profile, "neutral-motions"), { recursive: true });
    const log = await RuntimePlayerControlChannelDiagnosticLog.create({ userDataPath: profile });
    const snapshot = await loadNeutralMotionSnapshot(profile, () => {});
    const { store, subsystem, channel, clock, sample } = compose(snapshot, log);
    const advance = vi.spyOn(store, "advanceNeutralMotion");
    server = new RuntimePlayerControlChannelServer({ port: 0, neutral: channel, overlayStore: store, nowMs: clock });
    await subsystem.setRuntimeExportPayload(model());
    sample(0);
    sample(450);
    expect(sample(1750).param_face_angle_x).toBe(-7);
    expect(advance.mock.calls).toEqual([[epoch], [epoch + 450], [epoch + 1750]]);
    expect(subsystem.getStageMotionDrive()).toMatchObject({ stageYOffsetPx: 2, timestampMs: epoch + 1750 });
    const opened = await server.open();
    if (opened.kind !== "open") throw new Error("Missing test socket");
    socket = new WebSocket(createControlChannelWebSocketUrl({ port: opened.port, token: server.token }));
    const received: unknown[] = [];
    socket.addEventListener("message", event => received.push(JSON.parse(event.data)));
    await vi.waitFor(() => expect(received[0]).toMatchObject({
      kind: "server.hello", payload: { supportedKinds: expect.arrayContaining(["intent.neutral"]) }
    }));
    const context = { attention: "partner", focus: "focused", participation: "listening" };
    socket.send(JSON.stringify({ v: 1, id: "silent", kind: "intent.neutral", payload: { op: "set", generation: 9, context } }));
    await vi.waitFor(() => expect(received[1]).toMatchObject({ replyTo: "silent", result: "accepted" }));
    sample(2000);
    sample(2450);
    expect(sample(12_449).param_face_angle_x).toBeUndefined();
    expect(received).toHaveLength(2);
    sample(12_450);
    await vi.waitFor(() => expect(received[2]).toMatchObject({
      kind: "neutral.gesture", payload: { generation: 9, context, gestureId: settle.id }
    }));
    expect(sample(13_750).param_face_angle_x).toBe(-7);
    socket.close();
    await vi.waitFor(() => expect(channel.current).toBeNull());
    sample(14_000);
    expect(sample(14_400).param_face_angle_x).toBeUndefined();
    expect(subsystem.getStageMotionDrive()).toBeNull();
    await log.flush();
    const events = (await readFile(log.getFilePath(), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ event: "neutral.gesture", gestureId: settle.id, neutralContext: { attention: "none" } });
    expect(events[1]).toMatchObject({ event: "neutral.gesture", gestureId: settle.id, neutralContext: context, generation: 9 });
    subsystem.clearRuntimeExport();
  } finally {
    socket?.close();
    await server?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

it("discards all previous layers and checks current lip-sync mapping on each load, including load → load", async () => {
  const record = vi.fn();
  const { subsystem, sample, store } = compose({ motions: [settle] }, { record });
  await subsystem.setRuntimeExportPayload(model());
  sample(0);
  sample(450);
  expect(sample(1750).param_face_angle_x).toBe(-7);
  await subsystem.setRuntimeExportPayload(model(true));
  sample(2000);
  expect(sample(5000).param_face_angle_x).toBeUndefined();
  expect(record).toHaveBeenLastCalledWith(expect.objectContaining({
    event: "neutral_motion.assets", neutralMotionAssetDiagnostic: expect.stringContaining("reserved for lip sync")
  }));
  expect(subsystem.getStageMotionDrive()).toBeNull();
  subsystem.clearRuntimeExport();
  expect(() => sample(6000)).toThrow("stopped");
  await subsystem.setRuntimeExportPayload(model());
  sample(7000);
  sample(7450);
  expect(sample(8750).param_face_angle_x).toBe(-7);
  subsystem.clearRuntimeExport();
  expect(store.sampleStageYOffsetPx(epoch + 8750)).toBe(0);
  expect(record).toHaveBeenCalledTimes(3);
});

it("measures retained physiology during a sustained target, including changes to live settings and blinks", async () => {
  const heldPose = {
    ...settle, axes: { ...settle.axes, param_eyeball_y: "target" },
    clip: { ...settle.clip, tracks: { ...settle.clip.tracks, param_eyeball_y: [[0, 0], [800, 0.4]] } }
  } as const;
  const record = vi.fn();
  const held = compose({ motions: [heldPose] }, { record });
  const base = compose({ motions: [] }, { record });
  const config = { ...DEFAULT_FULL_PHYSIOLOGY_CONFIG, stagePresence: { enabled: true, strength: 1 } };
  for (const player of [base, held]) {
    player.setConfig(config);
    await player.subsystem.setRuntimeExportPayload(model());
  }
  const ranges: Record<"head" | "body" | "gaze" | "blink" | "heldHead" | "heldBody", number[]> =
    { head: [], body: [], gaze: [], blink: [], heldHead: [], heldBody: [] };
  for (let time = 0; time <= 60_000; time += 25) {
    if (time === 30_000) {
      const changed = { ...config, gaze: { cameraFocus: 0.1, restlessness: 0.8, dwellMs: 800 } };
      for (const player of [base, held]) {
        player.setConfig(changed);
        player.store.setOverlay("mouth-open", 0.65, epoch + time + 1000);
      }
    }
    const raw = base.sample(time);
    const actual = held.sample(time);
    if (time < 2000) continue;
    const open = raw.param_eye_left_open!;
    ranges.head.push(raw.param_face_angle_x!);
    ranges.body.push(raw.param_body_angle_x!);
    ranges.gaze.push(raw.param_eyeball_y!);
    ranges.blink.push(open);
    ranges.heldHead.push(actual.param_face_angle_x!);
    ranges.heldBody.push(actual.param_body_angle_x!);
    expect(actual.param_eye_left_open).toBe(open);
    expect(actual.param_eye_right_open).toBe(raw.param_eye_right_open);
    if (open >= 0.35) expect(actual.param_eyeball_y).toBeCloseTo(0.4);
    if (open <= 0.04) expect(actual.param_eyeball_y).toBeCloseTo(0);
    expect(actual.param_face_angle_y).toBe(raw.param_face_angle_y);
    expect(held.subsystem.getStageMotionDrive()?.horizontalInput).toBe(base.subsystem.getStageMotionDrive()?.horizontalInput);
    if (time === 30_500) expect(actual.param_mouth_open).toBeCloseTo(0.65);
  }
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  for (const values of Object.values(ranges)) expect(span(values)).toBeGreaterThan(0.01);
  expect(span(ranges.heldHead) / span(ranges.head)).toBeCloseTo(0.13);
  expect(span(ranges.heldBody) / span(ranges.body)).toBeCloseTo(0.46);
  expect(Math.min(...ranges.blink)).toBeLessThan(0.04);
  expect(record).toHaveBeenCalledTimes(1);
  base.subsystem.clearRuntimeExport();
  held.subsystem.clearRuntimeExport();
});
