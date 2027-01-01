import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import type { RuntimePlayerLiveParameterFrame } from "../../../../preload/live-parameter-bridge-contract";
import type { RuntimeExportLoadedPayload } from "../../../../preload/runtime-export-bridge-contract";
import { GazeChannelState, parseGazeRequest } from "../../../controllers/autonomous/control-channel/channel-gaze-state";
import { NeutralChannelState } from "../../../controllers/autonomous/control-channel/channel-neutral-state";
import { loadNeutralMotionSnapshot } from "../../../controllers/autonomous/control-channel/neutral-motion-assets";
import { composeStaticInputSubsystem, type RuntimePlayerInputSubsystemDependencies } from "../../../role-composition/input-subsystem";
import { createAutonomousFrameHeart } from "./autonomous-frame-heart";

const folder = process.env.SCREEN_GAZE_INPUTS;
const file = process.env.NEUTRAL_MOTION_MODEL_JSON;
const epoch = 1_800_000_000_000;

// Offline review only. No slot, WebSocket, external observation or writable model is needed.
it.runIf(folder && file)("samples the three game replays with and without 2D screen response", async () => {
  const model = JSON.parse(await readFile(file!, "utf8"));
  const payload = { summary: model.sourcePackage, loadedAtIso: new Date(epoch).toISOString(),
    artifacts: { model } } as RuntimeExportLoadedPayload;
  const snapshot = await loadNeutralMotionSnapshot(resolve("assets"), () => {});
  expect(snapshot.motions.length).toBeGreaterThan(0);
  const jobs = [];
  for (const id of [0, 1, 2]) {
    const events = JSON.parse(await readFile(join(folder!, "gaze-" + id + ".json"), "utf8"));
    const sides: { values: RuntimePlayerLiveParameterFrame["parameterValues"]; y: number; z: number }[][] = [];
    for (const enabled of [false, true]) {
      const channel = new NeutralChannelState();
      const gaze = new GazeChannelState(channel);
      channel.apply(1, { generation: 1, op: "set", context: {
        attention: "game", focus: "normal", participation: "neither"
      } }, () => {});
      let now = epoch, seed = 42 + id, cursor = 0;
      let tick!: () => void;
      let frame!: RuntimePlayerLiveParameterFrame;
      const subsystem = composeStaticInputSubsystem({
        liveParameters: { publishFrame: (value: RuntimePlayerLiveParameterFrame) => { frame = value; } },
        createAutonomousFrameHeart: deps => createAutonomousFrameHeart({
          ...deps, now: () => now, setIntervalFn: callback => {
            tick = callback;
            return 1 as unknown as ReturnType<typeof setInterval>;
          }, clearIntervalFn: () => {}
        })
      } as RuntimePlayerInputSubsystemDependencies);
      subsystem.getControlChannelOverlayStore()!.configureNeutralMotion({
        snapshot, channel, gaze, random: () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
      });
      await subsystem.setRuntimeExportPayload(payload);
      const frames = [];
      for (let step = 0; step < 1500; step++) {
        now = epoch + Math.round(step * 1000 / 60);
        while (enabled && events[cursor]?.timeMs <= now - epoch) {
          const { timeMs, ...payload } = events[cursor++];
          const request = parseGazeRequest(payload);
          if (!request) throw new Error("Invalid replay event");
          gaze.apply(1, request, epoch + timeMs);
        }
        tick();
        if (step % 2) continue;
        const drive = subsystem.getStageMotionDrive();
        frames.push({ values: frame.parameterValues, y: drive?.stageYOffsetPx ?? 0, z: drive?.speechStageScale ?? 1 });
      }
      subsystem.clearRuntimeExport();
      expect(cursor).toBe(enabled ? events.length : 0);
      sides.push(frames);
    }
    const frames = sides[0]!.map((off, i) => [off, sides[1]![i]!] as const);
    expect(frames).toHaveLength(750);
    const changes = new Set<string>();
    for (const [off, on] of frames) {
      if (off.y !== on.y || off.z !== on.z) throw new Error("Stage diverged");
      for (const key of new Set([...Object.keys(off.values), ...Object.keys(on.values)])) {
        if (off.values[key] !== on.values[key]) changes.add(key);
      }
    }
    expect([...changes].sort()).toEqual(["param_eyeball_x", "param_eyeball_y", "param_face_angle_x", "param_face_angle_y"]);
    const firstChange = (axis: string) => frames.findIndex(([off, on]) =>
      ["x", "y"].some(dir => off.values[axis + dir] !== on.values[axis + dir]));
    expect(firstChange("param_eyeball_")).toBeLessThan(firstChange("param_face_angle_"));
    jobs.push({ id, frames });
  }
  await writeFile(join(folder!, "2d.jobs.json"), JSON.stringify(jobs));
}, 30_000);
