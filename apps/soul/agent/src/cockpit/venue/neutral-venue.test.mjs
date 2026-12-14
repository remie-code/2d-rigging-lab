import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { createLazyChannel } from "../../channel/cockpit-channel.mjs";
import { formatFireInjection } from "../../mind/fire-injection.mjs";
import { createCockpitServer } from "../cockpit-server.mjs";

const game = { attention: "game", focus: "focused" };
const baseline = { attention: "none", focus: "normal", participation: "neither" };

// 本物の HTTP・場の寿命・耳の束・正本・lazy channel。音声、外部サービスと Player の接続先は全て差し替える。
async function fixture(t, { body = true, decide = async () => game, reply, motionReply } = {}) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let now = 50_000;
  let voice = "idle";
  const h = { frames: [], events: [], judgments: [], fires: [], connections: [] };
  const channel = createLazyChannel("ws://fixture", {
    createMotion: ({ channel }) => ({ ...channel, retire() {} }),
    async connectImpl(_, { connectionGeneration, onTrace }) {
      const peer = {
        onNeutralGesture(fn) { peer.gesture = fn; },
        async sendNeutral(request) {
          h.frames.push(request);
          return reply?.(request, connectionGeneration) ?? { result: "accepted", connectionGeneration };
        },
        sendMotion: motionReply ?? (async () => ({ result: "accepted" })),
        async close() { onTrace("channel.close"); }
      };
      h.connections.push(peer);
      return peer;
    }
  });
  h.channel = channel;
  h.server = createCockpitServer({
    nowImpl: () => now, selfFireInitialEnabled: false,
    channelStatus: () => ({ body, connection: channel.connectionStatus() }),
    neutral: {
      channel, hasBody: () => body, onDiagnostic: (event) => h.events.push(event),
      judge: (input, control) => {
        h.judgments.push(input);
        return decide(input, control);
      }
    },
    streamHooks: {
      connectBody: async () => { if (body) await channel.connect(); },
      closeBody: () => channel.close()
    },
    commentGuard: ({ text }) => ({ pass: text === "通るコメント", kind: "filtered" }),
    pipelineFactory(options) {
      h.buffer = options.transcriptBuffer;
      h.vad = options.onVadEvent;
      return { async start() {}, async dispose() {} };
    },
    experiences: { discord: {
      prepareEntrance: () => ({ ok: true, plan: {}, voiceKind: "aivis" }),
      async openEntrance(_plan, venue) {
        h.buffer = venue.transcriptBuffer;
        const ears = venue.createEars();
        for (const key of ["a", "b"]) ears.add(key, { async dispose() {} });
        h.vad = ears.vadMouth("a");
        h.second = ears.vadMouth("b");
        return { ok: true, ears };
      },
      abortEntrance() {}, closeEntrance() {}, afterOpen() {}, foldAfterOpen() {},
      busyMessage: () => "busy"
    } },
    fireOrchestratorFactory(hooks) {
      h.setVoice = (state) => { voice = state; hooks.onState(state); };
      return {
        getState: () => voice,
        async fire(input) { h.fires.push(input); return { fired: true }; },
        async kill() { h.setVoice("idle"); }, revive() {}, dispose() {}
      };
    }
  });
  const url = await h.server.listen(0);
  t.after(async () => { await h.server.close(); await channel.close(); });
  h.state = async () => (await fetch(url + "/api/state")).json();
  h.eventsStream = () => fetch(url + "/api/events");
  h.post = async (path, payload = {}) => {
    const response = await fetch(url + "/api/" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
    });
    const result = await response.json();
    assert.ok(response.ok, JSON.stringify(result));
    return result;
  };
  h.start = (experience = "stream") => h.post("stream/start", { experience, device: "fixture" });
  h.add = (text, extras) => h.buffer.append({ startMs: 0, endMs: 1, text, ...extras });
  h.tick = async (ms = 10_000) => { now += ms; t.mock.timers.tick(ms); await flush(); };
  return h;
}

for (const experience of ["stream", "discord"]) {
  test(`${experience} 自発OFFで開場直後から送信。耳の重なり・再生・閉場を反映する`, async (t) => {
    const h = await fixture(t);
    const state = await h.start(experience);
    assert.equal(state.selfFire.enabled, false);
    assert.deepEqual(h.frames, [{ op: "set", generation: 1, context: baseline }]);
    assert.deepEqual((await h.state()).neutral, { context: baseline, delivery: "accepted" });
    await h.tick();
    assert.equal(h.judgments.length, 0);
    h.vad({ type: "speechStart" });
    if (experience === "discord") {
      h.second({ type: "speechStart" });
      h.vad({ type: "speechEnd" });
    }
    h.setVoice("thinking");
    h.setVoice("speaking");
    h.setVoice("idle");
    (h.second ?? h.vad)({ type: "speechCancel" });
    await flush();
    assert.deepEqual(h.frames.map((f) => f.context.participation),
      ["neither", "listening", "speaking", "listening", "neither"]);
    h.add("相方の声", { displayName: "参加者", speakerId: "private-id" });
    await h.tick();
    assert.deepEqual(h.judgments[0].recentConversation, ["参加者：相方の声"]);
    assert.deepEqual(h.frames.at(-1).context, { ...game, participation: "neither" });
    assert.equal(h.fires.length, 0);
    const peer = h.connections[0];
    peer.gesture({ connectionGeneration: 1, generation: 1, gestureId: "lean-in", context: h.frames.at(-1).context });
    assert.equal(h.events.at(-1).gestureId, "lean-in");
    assert.equal(h.events.at(-1).type, "neutral");
    assert.doesNotMatch(JSON.stringify(h.events), /private-id|相方の声/);
    assert.equal((await h.post("stream/stop")).neutral, null);
    assert.deepEqual(h.frames.at(-1), { op: "clear", generation: 1 });
    await h.start(experience);
    assert.deepEqual(h.frames.at(-1), { op: "set", generation: 2, context: baseline });
    await h.tick();
    assert.equal(h.judgments.length, 1);
    await h.server.close();
    await flush();
    assert.deepEqual(h.frames.at(-1), { op: "clear", generation: 2 });
  });
}

test("判定は最近の確定文字・選別済みコメント・会話・受理された演技を読むだけで、発話の未読窓を変えない", async (t) => {
  const h = await fixture(t, {
    motionReply: async (intent) => ({ result: intent.performanceId === "refused" ? "rejected" : "accepted" })
  });
  h.channel.onSpeechMotionAccepted(async () => { throw new Error("passive observer"); });
  await h.start();
  h.add("画面に注目");
  h.add("はい", { speaker: "soul" });
  h.add("出来事", { speaker: "event" });
  h.buffer.addGameScreen({ text: "ボス戦", displayOrder: 1, startedAt: 1, lastSeenAt: 2, closedAt: 3, closeReason: "replaced" });
  h.server.ingestChatMessage({ text: "弾くコメント" });
  h.server.ingestChatMessage({ text: "通るコメント" });
  const motion = h.channel.speechSentencePlayback();
  for (const performanceId of ["refused", "shared-laughter"]) {
    const result = await motion.sendMotion({ op: "play", performanceId, attentionTargetId: "partner" });
    assert.equal(result.result, performanceId === "refused" ? "rejected" : "accepted");
  }
  const unread = () => formatFireInjection(h.buffer.all(), { nowMs: 60_000, previousAskSeq: -1 });
  const before = unread();
  await h.tick();
  assert.deepEqual(h.judgments, [{
    context: baseline, recentConversation: ["相方：画面に注目", "本人：はい"],
    gameText: ["ボス戦"], selectedComments: ["通るコメント"], recentPerformance: ["shared-laughter (partner)"]
  }]);
  assert.deepEqual(unread(), before);
  assert.match(before.text, /ボス戦/);
  await h.tick(60_000);
  assert.equal(h.judgments.length, 1);
  h.add("次の話");
  await h.tick();
  assert.deepEqual(h.judgments[1].recentConversation, ["相方：次の話"]);
  assert.deepEqual(h.judgments[1].gameText, []);
  assert.deepEqual(h.judgments[1].recentPerformance, []);
  assert.deepEqual(h.fires, []);
});

test("KILL は判定・演技の遅着を失効させる。判定と送達を待たず手動の発話を許す", async (t) => {
  const judgment = Promise.withResolvers();
  const motion = Promise.withResolvers();
  const h = await fixture(t, {
    decide: () => judgment.promise, motionReply: () => motion.promise,
    reply: (request) => request.op === "set" ? new Promise(() => {}) : null
  });
  await h.start();
  h.add("判定待ち");
  await h.tick();
  assert.equal(h.judgments.length, 1);
  assert.equal((await h.post("fire")).fired, true);
  const pending = h.channel.speechSentencePlayback().sendMotion({ op: "play", performanceId: "old", attentionTargetId: "partner" });
  assert.equal((await h.post("kill", { killed: true })).neutral, null);
  assert.deepEqual(h.frames.at(-1), { op: "clear", generation: 1 });
  h.add("停止中");
  await h.tick();
  assert.equal((await h.post("kill", { killed: false })).neutral.delivery, "pending");
  judgment.resolve(game);
  motion.resolve({ result: "accepted" });
  await pending;
  await h.tick();
  assert.equal(h.judgments.length, 1);
  assert.deepEqual(h.frames.at(-1), { op: "set", generation: 2, context: baseline });
  h.add("再開");
  await h.tick();
  assert.deepEqual(h.judgments[1].recentConversation, ["相方：再開"]);
  assert.deepEqual(h.judgments[1].recentPerformance, []);
});

test("身体なしでも会話ができ、接続や身体用の推論を起こさない", async (t) => {
  const h = await fixture(t, { body: false });
  assert.equal((await h.start()).neutral.delivery, "bodyless");
  h.add("声だけ");
  h.vad({ type: "speechStart" });
  await h.tick();
  assert.equal((await h.post("fire")).fired, true);
  assert.deepEqual(h.connections, []);
  assert.deepEqual(h.judgments, []);
  assert.deepEqual(h.frames, []);
});

test("state と diagnostic SSE で判断・受理・実際の仕草を区別できる", async (t) => {
  const h = await fixture(t);
  const stream = await h.eventsStream();
  const frames = stream.text();
  await h.start();
  h.add("判定の本文");
  await h.tick();
  h.connections[0].gesture({ generation: 1, connectionGeneration: 1, gestureId: "lean-in", context: h.frames.at(-1).context });
  await h.server.close();
  const messages = (await frames).split("\n\n").filter((frame) => frame.startsWith("event: ")).map((frame) => {
    const [event, data] = frame.split("\n");
    return [event.slice(7), JSON.parse(data.slice(6))];
  });
  const neutral = messages.filter(([kind, data]) => kind === "diagnostic" && data.type === "neutral").map(([, data]) => data);
  assert.ok(messages.some(([kind, data]) => kind === "state" && data.neutral?.delivery === "accepted" &&
    data.neutral.context.attention === "game" && data.ears === "listening"));
  assert.ok(neutral.some((d) => d.event === "decision" && d.context.focus === "focused"));
  assert.ok(neutral.some((d) => d.event === "delivery" && d.delivery === "accepted"));
  assert.deepEqual(neutral.filter((d) => d.event === "gesture").map((d) => d.gestureId), ["lean-in"]);
  assert.doesNotMatch(JSON.stringify(neutral), /判定の本文/);
});

test("無言中の接続交代でも現状態だけを再送し、旧接続の判定と仕草は無効になる", async (t) => {
  const judgment = Promise.withResolvers();
  const h = await fixture(t, { decide: () => judgment.promise });
  await h.start();
  h.add("判定中");
  await h.tick();
  const peer = h.connections[0];
  await peer.close();
  assert.equal((await h.state()).neutral.delivery, "undelivered");
  await h.tick(1000);
  judgment.resolve(game);
  peer.gesture({ generation: 1, connectionGeneration: 1, gestureId: "old", context: baseline });
  await flush();
  assert.equal(h.connections.length, 2);
  assert.equal(h.frames.length, 2);
  assert.deepEqual(h.frames.at(-1), { op: "set", generation: 1, context: baseline });
  assert.equal(h.events.some((event) => event.gestureId === "old"), false);
  assert.equal((await h.state()).neutral.delivery, "accepted");
});
