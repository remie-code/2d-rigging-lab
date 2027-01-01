import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { GazeRequest } from "../../../control-channel/contract/channel-protocol-contract";
import { createStageThreeDChannel, type ChannelBody } from "./channel-body";
import { GazeChannelState } from "./channel-gaze-state";
import { NeutralChannelState } from "./channel-neutral-state";
import { RuntimePlayerControlChannelServer } from "./channel-server";
import { createControlChannelWebSocketUrl } from "./channel-url";
import { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import type { NeutralContext } from "./neutral-context";
import { loadSpeechMotionSnapshot, type SpeechMotionLibrary } from "./speech-motion-assets";

const source = new URL("../../../../../assets/", import.meta.url);
const output = new URL("../../../../../../../tmp/chappy-w4-d/inputs/", import.meta.url);
const cinema = ["cinema-chin", "cinema-lean", "cinema-rest"];
const save = process.env.STAGE3D_NEUTRAL_REPLAY === "1";
let profile: string;
let library: SpeechMotionLibrary;

beforeAll(async () => {
  profile = await mkdtemp(join(tmpdir(), "stage3d-neutral-"));
  const folder = "stage3d-motions/neutral";
  await cp(new URL(folder, source), join(profile, folder), { recursive: true });
  library = await loadSpeechMotionSnapshot(profile, () => {});
  await library.archiveSettled;
});

afterAll(async () => {
  await rm(profile, { recursive: true, force: true });
});

function seededRandom() {
  let seed = 713;
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

async function replay(clip?: number) {
  const continuous = clip === undefined;
  const store = new RuntimePlayerControlChannelOverlayStore();
  const neutral = new NeutralChannelState();
  const gaze = new GazeChannelState(neutral);
  let body: ChannelBody = null;
  let now = 0;
  const server = new RuntimePlayerControlChannelServer({ port: 0, overlayStore: store, body, neutral, gaze, nowMs: () => now });
  const channel = createStageThreeDChannel(library, store, () => body, next => {
    body = next;
    server.setBody(next);
  }, { neutral, gaze, random: seededRandom() });
  const binding = channel.bind({
    speechIds: [], neutralIds: continuous ? channel.approval.neutral.map(entry => entry.id) : [cinema[clip]!],
    faceRoles: ["Blink", "EyeSmile", "Wink.L", "Wink.R", "MouthSmile", "Startled", "WrySmile", "MouthFlat"],
    gaze: true, fingers: true, legs: true, chinRight: true
  }, () => {});
  let socket: WebSocket | undefined;
  try {
    const state = await server.open();
    if (state.kind !== "open") throw new Error("Could not start the Stage channel.");
    const client = new WebSocket(createControlChannelWebSocketUrl({ port: state.port, token: server.token }));
    socket = client;
    const receive = async () => JSON.parse((await once(client, "message"))[0].data);
    expect(await receive()).toMatchObject({ payload: { bodyRevision: 1, supportedKinds: expect.arrayContaining(["intent.gaze"]) } });
    let number = 0;
    async function request(kind: string, payload: object) {
      const id = String(++number);
      client.send(JSON.stringify({ v: 1, id, kind, payload }));
      expect(await receive()).toMatchObject({ replyTo: id, result: "accepted" });
    }
    const frames = [];
    const contexts: NeutralContext[] = [];
    let input: Array<GazeRequest & { timeMs: number }> = [];
    let context: NeutralContext = { attention: "game", focus: "normal", participation: "neither" };
    for (let i = 0; i < (continuous ? 5400 : 750); i++) {
      now = i * 1000 / 30;
      const part = Math.floor(i / 1080);
      if (i % 1080 === 0) {
        const attention = (["game", "partner", "viewers", "none", "game"] as const)[part]!;
        context = { attention, focus: "normal", participation: attention === "partner" ? "listening" : "neither" };
        const generation = part === 4 ? 2 : 1;
        await request("intent.neutral", attention === "none" ? { op: "clear", generation } : { op: "set", generation, context });
      }
      const segment = Math.floor(i / 750);
      const offset = now - segment * 25_000;
      if (i % 750 === 0) {
        const index = clip ?? (segment % 3);
        input = save ? JSON.parse(await readFile(new URL("gaze-" + index + ".json", output), "utf8")) :
          [{ timeMs: 0, op: "set", generation: 1, seq: 1, bodyRevision: 1, x: 0.2, y: 0.7, strength: 1, ttlMs: 300 }];
      }
      while (input[0] && input[0].timeMs <= offset) {
        const { timeMs, ...payload } = input.shift()!;
        await request("intent.gaze", { ...payload, generation: payload.generation + segment });
      }
      const frame = binding.sample(now);
      frames.push({ neutral: frame.neutral, gaze: frame.gaze });
      contexts.push(context);
      if (context.attention !== "game") expect(frame.gaze).toBeNull();
    }
    expect(frames.some(frame => frame.gaze !== null)).toBe(true);
    if (continuous) {
      expect(frames.some(frame => frame.neutral?.gestureId)).toBe(true);
      expect(frames[3240]?.neutral).toMatchObject({ owner: 0, generation: 0 });
      expect(frames[4320]?.neutral).toMatchObject({ owner: 1, generation: 2 });
    } else {
      expect(frames.every(frame => frame.neutral?.poseId === cinema[clip] && frame.neutral?.gestureId === null)).toBe(true);
    }
    if (save) {
      const name = continuous ? "continuous" : "game-" + clip;
      await writeFile(new URL(name + ".json", output), JSON.stringify(frames));
      if (continuous) await writeFile(new URL("continuous-context.json", output), JSON.stringify(contexts));
    }
  } finally {
    socket?.close();
    binding.release();
    await server.close();
  }
}

it.each([0, 1, 2])("samples cinema pose %i at 30 fps through the live channel", async index => {
  await replay(index);
}, 30_000);

it("samples the distributed neutral library across five settings for three minutes", async () => {
  await replay();
}, 30_000);
