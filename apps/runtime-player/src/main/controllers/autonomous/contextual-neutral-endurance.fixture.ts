import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import type { RuntimePlayerLiveParameterFrame } from "../../../preload/live-parameter-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../../preload/runtime-export-bridge-contract";
import { NeutralChannelState } from "./control-channel/channel-neutral-state";
import { RuntimePlayerControlChannelServer } from "./control-channel/channel-server";
import { createControlChannelWebSocketUrl } from "./control-channel/channel-url";
import type { NeutralContext } from "./control-channel/neutral-context";
import { loadNeutralMotionSnapshot, type NeutralMotionAsset } from "./control-channel/neutral-motion-assets";
import { loadSpeechMotionSnapshot, type SpeechMotionCatalog } from "./control-channel/speech-motion-assets";
import { createAutoMappingSlots, createDirectTargetCandidates } from "../../models/two-d/mapping/runtime-export-auto-mapping";
import { DEFAULT_FULL_PHYSIOLOGY_CONFIG } from "../../physiology";
import { RuntimePlayerStageMotionRuntime } from "../../stage-motion/stage-motion-runtime";
import { createResetRuntimePlayerStageViewTransform } from "../../window-state/window-state-document";
import { runtimePlayerDefaultStageMotionSettings } from "../../window-state/window-state-stage-motion-settings";
import { createAutonomousFrameHeart } from "../../models/two-d/mapping/autonomous-frame-heart";
import { composeStaticInputSubsystem, type RuntimePlayerInputSubsystemDependencies } from "../../role-composition/input-subsystem";

const driver = new URL("../../../../../soul/agent/src/test-support/contextual-neutral-endurance-driver.mjs", import.meta.url);
const epoch = 1_800_000_000_000;
export const modelFile = process.env.NEUTRAL_MOTION_MODEL_JSON;
export type Pair = SpeechMotionCatalog["pairs"][number];
export type Start = { time: number; asset: NeutralMotionAsset; generation?: number; context: NeutralContext };
export type Sample = { time: number; pose: RuntimePlayerLiveParameterFrame["parameterValues"]; y: number; scale: number };

// A portable subset of the writable r844 axes keeps the socket regression runnable
// without a local export. The opt-in run takes both manifest and ranges from disk.
function fixtureModel() {
  const controls = (names: string, min: number, max: number, rest = 0) => names.split(" ").map(axis => ({
    parameterId: "param_" + axis.replaceAll(".", "_"), projectPresetAlias: axis,
    displayName: axis, min, max, default: rest, runtimeRole: "external-input",
    externalInput: true, readOnly: false, valueSource: "authoredInput"
  }));
  const parameters = [
    ...controls("face.angle.x face.angle.y face.angle.z", -30, 30),
    ...controls("body.angle.x body.angle.z", -10, 10),
    ...controls("eyeball.x eyeball.y brow.left.y brow.right.y", -1, 1),
    ...controls("eye.left.open eye.right.open", 0, 1, 1),
    ...controls("mouth.open mouth.smile mouth.vowel.a mouth.vowel.i mouth.vowel.u mouth.vowel.e mouth.vowel.o", 0, 1),
    ...controls("shared_laughter startled wry_smile", 0, 1)
  ];
  return {
    sourcePackage: { packageId: "synthetic", packageRevision: 1 }, parameters,
    inputManifest: { externalInputParameterIds: parameters.map(p => p.parameterId),
      computedDynamicsOutputParameterIds: [], hiddenDirectControlParameterIds: [] }
  };
}

export async function loadDistribution() {
  const model = modelFile ? JSON.parse(await readFile(modelFile, "utf8")) : fixtureModel();
  const payload = { summary: model.sourcePackage, loadedAtIso: new Date(epoch).toISOString(),
    artifacts: { model } } as RuntimeExportLoadedPayload;
  const profile = await mkdtemp(join(tmpdir(), "contextual-neutral-endurance-"));
  try {
    for (const name of ["neutral-motions", "speech-motions"]) {
      await cp(new URL("../../../../assets/" + name, import.meta.url), join(profile, name), { recursive: true });
    }
    const neutral = await loadNeutralMotionSnapshot(profile, () => {});
    const speech = await loadSpeechMotionSnapshot(profile, () => {});
    await speech.archiveSettled;
    return { payload, neutral, speech };
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}

export type Distribution = Awaited<ReturnType<typeof loadDistribution>>;

export async function withPlayer(
  distribution: Distribution, seed: number, run: (player: ReturnType<typeof compose>) => Promise<void>
) {
  const player = compose(distribution, seed);
  try {
    await player.load();
    await run(player);
  } finally {
    await player.dispose();
  }
}

function compose({ payload, neutral, speech }: Distribution, seed: number) {
  let time = 0;
  let tick: (() => void) | undefined;
  let frame: RuntimePlayerLiveParameterFrame;
  let client: ChildProcess | undefined;
  const starts: Start[] = [];
  const channel = new NeutralChannelState();
  const clock = () => epoch + time;
  const config = { ...DEFAULT_FULL_PHYSIOLOGY_CONFIG, stagePresence: { enabled: true, strength: 0.3 } };
  const subsystem = composeStaticInputSubsystem({
    liveParameters: { publishFrame: (value: RuntimePlayerLiveParameterFrame) => { frame = value; } },
    physiologyConfigProvider: () => config,
    createAutonomousFrameHeart: deps => createAutonomousFrameHeart({
      ...deps, now: clock,
      setIntervalFn: fn => { tick = fn; return 1 as unknown as ReturnType<typeof setInterval>; },
      clearIntervalFn: () => { tick = undefined; }
    })
  } as RuntimePlayerInputSubsystemDependencies);
  const overlayStore = subsystem.getControlChannelOverlayStore()!;
  overlayStore.configureNeutralMotion({
    snapshot: neutral, channel,
    random: () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    },
    diagnosticSink: { record(event) {
      const asset = neutral.motions.find(m => m.id === event.gestureId);
      if (!asset || asset.mode !== event.mode || !event.neutralContext) throw new Error(JSON.stringify(event));
      starts.push({ time, asset, context: event.neutralContext,
        ...(event.generation === undefined ? {} : { generation: event.generation }) });
    } }
  });
  const parameters = createDirectTargetCandidates(payload);
  const ranges = new Map(parameters.map(p => [p.parameterId, p]));
  const slots = createAutoMappingSlots(payload);
  const server = new RuntimePlayerControlChannelServer({
    port: 0, neutral: channel, overlayStore, nowMs: clock, speechMotionSnapshot: speech,
    getCurrentSlots: () => slots, getMotionParameters: () => parameters
  });
  const stage = new RuntimePlayerStageMotionRuntime();
  const baseTransform = createResetRuntimePlayerStageViewTransform();

  async function command(request: object): Promise<unknown> {
    if (!client?.connected) throw new Error("Missing Soul test driver");
    const child = client;
    return new Promise((resolve, reject) => {
      const failed = () => reject(new Error("Soul driver exited before replying"));
      child.once("exit", failed);
      child.once("message", (reply: { error?: string; result?: unknown }) => {
        child.off("exit", failed);
        if (reply.error) reject(new Error(reply.error));
        else resolve(reply.result);
      });
      child.send(request);
    });
  }

  let frames = 0;
  let sample: Sample;
  function advance(ms: number, inspect?: (value: Sample) => void) {
    // 60 Hz, with a final sample at the exact key or interruption boundary.
    const from = time;
    for (let index = 1; time < from + ms; index++) {
      time = from + Math.min(ms, Math.round(index * 1000 / 60));
      if (!tick) throw new Error("Autonomous heart stopped");
      tick();
      const drive = subsystem.getStageMotionDrive();
      if (frame.sequence !== ++frames || frame.sourceFrameTimestampMs !== clock() || drive?.timestampMs !== clock()) {
        throw new Error("Missing or desynchronised model/Stage frame at " + time);
      }
      const pose = frame.parameterValues;
      for (const id in pose) {
        const range = ranges.get(id);
        const value = pose[id]!;
        if (!range || !Number.isFinite(value) || value < range.min || value > range.max) {
          throw new Error(`Invalid ${id}=${value} at ${time}`);
        }
      }
      const { browserSourceTransform: browser, nativeDisplayTransform: native } = stage.update({
        baseTransform, settings: runtimePlayerDefaultStageMotionSettings, drive,
        trackingFrame: null, inputProfile: null, sessionNeutral: null
      });
      const y = drive.stageYOffsetPx ?? 0;
      const scale = drive.speechStageScale ?? 1;
      const offsetX = browser.pan.x - (browser.zoomScale - 1) * 540;
      const offsetY = browser.pan.y - (browser.zoomScale - 1) * 960;
      if (Math.abs(offsetY - y) > 1e-9 || Math.abs(offsetX) > 18 + 1e-9 || !Number.isFinite(offsetX) ||
          !(Math.abs(y) <= 200 && scale >= 0.1 && scale <= 10 && browser.zoomScale > 0) ||
          Math.abs(browser.zoomScale / scale - 1) > 0.013501 || native?.pan.y !== browser.pan.y ||
          native.pan.x !== browser.pan.x || native.zoomScale !== browser.zoomScale) {
        throw new Error("Stage and presence bounds or output mismatch at " + time);
      }
      sample = { time, pose, y, scale };
      inspect?.(sample);
    }
    return sample;
  }

  return {
    starts, advance, command,
    get time() { return time; },
    get frames() { return frames; },
    get sample() { return sample; },
    load: () => subsystem.setRuntimeExportPayload(payload),
    async connect() {
      const opened = await server.open();
      if (opened.kind !== "open") throw new Error("Control Channel failed to open");
      const url = createControlChannelWebSocketUrl({ port: opened.port, token: server.token });
      client = fork(driver, [url], { execArgv: [] });
      expect(await command({ op: "connect" })).toBe(1);
    },
    async set(context: NeutralContext) {
      expect(await command({ op: "set", generation: 1, context })).toBe("accepted");
      expect(channel.current?.context).toEqual(context);
    },
    async close() {
      const reported = await command({ op: "clear", generation: 1 });
      expect(reported).toEqual(starts.filter(start => start.generation !== undefined).map(start => ({
        generation: 1, connectionGeneration: 1, context: start.context, gestureId: start.asset.id
      })));
      expect(await command({ op: "close" })).toBe("closed");
      expect(channel.current).toBeNull();
    },
    async dispose() {
      subsystem.clearRuntimeExport();
      await server.close();
      if (client && client.exitCode === null && client.signalCode === null) {
        const exited = once(client, "exit");
        client.kill();
        await exited;
      }
    }
  };
}

export type Player = ReturnType<typeof compose>;

export async function evidence(name: string, details: object) {
  if (!modelFile || process.env.NEUTRAL_MOTION_ENDURANCE_REPORT !== "1") return;
  const directory = new URL("../../../../../../tmp/contextual-neutral-motion/wave-3a/endurance/", import.meta.url);
  await mkdir(directory, { recursive: true });
  await writeFile(new URL(name + ".json", directory), JSON.stringify(details, null, 2) + "\n");
}
