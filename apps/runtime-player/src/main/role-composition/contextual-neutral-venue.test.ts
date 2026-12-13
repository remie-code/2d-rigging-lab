import { expect, it, vi } from "vitest";
import type { NeutralContext } from "../control-channel/neutral-context";
import { neutralMotionWeight } from "../control-channel/neutral-motion-assets";
import { venue } from "./contextual-neutral-venue-fixture";

const baseline = { attention: "none", focus: "normal", participation: "neither" } as const;
const game = { attention: "game", focus: "focused" } as const;
const partner = { attention: "partner", focus: "normal" } as const;
const accepted = (context: NeutralContext) => ({ neutral: { context, delivery: "accepted" } });
type Fixture = Awaited<ReturnType<typeof venue>>;

async function beginSpeech(h: Fixture) {
  await h.send("fire");
  await h.waitFor({ playbackId: expect.any(String), spoken: ["一緒に笑おう。"] });
  await h.send("audio", "started");
}

async function endSpeech(h: Fixture) {
  await h.send("audio", "ended");
  return h.waitFor({ fireResult: { fired: true } });
}

for (const [experience, decision] of [["stream", game], ["discord", partner]] as const) {
  it(`${experience} carries silent attention from Cockpit to real frames and the actual gesture back to Soul`, async () => {
    const h = await venue();
    const feed = await fetch((await h.send("state")).eventsUrl);
    expect(await h.send("start", experience)).toMatchObject({
      selfFire: { enabled: false }, stream: { phase: "open", experience }
    });
    await h.waitFor(accepted(baseline));
    expect(h.channel.current).toMatchObject({ generation: 1, context: baseline });
    await h.send("vad", [0, "speechStart"]);
    if (experience === "discord") {
      await h.send("vad", [1, "speechStart"]);
      await h.send("vad", [0, "speechEnd"]);
    }
    await h.waitFor(accepted({ ...baseline, participation: "listening" }));
    await h.send("append", "ここで待って");
    if (experience === "stream") await h.send("screen");
    await h.advance(10_000);
    await h.waitFor({ judgments: [{ input: {
      recentConversation: ["相方：ここで待って"], gameText: experience === "stream" ? ["城門"] : [],
      selectedComments: experience === "stream" ? ["ここが難しい"] : []
    } }] });
    await h.send("decide", { index: 0, ...decision });
    const context = { ...decision, participation: "listening" } as const;
    await h.waitFor(accepted(context));
    expect(h.channel.current?.context).toEqual(context);

    await h.advance(1500);
    const logs = await h.logs();
    expect(logs.filter(row => row.event === "neutral_motion.assets")).toEqual([]);
    const gestures = logs.filter(row => row.event === "neutral.gesture");
    const pose = gestures.find(row => row.mode === "sustained" && row.neutralContext?.attention === context.attention);
    expect(pose).toMatchObject({ generation: 1, neutralContext: context });
    const asset = h.snapshot.motions.find(item => item.id === pose!.gestureId)!;
    expect(neutralMotionWeight(asset, context)).toBeGreaterThan(0);
    const frame = await h.advance(asset.clip.durationMs);
    expect(frame.values.param_face_angle_x).toBeCloseTo(asset.clip.tracks!.param_face_angle_x!.at(-1)![1]);
    if (asset.stageAxes?.y === "target") {
      expect(frame.stage?.stageYOffsetPx).toBeCloseTo(asset.clip.stage!.y!.at(-1)![1]);
    }
    const state = await h.waitFor({ events: expect.arrayContaining([
      expect.objectContaining({ event: "decision", context }),
      expect.objectContaining({ event: "gesture", gestureId: pose!.gestureId, generation: 1, context })
    ]) });
    expect(state.events.filter(e => e.event === "gesture").map(e => [e.gestureId, e.context]))
      .toEqual(gestures.map(row => [row.gestureId, row.neutralContext]));
    expect(JSON.stringify([logs, state.events])).not.toMatch(/ここで待って|private-speaker|城門|ここが難しい|除外する文/);
    expect(state.judgments).toHaveLength(1);
    expect(state.asks).toHaveLength(0);
    await h.send("vad", [experience === "discord" ? 1 : 0, "speechEnd"]);
    await h.waitFor(accepted({ ...context, participation: "neither" }));
    expect(await h.send("stop")).toMatchObject({ neutral: null, stream: { phase: "closed" } });
    await vi.waitFor(() => expect(h.channel.current).toBeNull());
    const released = await h.advance(425);
    expect(released.values.param_face_angle_x ?? 0).toBe(0);
    expect(released.stage).toBeNull();
    await h.close();
    const diagnostics = (await feed.text()).split("\n\n").filter(event => event.startsWith("event: diagnostic\n"))
      .map(event => JSON.parse(event.split("\n")[1]!.slice(6)));
    expect(diagnostics.filter(d => d.type === "neutral" && d.event === "gesture"))
      .toEqual(state.events.filter(e => e.event === "gesture"));
  });
}

it("plays speech during a pending judgment and resumes neutral motion in the latest context", async () => {
  const h = await venue();
  await h.send("start", "stream");
  await h.waitFor(accepted(baseline));
  await h.send("append", "門が開いたよ");
  await h.advance(10_000);
  await h.waitFor({ judgments: [{ aborted: false }] });
  await h.send("decide", { index: 0, ...partner });
  await h.waitFor(accepted({ ...partner, participation: "neither" }));
  await h.send("append", "そろそろ出発");
  await h.advance(10_000);
  await h.waitFor({ judgments: [{}, { aborted: false }] });
  await h.send("vad", [0, "speechStart"]);
  await h.waitFor(accepted({ ...partner, participation: "listening" }));
  await beginSpeech(h);
  const speaking = await h.waitFor({
    ...accepted({ ...partner, participation: "speaking" }),
    motion: "accepted",
    judgments: [{}, { aborted: false }],
    replies: expect.arrayContaining([
      { kind: "intent.speechStream", result: "accepted" }, { kind: "intent.motion", result: "accepted" }
    ])
  });
  expect(JSON.stringify(speaking.asks)).toContain("そろそろ出発");
  await h.send("decide", { index: 1, ...game });
  await h.waitFor(accepted({ ...game, participation: "speaking" }));
  const laugh = await h.advance(600);
  expect(laugh.values.param_mouth_open).toBeGreaterThan(0);
  expect(laugh.values.param_mouth_vowel_a).toBeGreaterThan(0);
  expect(laugh.values.param_shared_laughter).toBeGreaterThan(0.8);
  await endSpeech(h);
  await h.waitFor({ ...accepted({ ...game, participation: "listening" }), sections: ["accepted"] });
  const mid = await h.advance(2500);
  expect(mid.values.param_shared_laughter).toBeGreaterThan(0);
  expect((await h.logs()).some(row => row.neutralContext?.attention === "game")).toBe(false);
  const after = await h.advance(7000);
  expect(after.values.param_shared_laughter ?? 0).toBe(0);
  expect(after.values.param_mouth_open ?? 0).toBe(0);
  await h.waitFor({
    events: expect.arrayContaining([expect.objectContaining({
      event: "gesture", context: { ...game, participation: "listening" }
    })]),
    judgments: [{}, {}, { input: { recentPerformance: ["shared-laughter (partner)"] } }]
  });
  await h.send("stop");
});

it("interrupts a moving pose with real speech, then releases speech, mouth and venue on KILL", async () => {
  const h = await venue();
  await h.send("start", "discord");
  await h.waitFor(accepted(baseline));
  await h.send("append", "おかえり");
  const moving = await h.advance(875);
  const gesture = (await h.logs()).find(row => row.event === "neutral.gesture");
  expect(gesture).toMatchObject({ mode: "sustained", generation: 1 });
  const clip = h.snapshot.motions.find(asset => asset.id === gesture!.gestureId)!.clip;
  expect(clip.durationMs).toBeGreaterThan(875);
  expect(moving.values.param_face_angle_x).not.toBeCloseTo(clip.tracks!.param_face_angle_x!.at(-1)![1]);
  await beginSpeech(h);
  await h.waitFor({ ...accepted({ ...baseline, participation: "speaking" }), motion: "accepted" });
  const interrupted = await h.advance(600);
  expect(interrupted.values.param_shared_laughter).toBeGreaterThan(0.8);
  expect(interrupted.values.param_mouth_open).toBeGreaterThan(0);
  await h.send("kill", true);
  await h.waitFor({ neutral: null, fireResult: { fired: false }, sections: ["accepted"] });
  expect(h.channel.current).toBeNull();
  const stopped = await h.advance(425);
  expect(stopped.values.param_shared_laughter ?? 0).toBe(0);
  expect(stopped.values.param_mouth_open ?? 0).toBe(0);
  expect(stopped.stage).toBeNull();
  await h.send("kill", false);
  await h.waitFor(accepted(baseline));
  await h.advance(1500);
  await h.waitFor({ events: expect.arrayContaining([expect.objectContaining({ event: "gesture", generation: 2 })]) });
  await h.send("stop");
});

it("retires KILL and closed venue judgments even after resume or switching to another experience", async () => {
  const h = await venue();
  await h.send("start", "discord");
  await h.waitFor(accepted(baseline));
  await h.send("append", "停止直前");
  await h.advance(10_000);
  await h.waitFor({ judgments: [{ aborted: false }] });
  const first = h.channel.current!;
  await h.send("kill", true);
  await h.waitFor({ neutral: null, events: expect.arrayContaining([expect.objectContaining({
    event: "clear", delivery: "accepted", generation: 1
  })]) });
  expect(h.channel.current).toBeNull();
  await h.send("append", "停止中");
  await h.send("kill", false);
  await h.waitFor(accepted(baseline));
  expect(h.channel.current).toMatchObject({ generation: 2, connectionGeneration: first.connectionGeneration });
  expect(first.reportGesture("retired")).toBe(false);
  await h.send("decide", { index: 0, ...game });
  await h.send("append", "再開後");
  await h.advance(10_000);
  await h.waitFor({ judgments: [{ aborted: true }, { input: { recentConversation: ["相方：再開後"] } }] });
  await h.send("stop");
  await h.send("start", "stream");
  await h.waitFor(accepted(baseline));
  await h.send("decide", { index: 1, ...partner });
  await h.advance(10_000);
  const state = await h.waitFor({ ...accepted(baseline), judgments: [{ aborted: true }, { aborted: true }] });
  expect(h.channel.current).toMatchObject({ generation: 3, context: baseline });
  expect(state.events.filter(e => e.event === "decision" || e.gestureId === "retired")).toEqual([]);
  await h.send("stop");
});

it("holds a failed judgment, reconnects without a voice request and relaxes after the last success expires", async () => {
  const h = await venue();
  await h.send("start", "stream");
  await h.waitFor(accepted(baseline));
  await h.send("append", "一緒に見てる");
  await h.advance(10_000);
  await h.send("decide", { index: 0, ...game });
  const watching = { ...game, participation: "neither" } as const;
  await h.waitFor(accepted(watching));
  await h.send("append", "次の行");
  await h.advance(10_000);
  await h.send("decide", { index: 1 });
  await h.waitFor({ ...accepted(watching), events: expect.arrayContaining([expect.objectContaining({
    event: "decision", message: expect.stringContaining("失敗")
  })]) });
  const previous = h.channel.current!;
  await h.server.close();
  expect(h.channel.current).toBeNull();
  await h.waitFor({ connection: "error", neutral: { delivery: "undelivered" } });
  await h.advance(1000);
  await h.waitFor({ connection: "error", connectionGeneration: 2 });
  await h.send("vad", [0, "speechStart"]);
  await h.send("url", await h.open());
  await h.advance(9000);
  expect(h.channel.current).toBeNull();
  await h.advance(1000);
  const listening = { ...game, participation: "listening" } as const;
  await h.waitFor({ ...accepted(listening), connectionGeneration: 3 });
  expect(h.channel.current).toMatchObject({ generation: 1, context: listening });
  expect(h.channel.current!.connectionGeneration).toBeGreaterThan(previous.connectionGeneration);
  expect(previous.reportGesture("expired")).toBe(false);
  await h.advance(9000);
  const state = await h.waitFor(accepted({ ...baseline, participation: "listening" }));
  expect(state.events).toContainEqual(expect.objectContaining({
    event: "gesture", context: listening, connectionGeneration: 3
  }));
  expect(state.asks).toEqual([]);
  expect(state.judgments).toHaveLength(2);
  await h.send("stop");
});

for (const mode of ["bodyless", "unsupported"] as const) {
  it(`keeps a full manual voice turn working when neutral delivery is ${mode}`, async () => {
    const h = await venue(mode);
    await h.send("start", "discord");
    await h.waitFor({ neutral: { delivery: mode, context: baseline } });
    await h.send("append", "聞こえるかな");
    await h.advance(10_000);
    await beginSpeech(h);
    await h.waitFor({ neutral: { delivery: mode, context: { participation: "speaking" } } });
    if (mode === "unsupported") await h.waitFor({ motion: "accepted" });
    const voice = await h.advance(600);
    const state = await endSpeech(h);
    expect(state.judgments).toEqual([]);
    expect(h.channel.current).toBeNull();
    if (mode === "bodyless") {
      expect(state.connectionGeneration).toBe(0);
      expect(state.replies).toEqual([]);
    } else {
      expect(state.replies.some(reply => reply.kind === "intent.neutral")).toBe(false);
      expect(voice.values.param_mouth_open).toBeGreaterThan(0);
      expect(voice.values.param_shared_laughter).toBeGreaterThan(0);
    }
    await h.send("stop");
  });
}

it("plays a speech-only cockpit on a current Player while its neutral loop stays standalone", async () => {
  const h = await venue("legacy");
  await h.send("start", "stream");
  await h.send("append", "声が届くかな");
  await h.advance(10_000);
  await beginSpeech(h);
  await h.waitFor({ motion: "accepted" });
  const frame = await h.advance(600);
  expect(frame.values.param_mouth_open).toBeGreaterThan(0);
  expect(frame.values.param_shared_laughter).toBeGreaterThan(0);
  const state = await endSpeech(h);
  expect(state.events).toEqual([]);
  expect(state.replies.some(reply => reply.kind === "intent.neutral")).toBe(false);
  expect(h.channel.current).toBeNull();
  const standalone = (await h.logs()).find(row => row.event === "neutral.gesture");
  expect(standalone).toMatchObject({ neutralContext: baseline });
  expect(standalone).not.toHaveProperty("generation");
  await h.send("stop");
});
