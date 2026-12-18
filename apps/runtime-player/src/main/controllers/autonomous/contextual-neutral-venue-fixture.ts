import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, vi } from "vitest";
import type { RuntimePlayerLiveParameterFrame } from "../../../preload/live-parameter-bridge-contract";
import { NeutralChannelState } from "./control-channel/channel-neutral-state";
import { RuntimePlayerControlChannelServer } from "./control-channel/channel-server";
import { createControlChannelWebSocketUrl } from "./control-channel/channel-url";
import { RuntimePlayerControlChannelDiagnosticLog, type RuntimePlayerControlChannelDiagnosticEvent } from "./control-channel/fire-diagnostics";
import type { NeutralContext } from "./control-channel/neutral-context";
import { createAutoMappingSlots, createDirectTargetCandidates } from "../../models/two-d/mapping/runtime-export-auto-mapping";
import { createAutonomousFrameHeart } from "../../models/two-d/mapping/autonomous-frame-heart";
import { loadDistribution } from "./contextual-neutral-endurance.fixture";
import { composeStaticInputSubsystem, type RuntimePlayerInputSubsystemDependencies } from "../../role-composition/input-subsystem";

const epoch = 1_800_000_000_000;
const driver = new URL("../../../../../soul/agent/src/test-support/contextual-neutral-venue-driver.mjs", import.meta.url);

// Share the exported model (NEUTRAL_MOTION_MODEL_JSON) or portable controls with the endurance tests.
const { payload, neutral: snapshot, speech: speechMotionSnapshot } = await loadDistribution();

type SoulState = {
  eventsUrl: string;
  events: { event: string; generation: number; gestureId?: string; context: NeutralContext }[];
  judgments: { input: { recentConversation: string[]; recentPerformance: string[] }; aborted: boolean }[];
  replies: { kind: string; result: string }[];
  asks: unknown[];
  connectionGeneration: number;
};

type Mode = "current" | "unsupported" | "bodyless" | "legacy";

function cockpit(url: string, mode: Mode) {
  const child = fork(driver, [url, String(epoch), mode], { execArgv: [] });
  const exited = once(child, "exit");
  // The driver serializes observations into one snapshot per command. Fire itself runs in the background.
  async function send(command: string, value?: unknown): Promise<SoulState> {
    const message = once(child, "message");
    child.send({ command, value });
    const [state] = await Promise.race([message, exited]);
    if (!state || typeof state !== "object") throw new Error("Cockpit fixture exited before replying");
    if (state.error) throw new Error(state.error);
    return state;
  }
  const waitFor = (expected: object) => vi.waitFor(async () => {
    const state = await send("state");
    expect(state).toMatchObject(expected);
    return state;
  }, { interval: 10, timeout: 2500 });
  return {
    send, waitFor,
    async close() {
      if (child.connected) child.send({ command: "close" });
      const timer = setTimeout(() => child.kill(), 2000);
      try {
        const [code] = await exited;
        if (code !== 0) throw new Error("Cockpit fixture did not shut down normally");
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

export async function venue(mode: Mode = "current") {
  const profile = await mkdtemp(join(tmpdir(), "neutral-venue-"));
  let now = epoch;
  let tick: (() => void) | undefined;
  let frame: RuntimePlayerLiveParameterFrame;
  const clock = () => now;
  const log = await RuntimePlayerControlChannelDiagnosticLog.create({ userDataPath: profile, wallNowMs: clock });
  let server: RuntimePlayerControlChannelServer | undefined;
  let soul: ReturnType<typeof cockpit> | undefined;
  const subsystem = composeStaticInputSubsystem({
    liveParameters: { publishFrame: (value: RuntimePlayerLiveParameterFrame) => { frame = value; } },
    createAutonomousFrameHeart: deps => createAutonomousFrameHeart({
      ...deps, now: clock,
      setIntervalFn: fn => { tick = fn; return 1 as unknown as ReturnType<typeof setInterval>; },
      clearIntervalFn: () => { tick = undefined; }
    })
  } as RuntimePlayerInputSubsystemDependencies);
  onTestFinished(async () => {
    try {
      await soul?.close();
    } finally {
      await server?.close();
      subsystem.clearRuntimeExport();
      await log.flush();
      await rm(profile, { recursive: true, force: true });
    }
  });
  const channel = new NeutralChannelState();
  const overlayStore = subsystem.getControlChannelOverlayStore()!;
  if (mode !== "unsupported") overlayStore.configureNeutralMotion({ channel, snapshot, diagnosticSink: log, random: () => 0 });
  await subsystem.setRuntimeExportPayload(payload);
  server = new RuntimePlayerControlChannelServer({
    port: 0, overlayStore, speechMotionSnapshot, diagnosticSink: log, nowMs: clock,
    ...((mode === "current" || mode === "legacy") && { neutral: channel }),
    getCurrentSlots: () => createAutoMappingSlots(payload),
    getMotionParameters: () => createDirectTargetCandidates(payload)
  });
  async function open() {
    const result = await server!.open();
    if (result.kind !== "open") throw new Error("Player did not listen on loopback");
    return createControlChannelWebSocketUrl({ port: result.port, token: server!.token });
  }
  soul = cockpit(mode === "bodyless" ? "bodyless" : await open(), mode);
  return {
    ...soul, channel, server, open, snapshot,
    async logs(): Promise<RuntimePlayerControlChannelDiagnosticEvent[]> {
      await log.flush();
      return (await readFile(log.getFilePath(), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    },
    async advance(ms: number) {
      if (!tick) throw new Error("Player frame timer is inactive");
      const until = now + ms;
      while (now < until) {
        now = Math.min(now + 25, until);
        tick();
        if (frame.sourceFrameTimestampMs !== now) throw new Error("Player frame not published");
      }
      // Observe the old state up to this instant. The venue's change drives the following frames.
      await soul!.send("tick", ms);
      return { values: frame.parameterValues, stage: subsystem.getStageMotionDrive() };
    }
  };
}
