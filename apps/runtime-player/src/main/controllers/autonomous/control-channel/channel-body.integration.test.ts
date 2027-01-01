import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import { createStageThreeDChannel, type ChannelBody, type StageThreeDMotionEvent } from "./channel-body";
import { NeutralChannelState } from "./channel-neutral-state";
import { GazeChannelState } from "./channel-gaze-state";
import { RuntimePlayerControlChannelServer } from "./channel-server";
import { createControlChannelWebSocketUrl } from "./channel-url";
import { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import { loadSpeechMotionSnapshot, type SpeechMotionLibrary } from "./speech-motion-assets";

const capabilities = {
  speechIds: ["greet"], neutralIds: [], faceRoles: ["Blink"],
  gaze: false, fingers: false, legs: false, chinRight: false
};
const key = { generation: 1, sectionIndex: 0 };
const play = { ...key, op: "play", performanceId: "welcome", attentionTargetId: "partner" };
const timeline = [
  { timeMs: 0, vowel: "a", s: 1 }, { timeMs: 200, vowel: "i", s: 0.75 },
  { timeMs: 400, vowel: "u", s: 0.6 }, { timeMs: 600, vowel: "e", s: 0.5 },
  { timeMs: 800, vowel: "o", s: 0.9 }
] as const;
let root: string;
let library: SpeechMotionLibrary;
let now: number;
let server: RuntimePlayerControlChannelServer;
let store: RuntimePlayerControlChannelOverlayStore;
let body: ChannelBody;
let neutral: NeutralChannelState;
let gaze: GazeChannelState;
let url: string;
const sockets: WebSocket[] = [];
const events: StageThreeDMotionEvent[] = [];

function attach(screen = false) {
  const channel = createStageThreeDChannel(library, store, () => body, next => {
    body = next;
    server.setBody(next);
  }, { neutral, gaze, random: () => 0 });
  return channel.bind(screen ? { ...capabilities, gaze: true, neutralIds: ["screen", "blink"] } : capabilities,
    event => events.push(event));
}

function attachTwoD() {
  const ids = ["mouth-open", "mouth-vowel-a", "mouth-vowel-i", "mouth-vowel-u", "mouth-vowel-e", "mouth-vowel-o"] as const;
  const slots: RuntimePlayerMappingSlot[] = ids.map(slotId => ({
    slotId, label: slotId, group: "mouth",
    target: { parameterId: slotId, displayName: slotId, min: 0, max: 1, default: 0 },
    enabled: true, invert: false, strength: 1, status: "mapped", warningMessages: []
  }));
  const parameters = [{ parameterId: "arm", displayName: "Arm", min: 0, max: 1, default: 0 }];
  store.bindNeutralMotionModel(parameters, slots);
  body = { kind: "2d", snapshot: library.forTwoD(parameters, slots), parameters, slots };
  server.setBody(body);
}

function detach(reason?: "stop") {
  body = null;
  server.setBody(null, reason);
}

function connect() {
  const socket = new WebSocket(url);
  sockets.push(socket);
  let id = 0;
  const messages: unknown[] = [];
  const pending: ((value: unknown) => void)[] = [];
  socket.addEventListener("message", event => {
    const message: unknown = JSON.parse(String(event.data));
    const read = pending.shift();
    if (read) read(message);
    else messages.push(message);
  });
  function receive() {
    return messages.length ? Promise.resolve(messages.shift()) : new Promise<unknown>(resolve => pending.push(resolve));
  }
  return {
    socket, receive,
    async request(kind: string, payload: unknown, rejection?: string) {
      const requestId = String(++id);
      socket.send(JSON.stringify({ v: 1, id: requestId, kind, payload }));
      expect(await receive()).toMatchObject(rejection
        ? { replyTo: requestId, result: "rejected", error: { code: rejection } }
        : { replyTo: requestId, result: "accepted" });
    }
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "channel-body-"));
  const write = async (folder: string, id: string, fields: object) => {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, id + ".json"), JSON.stringify({ version: 1, id, ...fields }));
  };
  await write("speech-motions", "welcome", {
    description: "Welcome", targets: { partner: "greet" },
    clips: { greet: { entry: "lead-in", durationMs: 400, fixed: { arm: 1 } } }
  });
  await write("performance-bindings/3d", "welcome", { targets: { partner: "greet" } });
  await write("stage3d-motions/speech", "greet", {
    kind: "speech", durationMs: 500,
    entry: { cueMs: 0, holdMs: 0, hipsMs: 250, trunkMs: 250, neckMs: 250, headMs: 250,
      faceMs: 100, fingersMs: 150, releaseMs: 250 },
    tracks: [{ target: "face.Blink", keys: [{ timeMs: 0, value: [1] }] }]
  });
  library = await loadSpeechMotionSnapshot(root, () => {});
  await library.archiveSettled;
  events.length = 0;
  now = 10_000;
  body = null;
  store = new RuntimePlayerControlChannelOverlayStore();
  neutral = new NeutralChannelState();
  gaze = new GazeChannelState(neutral);
  server = new RuntimePlayerControlChannelServer({
    port: 0, overlayStore: store, neutral, gaze, body, nowMs: () => now
  });
  const state = await server.open();
  if (state.kind === "closed") throw new Error("Could not start channel");
  url = createControlChannelWebSocketUrl({ port: state.port, token: server.token });
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
});

it("updates an early connection and delivers ordered 3D controls without a tick, rejecting old revisions", async () => {
  const { request, receive } = connect();
  const empty = { performances: {}, attentionTargets: {}, pairs: [] };
  expect(await receive()).toMatchObject({ kind: "server.hello", payload: { bodyRevision: 0, speechMotions: empty } });
  await request("intent.speech", { timeline }, "slotNotWritable");
  const binding = attach();
  expect(await receive()).toMatchObject({ kind: "server.capabilities", payload: {
    bodyRevision: 1, speechMotions: { performances: { welcome: "Welcome" },
      pairs: [{ performanceId: "welcome", attentionTargetId: "partner", clipId: "greet" }] }
  } });
  const begin = { ...key, op: "begin" };
  await request("intent.motion", begin, "invalidPayload");
  await request("intent.motion", { ...begin, bodyRevision: 0 }, "invalidPayload");
  const motion = (payload: object, rejection?: string) => request("intent.motion", { bodyRevision: 1, ...payload }, rejection);
  await motion(begin);
  await motion({ ...key, op: "play", stageY: [[0, 1]] }, "invalidPayload");
  await motion({ ...play, attentionTargetId: "game" }, "invalidPayload");
  await motion(play);
  await motion(play);
  await motion({ ...key, op: "cancel" });
  await motion(play);
  expect(events).toEqual([
    { ...begin, owner: 1 }, { ...play, owner: 1, clipId: "greet" }, { ...key, op: "cancel", owner: 1 }
  ]);
  await motion({ ...begin, sectionIndex: 1 });
  await motion(play);
  await motion({ ...play, sectionIndex: 1 });
  await motion({ ...key, op: "end", sectionIndex: 1 });
  await motion({ ...key, op: "cancel", sectionIndex: 1 });
  expect(events.slice(3).map(event => event.op)).toEqual(["begin", "play", "end", "cancel"]);
  binding.release();
  expect(await receive()).toMatchObject({ kind: "server.capabilities", payload: { bodyRevision: 2, speechMotions: empty } });
  await motion(begin, "invalidPayload");
});

const game = { op: "set", generation: 7,
  context: { attention: "game", participation: "neither", focus: "normal" } } as const;
const point = { op: "set", generation: 2, seq: 1, x: 0.3, y: 0.6, strength: 0.9, ttlMs: 300, bodyRevision: 1 };

it("keeps one speech clock through 2D, an empty interval, 3D and back, retiring body inputs", async () => {
  attachTwoD();
  const { request, receive } = connect();
  const pair = { performanceId: "welcome", attentionTargetId: "partner", clipId: "greet" };
  const catalog = (bodyRevision: number, selected: boolean) => ({
    kind: bodyRevision === 1 ? "server.hello" : "server.capabilities",
    payload: { bodyRevision, speechMotions: { pairs: selected ? [pair] : [] } }
  });
  expect(await receive()).toMatchObject(catalog(1, true));
  await request("intent.neutral", game);
  await request("intent.gaze", point);
  await request("intent.motion", { ...key, op: "begin" });
  await request("intent.motion", play);
  const speech = (op: string, extra = {}) => request("intent.speechStream", { op, utteranceId: "reply", ...extra });
  const reference = new RuntimePlayerControlChannelOverlayStore();
  reference.setSpeech(timeline, now);
  await speech("open");
  await speech("append", { timeline: timeline.slice(0, 2) });
  now += 100;
  expect(store.snapshot(now)).toEqual(reference.snapshot(now));
  expect(store.resolveSpeechMotionModelParameters(now, { arm: 0 }).arm).toBeGreaterThan(0);
  detach();
  expect(await receive()).toMatchObject(catalog(2, false));
  expect(gaze.sample(now)).toBeNull();
  expect(store.resolveSpeechMotionModelParameters(now, { arm: 0 }).arm).toBe(0);
  await request("intent.motion", { ...play, bodyRevision: 1 }, "invalidPayload");
  await request("intent.set", { slotId: "mouth-open", value: 1 }, "slotNotWritable");
  await request("intent.envelope", { slotId: "mouth-open", peak: 1, attackMs: 20, sustainMs: 20, decayMs: 20 }, "slotNotWritable");
  await speech("append", { timeline: timeline.slice(2, 4) });
  now += 360;
  const binding = attach(true);
  expect(await receive()).toMatchObject(catalog(3, true));
  const values = reference.snapshot(now);
  const sample = binding.sample(now);
  expect(sample.mouth).toEqual({ open: values["mouth-open"], a: values["mouth-vowel-a"], i: values["mouth-vowel-i"],
    u: values["mouth-vowel-u"], e: values["mouth-vowel-e"], o: values["mouth-vowel-o"] });
  expect(sample.mouth.u).toBeGreaterThan(0);
  expect(sample.gaze).toBeNull();
  await request("intent.gaze", { ...point, seq: 2 }, "invalidPayload");
  await request("intent.motion", play, "invalidPayload");
  await request("intent.motion", { ...key, op: "begin", bodyRevision: 3 });
  await request("intent.motion", { ...play, bodyRevision: 3 });
  expect(events.map(event => event.op)).toEqual(["begin", "play"]);
  binding.release();
  expect(await receive()).toMatchObject(catalog(4, false));
  await speech("append", { timeline: timeline.slice(4) });
  await speech("end");
  now += 420;
  attachTwoD();
  expect(await receive()).toMatchObject(catalog(5, true));
  await request("intent.motion", { ...play, bodyRevision: 3 }, "invalidPayload");
  expect(binding.sample(now).mouth.open).toBe(0);
  binding.release();
  expect(store.snapshot(now)).toEqual(reference.snapshot(now));
  expect(store.snapshot(now)["mouth-vowel-o"]).toBeGreaterThan(0);
  expect(store.snapshot(now + 600)).toEqual({});
});

it("accepts speech and interruption while retrying an unavailable child, but stops on explicit unload", async () => {
  const { request, receive } = connect();
  await receive();
  const open = { op: "open", utteranceId: "retry" };
  const append = { ...open, op: "append", timeline };
  await request("intent.speechStream", open, "slotNotWritable");
  const old = attach();
  await receive();
  old.release();
  await receive();
  await request("intent.speechStream", open);
  detach();
  await request("intent.speechStream", append);
  now += 460;
  const resumed = attach();
  await receive();
  expect(resumed.sample(now).mouth.u).toBeGreaterThan(0);
  resumed.release();
  await receive();
  await request("intent.set", { slotId: "mouth-open", value: 0 });
  await request("intent.speechStream", { ...append, timeline: [{ timeMs: 900, vowel: "a", s: 1 }] });
  now += 450;
  const quiet = attach();
  await receive();
  expect(quiet.sample(now).mouth.open).toBe(0);
  quiet.release();
  await receive();
  await request("intent.speech", { timeline });
  now += 300;
  expect(store.snapshot(now)["mouth-vowel-i"]).toBeGreaterThan(0);
  detach("stop");
  expect(store.snapshot(now)).toEqual({});
  await request("intent.speech", { timeline }, "slotNotWritable");
  await request("intent.speechStream", open, "slotNotWritable");
  const next = attach();
  await receive();
  expect(next.sample(now).mouth.open).toBe(0);
  await request("intent.speechStream", open);
  await request("intent.speechStream", append);
  detach("stop");
  await receive();
  expect(store.speechStreamCursor()).toBeNull();
  await request("intent.speechStream", append, "slotNotWritable");
});

it("keeps the speech owner through empty intervals and rejects stale control on the returned 2D body", async () => {
  const binding = attach();
  const old = connect();
  await old.receive();
  const current = connect();
  await current.receive();
  const open = { op: "open", utteranceId: "same" };
  await old.request("intent.speechStream", open);
  await current.request("intent.speechStream", open);
  await current.request("intent.speechStream", { ...open, op: "append", timeline: timeline.slice(0, 2) });
  binding.release();
  for (const phase of ["empty", "2d"]) {
    if (phase === "2d") attachTwoD();
    await old.receive();
    await current.receive();
    await old.request("intent.speech", { timeline }, "invalidPayload");
    await old.request("intent.speechStream", open, "invalidPayload");
    await old.request("intent.speechStream", { ...open, op: "append", timeline: timeline.slice(2) });
    await old.request("intent.speechStream", { ...open, op: "end" });
    await old.request("intent.set", { slotId: "mouth-open", value: 0 });
    expect(store.speechStreamCursor()).toMatchObject({ utteranceId: "same", moraCount: 2 });
  }
  await old.request("intent.envelope", { slotId: "mouth-open", peak: 0.1, attackMs: 20, sustainMs: 20, decayMs: 20 });
  const disconnected = new Promise<void>(resolve => {
    const unsubscribe = server.onEvent(event => {
      if (event.kind === "disconnected") { unsubscribe(); resolve(); }
    });
  });
  old.socket.close();
  await disconnected;
  await current.request("intent.speechStream", { ...open, op: "append", timeline: timeline.slice(2) });
  expect(store.speechStreamCursor()?.moraCount).toBe(5);
  expect(store.snapshot(now + 840)["mouth-vowel-o"]).toBeGreaterThan(0);
});

it("expires stalled or disconnected streams even when no body ticks during the gap", async () => {
  attachTwoD();
  const client = connect();
  await client.receive();
  const open = { op: "open", utteranceId: "reply" };
  await client.request("intent.speechStream", open);
  await client.request("intent.speechStream", { ...open, op: "append", timeline });
  detach();
  await client.receive();
  now += 3500;
  await client.request("intent.speechStream", { ...open, op: "append", timeline: [{ timeMs: 3600, vowel: "a", s: 1 }] });
  expect(store.speechStreamCursor()).toBeNull();
  expect(store.snapshot(now)).toEqual({});
  await client.request("intent.speechStream", open);
  await client.request("intent.speechStream", { ...open, op: "append", timeline });
  now += 100;
  client.socket.close();
  await vi.waitFor(() => expect(store.speechStreamCursor()).toBeNull());
  now += 400;
  const binding = attach();
  expect(binding.sample(now).mouth.open).toBe(0);
});

it("limits screen reactions to the current body, scene owner and live observation sequence", async () => {
  const binding = attach(true);
  const first = connect();
  expect(await first.receive()).toMatchObject({ payload: { supportedKinds: expect.arrayContaining(["intent.gaze"]) } });
  await first.request("intent.gaze", point, "invalidPayload");
  await first.request("intent.neutral", game);
  expect(binding.sample(now).gaze).toBeNull();
  const send = (payload: object, rejection?: string) => first.request("intent.gaze", { ...point, ...payload }, rejection);
  await send({});
  for (const invalid of [{}, { seq: 0 }, { generation: 1, seq: 10 }, { seq: 2, bodyRevision: undefined },
    { seq: 2, bodyRevision: 0 }, { seq: 2, ttlMs: 0 }]) await send(invalid, "invalidPayload");
  await send({ seq: 2 });
  expect(binding.sample(now + 299).gaze).toMatchObject({ x: 0.3, y: 0.6, strength: 0.9 });
  now += 300;
  expect(binding.sample(now).gaze).toBeNull();
  await send({ seq: 2 }, "invalidPayload");
  await send({ seq: 3 });
  await first.request("intent.gaze", { op: "clear", bodyRevision: 1, generation: 2, seq: 4 });
  expect(binding.sample(now).gaze).toBeNull();
  await send({ seq: 3 }, "invalidPayload");
  await first.request("intent.neutral", { ...game, context: { ...game.context, attention: "viewers" } });
  await send({ seq: 5 });
  expect(binding.sample(now).gaze).toBeNull();
  await first.request("intent.neutral", game);
  expect(binding.sample(now).gaze).toBeNull();
  await send({ generation: 3, seq: 0 });
  expect(binding.sample(now).gaze).not.toBeNull();
  const other = connect();
  await other.receive();
  const held = binding.sample(now).gaze;
  await other.request("intent.gaze", point, "invalidPayload");
  await other.request("intent.gaze", { op: "clear", generation: 9, seq: 1, bodyRevision: 1 }, "invalidPayload");
  expect(binding.sample(now).gaze).toEqual(held);
  await send({ generation: 3, seq: 1, x: 0.2 });
  expect(binding.sample(now).gaze?.x).toBe(0.2);
  await other.request("intent.neutral", game);
  expect(binding.sample(now).gaze).toBeNull();
  await other.request("intent.gaze", point);
  await send({ generation: 9 }, "invalidPayload");
  const next = attach(true);
  expect(await other.receive()).toMatchObject({ kind: "server.capabilities", payload: { bodyRevision: 2 } });
  expect(next.sample(now).gaze).toBeNull();
  await other.request("intent.gaze", { ...point, seq: 2 }, "invalidPayload");
  await other.request("intent.gaze", { ...point, seq: 2, bodyRevision: 2 });
  expect(next.sample(now).gaze).not.toBeNull();
  expect(binding.sample(now).gaze).toBeNull();
  other.socket.close();
  await vi.waitFor(() => expect(next.sample(now).gaze).toBeNull());
  attach();
  expect(await first.receive()).toMatchObject({ payload: { bodyRevision: 2 } });
  expect(await first.receive()).toMatchObject({ payload: { supportedKinds: expect.not.arrayContaining(["intent.gaze"]) } });
  await send({ bodyRevision: 3 }, "unknownKind");
});

it("reports only an actual start for the selected temporary gesture and keeps its posture through speech", async () => {
  const dir = join(root, "stage3d-motions", "neutral");
  await mkdir(dir);
  for (const [id, kind] of [["screen", "sustained"], ["blink", "temporary"]]) {
    await writeFile(join(dir, id + ".json"), JSON.stringify({
      version: 1, id, kind, description: id, weight: 1, cooldownMs: 0, when: { attention: ["game"] },
      durationMs: 500, entry: { cueMs: 0, holdMs: 0, hipsMs: 250, trunkMs: 250, neckMs: 250,
        headMs: 250, faceMs: 100, fingersMs: 150, releaseMs: 250 },
      tracks: [{ target: "face.Blink", keys: [{ timeMs: 0, value: [0] }, { timeMs: 250, value: [1] },
        { timeMs: 500, value: [0] }] }]
    }));
  }
  library = await loadSpeechMotionSnapshot(root, () => {});
  await library.archiveSettled;
  const binding = attach(true);
  const { request, receive } = connect();
  await receive();
  await request("intent.neutral", game);
  const pose = { owner: 1, generation: 7, poseId: "screen", gestureId: null };
  expect(binding.sample(now).neutral).toEqual({ ...pose, selectionSeq: 1 });
  now += 8000;
  const started = { owner: 1, generation: 7, selectionSeq: 2, gestureId: "blink" };
  expect(binding.sample(now).neutral).toEqual({ ...started, poseId: "screen" });
  for (const invalid of [{ owner: 2 }, { generation: 8 }, { selectionSeq: 1 }, { gestureId: "screen" }]) {
    binding.gestureStarted({ ...started, ...invalid });
  }
  await request("intent.neutral", game);
  binding.sample(now);
  binding.gestureStarted(started);
  binding.gestureStarted(started);
  expect(await receive()).toEqual({ v: 1, kind: "neutral.gesture",
    payload: { generation: 7, context: game.context, gestureId: "blink" } });
  await request("intent.motion", { ...key, op: "begin" });
  await request("intent.motion", play);
  await request("intent.motion", { ...key, op: "end" });
  expect(binding.sample(now).neutral).toEqual({ ...pose, selectionSeq: 3 });
  now += 500;
  binding.sample(now);
  now += 8000;
  expect(binding.sample(now).neutral?.gestureId).toBeNull();
  now += 24_000;
  expect(binding.sample(now).neutral).toEqual({ ...pose, selectionSeq: 4, gestureId: "blink" });
  binding.gestureStarted(started);
  await request("intent.neutral", { op: "clear", generation: 7 });
  binding.gestureStarted({ ...started, selectionSeq: 4 });
  expect(binding.sample(now).neutral).toBeNull();
  await request("intent.neutral", { ...game, generation: 8 });
  expect(binding.sample(now).neutral).toEqual({ ...pose, generation: 8, selectionSeq: 5 });
});

it("samples all vowels from the speech clock, honors interruption, and ignores a late append and a stale binding", async () => {
  const binding = attach();
  const { request, receive } = connect();
  await receive();
  expect(binding.sample(now)).toEqual({
    mouth: { a: 0, i: 0, u: 0, e: 0, o: 0, open: 0 }, neutral: null, gaze: null
  });
  const stream = (op: string, extra: object = {}, rejection?: string) =>
    request("intent.speechStream", { op, utteranceId: "one", ...extra }, rejection);
  await stream("open");
  await stream("append", { timeline });
  await stream("append", { timeline }, "invalidPayload");
  const sample = (delta: number) => {
    now += delta;
    const mouth = binding.sample(now).mouth;
    expect(mouth.a + mouth.i + mouth.u + mouth.e + mouth.o).toBeCloseTo(mouth.open, 12);
    return mouth;
  };
  for (const vowel of ["a", "i", "u", "e", "o"] as const) {
    expect(sample(vowel === "a" ? 80 : 200)[vowel]).toBeGreaterThan(0);
  }
  await request("intent.set", { slotId: "mouth-open", value: 1 }, "slotNotWritable");
  await request("intent.envelope", { slotId: "mouth-open", peak: 1, attackMs: 20, sustainMs: 20, decayMs: 20 }, "slotNotWritable");
  await request("intent.set", { slotId: "mouth-open", value: 0, ttlMs: 400 });
  expect(store.speechStreamCursor()).toBeNull();
  await stream("append", { timeline: [{ timeMs: 1000, vowel: "a", s: 1 }] });
  expect(sample(50).open).toBeGreaterThan(0);
  expect(sample(350).open).toBe(0);
  await stream("open");
  await stream("append", { timeline });
  await stream("end");
  expect(sample(100).open).toBeGreaterThan(0);
  expect(sample(1600).open).toBe(0);
  const next = attach();
  await receive();
  await request("intent.speech", { timeline });
  binding.release();
  expect(binding.sample(now + 100).mouth.open).toBe(0);
  expect(next.sample(now + 100).mouth.open).toBeGreaterThan(0);
  next.release();
  expect(next.sample(now + 100).mouth.open).toBe(0);
});

it("cancels only the disconnected 3D owner's motion and closes its active mouth", async () => {
  const binding = attach();
  const first = connect();
  await first.receive();
  await first.request("intent.motion", { ...key, op: "begin" });
  const second = connect();
  await second.receive();
  await second.request("intent.motion", { ...key, op: "begin" });
  await second.request("intent.motion", play);
  await second.request("intent.speechStream", { op: "open", utteranceId: "second" });
  await second.request("intent.speechStream", { op: "append", utteranceId: "second", timeline });
  const closed = new Promise<void>(resolve => first.socket.addEventListener("close", () => resolve()));
  first.socket.close();
  await closed;
  now += 100;
  expect(binding.sample(now).mouth.open).toBeGreaterThan(0);
  expect(events.map(event => event.op)).toEqual(["begin", "begin", "play"]);
  second.socket.close();
  await vi.waitFor(() => expect(events.at(-1)).toEqual({ ...key, owner: 2, op: "cancel" }));
  expect(store.speechStreamCursor()).toBeNull();
  expect(binding.sample(now + 400).mouth.open).toBe(0);
});

it("keeps a newer 3D utterance through an older socket's late open, speech, interruption and disconnect", async () => {
  const binding = attach();
  const first = connect();
  await first.receive();
  const second = connect();
  await second.receive();
  const open = { op: "open", utteranceId: "current" };
  await first.request("intent.speechStream", { ...open, utteranceId: "previous" });
  await second.request("intent.speechStream", open);
  await second.request("intent.speechStream", { ...open, op: "append", timeline: timeline.slice(0, 2) });
  await first.request("intent.speechStream", { ...open, utteranceId: "late" }, "invalidPayload");
  await first.request("intent.speech", { timeline }, "invalidPayload");
  await first.request("intent.set", { slotId: "mouth-open", value: 0, ttlMs: 400 });
  await first.request("intent.speechStream", { ...open, op: "end" });
  const disconnected = new Promise<void>(resolve => {
    const unsubscribe = server.onEvent(event => {
      if (event.kind === "disconnected") { unsubscribe(); resolve(); }
    });
  });
  first.socket.close();
  await disconnected;
  expect(store.speechStreamCursor()).toMatchObject({ utteranceId: "current", moraCount: 2 });
  now += 100;
  expect(binding.sample(now).mouth.open).toBeGreaterThan(0);
  await second.request("intent.speechStream", { ...open, op: "append", timeline: timeline.slice(2) });
  expect(store.speechStreamCursor()?.moraCount).toBe(5);
  now += 750;
  expect(binding.sample(now).mouth.o).toBeGreaterThan(0);
  await second.request("intent.speechStream", { ...open, op: "end" });
  expect(store.speechStreamCursor()).toBeNull();
  expect(binding.sample(now + 1000).mouth.open).toBe(0);
});

it("accepts legacy motion requests when the 2D model was already selected at connection", async () => {
  const parameters = [{ parameterId: "arm", displayName: "Arm", min: 0, max: 1, default: 0 }];
  server.setBody({ kind: "2d", snapshot: library.forTwoD(parameters, []), slots: [], parameters });
  const { request, receive } = connect();
  expect(await receive()).toMatchObject({ kind: "server.hello", payload: {
    speechMotions: { pairs: [{ performanceId: "welcome", attentionTargetId: "partner", clipId: "greet" }] }
  } });
  await request("intent.motion", { ...key, op: "begin" });
  await request("intent.motion", play);
  expect(store.resolveSpeechMotionModelParameters(now + 250, { arm: 0 }).arm).toBe(1);
  expect(events).toEqual([]);
});

it("lets the Soul sentence client select an approved 3D pair and open its speech stream", async () => {
  await writeFile(join(root, "performance-bindings/3d/welcome.json"),
    JSON.stringify({ version: 1, id: "welcome", targets: { game: "greet" } }));
  library = await loadSpeechMotionSnapshot(root, () => {});
  await library.archiveSettled;
  attach();
  const driver = new URL("../../../../../../soul/agent/src/test-support/speech-motion-assets-fixture.mjs", import.meta.url);
  const child = fork(driver, [url, "welcome"], { execArgv: [] });
  try {
    const [result] = await once(child, "message");
    expect(result).toMatchObject({
      description: "Welcome", result: "accepted", speech: "accepted",
      decision: { kind: "selected", performanceId: "welcome", attentionTargetId: "game" },
      pair: { performanceId: "welcome", attentionTargetId: "game", clipId: "greet" }
    });
    expect(events).toEqual([
      { ...key, owner: 1, op: "begin" },
      { ...play, owner: 1, clipId: "greet", attentionTargetId: "game" }
    ]);
    expect(store.speechStreamCursor()?.utteranceId).toBe("external-motion-test");
  } finally {
    child.kill();
  }
});
