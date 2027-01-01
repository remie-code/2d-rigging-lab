import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import reviewed from "../../../../../../../discussion/ai-cohost/experiments/motion-library-astra-63/reviewed.json";
import { bindAutonomousThreeD } from "../../../role-composition/autonomous-three-d";
import type { ThreeDAutonomousChannel } from "../../../stage/three-d/three-d-runtime";
import { createStageThreeDChannel, type ChannelBody } from "./channel-body";
import { RuntimePlayerControlChannelServer } from "./channel-server";
import { createControlChannelWebSocketUrl } from "./channel-url";
import { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import { loadSpeechMotionSnapshot, type SpeechMotionLibrary } from "./speech-motion-assets";

const laughPair = { performanceId: "shared-laughter", attentionTargetId: "partner", clipId: "shared-laughter-partner-v1" };
const ponderPair = { performanceId: "wonder-nuances--ponder", attentionTargetId: "game", clipId: "wonder-ponder-v1" };
const pairs = [
  { performanceId: "interest", attentionTargetId: "partner", clipId: "interest" },
  { performanceId: "interest", attentionTargetId: "game", clipId: "game-curiosity-v1" },
  laughPair,
  { performanceId: "startled-recoil", attentionTargetId: "game", clipId: "startled-recoil-game-v1" },
  { performanceId: "startled-recoil", attentionTargetId: "viewers", clipId: "startled-recoil-game-v1" },
  ponderPair,
  { performanceId: "wry-headshake", attentionTargetId: "game", clipId: "wry-headshake-v1" },
  { performanceId: "wry-headshake", attentionTargetId: "viewers", clipId: "wry-headshake-v1" }
];
const capabilities = {
  speechIds: [...new Set(pairs.map(pair => pair.clipId))], neutralIds: [],
  faceRoles: ["Blink", "EyeSmile", "Wink.L", "Wink.R", "MouthSmile", "Startled", "WrySmile", "MouthFlat"],
  gaze: true, fingers: true, sleeves: true, legs: true, chinRight: true
};
const allPairs = reviewed.flatMap(({ performanceId, targets, clipId }) =>
  targets.map(attentionTargetId => ({ performanceId, attentionTargetId, clipId })));
const fullCapabilities = { ...capabilities, speechIds: reviewed.map(item => item.clipId) };
let profile: string;
let library: SpeechMotionLibrary;
let combined: SpeechMotionLibrary;

function install(folder: string) {
  return cp(new URL("../../../../../assets/" + folder, import.meta.url), join(profile, folder), { recursive: true });
}

beforeAll(async () => {
  profile = await mkdtemp(join(tmpdir(), "stage3d-speech-"));
  await Promise.all(["performances", "performance-bindings/3d", "stage3d-motions/speech"].map(install));
  library = await loadSpeechMotionSnapshot(profile, () => {});
  await library.archiveSettled;
  await install("speech-motions");
  combined = await loadSpeechMotionSnapshot(profile, () => {});
  await combined.archiveSettled;
});

afterAll(async () => {
  await rm(profile, { recursive: true, force: true });
});

it("publishes only the eight original pairs when the model approves just six clips", () => {
  expect(library.catalog.pairs).toEqual([]);
  const threeD = library.forThreeD(capabilities);
  expect(threeD.catalog.pairs).toHaveLength(8);
  expect(threeD.catalog.pairs).toEqual(expect.arrayContaining(pairs));
  expect(Object.keys(threeD.catalog.performances)).toHaveLength(5);
  for (const id of Object.keys(threeD.catalog.performances)) {
    expect(threeD.catalog.definitionArchive?.definitions[id]?.status).toBe("saved");
  }
  expect(combined.catalog.pairs).toHaveLength(63);
  expect(combined.forThreeD(capabilities).catalog).toEqual(threeD.catalog);
  for (const pair of pairs) {
    const { performanceId, attentionTargetId, clipId } = pair;
    expect(combined.catalog.pairs).toContainEqual(pair);
    expect(threeD.catalog.performances[performanceId]).toBe(combined.catalog.performances[performanceId]);
    expect(threeD.resolve(performanceId, attentionTargetId)).toEqual({ clipId });
  }
});

it("keeps all reviewed selections and their 3D history when legacy 2D is installed", async () => {
  const threeD = library.forThreeD(fullCapabilities);
  const mixed = combined.forThreeD(fullCapabilities);
  const catalog = threeD.catalog;
  expect(new Set(fullCapabilities.speechIds).size).toBe(52);
  expect(allPairs).toHaveLength(63);
  expect(Object.keys(catalog.performances)).toHaveLength(44);
  expect(catalog.performances).toEqual(combined.catalog.performances);
  expect(mixed.catalog).toEqual(catalog);
  for (const view of [catalog, combined.catalog]) {
    expect(view.pairs).toHaveLength(63);
    expect(view.pairs).toEqual(expect.arrayContaining(allPairs));
  }
  const hashes = new Map(reviewed.map(item => [item.clipId, item.sha256]));
  for (const { performanceId, attentionTargetId, clipId } of allPairs) {
    expect(threeD.resolve(performanceId, attentionTargetId)).toEqual({ clipId });
    expect(mixed.resolve(performanceId, attentionTargetId)).toEqual({ clipId });
    const legacy = combined.resolve(performanceId, attentionTargetId);
    if ("reason" in legacy) throw new Error(legacy.reason);
    expect(createHash("sha256").update(JSON.stringify(legacy.clip)).digest("hex"), clipId).toBe(hashes.get(clipId));
  }
  const archive = catalog.definitionArchive!;
  expect(Object.keys(archive.definitions)).toHaveLength(44);
  for (const [id, description] of Object.entries(catalog.performances)) {
    const entry = archive.definitions[id]!;
    expect(entry.status, id).toBe("saved");
    const bytes = await readFile(join(archive.directory, entry.sha256 + ".json"));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(entry.sha256);
    const saved = JSON.parse(bytes.toString("utf8"));
    const targets = Object.fromEntries(allPairs.filter(pair => pair.performanceId === id)
      .map(pair => [pair.attentionTargetId, pair.clipId]));
    expect(saved.body).toBe("3d");
    expect(saved.performance).toEqual({ version: 1, id, description });
    expect(saved.binding).toEqual({ version: 1, id, targets });
    expect(Object.keys(saved.clips).sort()).toEqual([...new Set(Object.values(targets))].sort());
  }
});

function absentFaceRole(feature: string, clipId: string) {
  const faceRoles = capabilities.faceRoles.filter(role => role !== feature);
  return { feature, absent: { faceRoles }, removed: [clipId] };
}

it.each([
  { feature: "legs", absent: { legs: false }, removed: capabilities.speechIds },
  { feature: "fingers", absent: { fingers: false }, removed: capabilities.speechIds },
  { feature: "gaze", absent: { gaze: false }, removed: capabilities.speechIds },
  { feature: "chin contact", absent: { chinRight: false }, removed: ["wonder-ponder-v1"] },
  { feature: "forward lean approval", absent: { speechIds: capabilities.speechIds.filter(id => id !== "game-curiosity-v1") },
    removed: ["game-curiosity-v1"] },
  absentFaceRole("MouthFlat", "startled-recoil-game-v1"),
  absentFaceRole("Startled", "startled-recoil-game-v1"),
  absentFaceRole("WrySmile", "wry-headshake-v1"),
  absentFaceRole("EyeSmile", "shared-laughter-partner-v1")
])("excludes exactly the affected targets without $feature", ({ absent, removed }) => {
  const view = library.forThreeD({ ...capabilities, ...absent });
  const expected = pairs.filter(pair => !removed.includes(pair.clipId));
  expect(view.catalog.pairs).toHaveLength(expected.length);
  expect(view.catalog.pairs).toEqual(expect.arrayContaining(expected));
  expect(Object.keys(view.catalog.performances).sort()).toEqual([...new Set(expected.map(pair => pair.performanceId))].sort());
  for (const { performanceId, attentionTargetId, clipId } of pairs) {
    expect("clipId" in view.resolve(performanceId, attentionTargetId)).toBe(!removed.includes(clipId));
  }
});

it.each([
  { model: "limited", approved: capabilities, selections: pairs },
  { model: "full", approved: fullCapabilities, selections: allPairs }
])("forwards every $model model selection through the live socket and Stage timer", async ({ approved, selections }) => {
  const store = new RuntimePlayerControlChannelOverlayStore();
  let body: ChannelBody = null;
  const server = new RuntimePlayerControlChannelServer({ port: 0, overlayStore: store, body });
  const channel = createStageThreeDChannel(library, store, () => body, next => {
    body = next;
    server.setBody(next);
  });
  const sendEvent = vi.fn<ThreeDAutonomousChannel["sendEvent"]>().mockReturnValue(true);
  const sendFrame = vi.fn<ThreeDAutonomousChannel["sendFrame"]>().mockReturnValue(true);
  const driver: ThreeDAutonomousChannel = {
    async activate({ root, speech }) {
      expect(root).toBe(join(profile, "stage3d-motions"));
      expect(speech).toHaveLength(52);
      for (const id of fullCapabilities.speechIds) {
        const bytes = await readFile(join(root, "speech", id + ".json"));
        expect(speech).toContainEqual({ id, sha256: createHash("sha256").update(bytes).digest("hex") });
      }
      return approved;
    },
    sendEvent, sendFrame
  };
  const context = {
    manifest: { manifestPath: "m", directoryPath: "d", modelName: "m", packageId: "p", sha256: "0".repeat(64) },
    isCurrent: () => true, fail: vi.fn()
  };
  let release: (() => void) | undefined;
  let socket: WebSocket | undefined;
  try {
    const state = await server.open();
    if (state.kind === "closed") throw new Error("Could not start channel");
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: 10_000 });
    release = await bindAutonomousThreeD({ autonomous: driver }, context, channel);
    const client = new WebSocket(createControlChannelWebSocketUrl({ port: state.port, token: server.token }));
    socket = client;
    const receive = async () => JSON.parse((await once(client, "message"))[0].data);
    const hello = await receive();
    expect(hello).toMatchObject({ kind: "server.hello", payload: {
      bodyRevision: 1, speechMotions: { pairs: expect.arrayContaining(selections) }
    } });
    expect(hello.payload.speechMotions.pairs).toHaveLength(selections.length);
    expect(hello.payload.speechMotions).toEqual(library.forThreeD(approved).catalog);
    let requestId = 0;
    async function request(payload: object) {
      const id = String(++requestId);
      client.send(JSON.stringify({ v: 1, id, kind: "intent.motion", payload: { bodyRevision: 1, ...payload } }));
      expect(await receive()).toEqual({ v: 1, replyTo: id, result: "accepted" });
    }
    const sentence = (generation: number, sectionIndex: number) => ({
      begin: () => request({ generation, sectionIndex, op: "begin" }),
      play: ({ performanceId, attentionTargetId }: typeof pairs[number]) =>
        request({ generation, sectionIndex, op: "play", performanceId, attentionTargetId }),
      end: () => request({ generation, sectionIndex, op: "end" }),
      cancel: () => request({ generation, sectionIndex, op: "cancel" })
    });
    const ponder = sentence(1, 0);
    await ponder.begin();
    vi.advanceTimersByTime(32);
    expect(sendFrame.mock.calls.length).toBeGreaterThan(1);
    await ponder.play(ponderPair);
    vi.advanceTimersByTime(3600);
    const laugh = sentence(1, 1);
    await laugh.begin();
    await laugh.play(laughPair);
    await laugh.play(laughPair);
    await ponder.cancel();
    await laugh.end();
    vi.advanceTimersByTime(160);
    await laugh.play(laughPair);
    await laugh.cancel();
    await laugh.cancel();
    const frames = sendFrame.mock.calls.length;
    const repeat = sentence(1, 2);
    await repeat.begin();
    await repeat.play(laughPair);
    await repeat.end();
    const next = sentence(2, 0);
    await next.begin();
    await repeat.begin();
    await repeat.cancel();
    await next.play(laughPair);
    await next.cancel();
    expect(sendFrame).toHaveBeenCalledTimes(frames);
    const expected = (generation: number, sectionIndex: number, ...ops: Array<string | typeof pairs[number]>) =>
      ops.map(op => ({ owner: 1, generation, sectionIndex, ...(typeof op === "string" ? { op } : { op: "play", ...op }) }));
    expect(sendEvent.mock.calls.map(([event]) => event)).toEqual([
      ...expected(1, 0, "begin", ponderPair),
      ...expected(1, 1, "begin", laughPair, "end", "cancel"),
      ...expected(1, 2, "begin", laughPair, "end"),
      ...expected(2, 0, "begin", laughPair, "cancel")
    ]);
    sendEvent.mockClear();
    for (const [section, pair] of selections.entries()) {
      const current = sentence(3, section);
      await current.begin();
      await current.play(pair);
      await current.end();
      vi.advanceTimersByTime(11_000);
      expect(sendEvent.mock.calls.map(([event]) => event)).toEqual(expected(3, section, "begin", pair, "end"));
      sendEvent.mockClear();
    }
    expect(context.fail).not.toHaveBeenCalled();
  } finally {
    socket?.close();
    release?.();
    vi.useRealTimers();
    await server.close();
  }
});
