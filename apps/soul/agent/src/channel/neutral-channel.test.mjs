import assert from "node:assert/strict";
import { test } from "node:test";
import { connectChannel } from "./channel-client.mjs";
import { createLazyChannel } from "./cockpit-channel.mjs";

const context = { attention: "game", focus: "focused", participation: "listening" };
const request = { op: "set", generation: 7, context };
const gesture = { generation: 7, gestureId: "brief-glance", context };
const legacy = ["intent.speech", "intent.envelope", "intent.speechStream", "intent.motion"];

function harness({ supportedKinds = [...legacy, "intent.neutral"], reply = "accepted", hello = true, bodyRevision } = {}) {
  const sockets = [];
  class Socket extends EventTarget {
    static CLOSED = 3;
    static CLOSING = 2;
    readyState = 0;
    OPEN = 1;
    sent = [];
    constructor() {
      super();
      sockets.push(this);
      queueMicrotask(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
        if (hello) this.receive({ kind: "server.hello", v: 1, payload: { protocol: 1, supportedKinds, bodyRevision } });
      });
    }
    receive(message) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
    send(text) {
      const message = JSON.parse(text);
      this.sent.push(message);
      const result = ["intent.neutral", "intent.gaze"].includes(message.kind) ? reply : "accepted";
      const response = { v: 1, replyTo: message.id, result };
      if (result === "drop") return this.close();
      if (result === "pending") return;
      if (result === "throw") throw new Error("send failed");
      if (result === "rejected") response.error = { code: "invalidPayload", message: "invalid" };
      if (result === "wrong-version") Object.assign(response, { v: 2, result: "accepted" });
      this.receive(response);
    }
    close() {
      if (this.readyState === Socket.CLOSED) return;
      this.readyState = Socket.CLOSED;
      this.dispatchEvent(new Event("close"));
    }
  }
  const connectImpl = (url, options) => connectChannel(url, {
    ...options, WebSocketImpl: Socket, replyTimeoutMs: 25, helloTimeoutMs: 25
  });
  const channel = createLazyChannel("ws://fixture", { connectImpl });
  return { channel, sockets, connectImpl };
}

const gazeKinds = [...legacy, "intent.gaze"];
const point = { op: "set", generation: 4, seq: 0, x: 0.4, y: 0.7, strength: 1, ttlMs: 300 };
test("gaze requires an open, versioned connection advertising intent.gaze", async () => {
  for (const options of [{ supportedKinds: gazeKinds }, { bodyRevision: 0 }]) {
    const { channel, sockets } = harness(options);
    assert.equal(channel.gazeTarget(), null);
    assert.equal(sockets.length, 0);
    const connecting = channel.connect();
    assert.equal(channel.gazeTarget(), null);
    await connecting;
    assert.equal(channel.gazeTarget(), null);
    assert.deepEqual(sockets[0].sent, []);
    await channel.close();
  }
});

test("gaze pins the original body through a late reply, capability loss and reconnect", async () => {
  const { channel, sockets } = harness({ supportedKinds: gazeKinds, bodyRevision: 0, reply: "pending" });
  await channel.connect();
  const first = channel.gazeTarget();
  const pending = first(point);
  const socket = sockets[0];
  const change = (bodyRevision, supportedKinds = gazeKinds) =>
    socket.receive({ v: 1, kind: "server.capabilities", payload: { protocol: 1, bodyRevision, supportedKinds,
      speechMotions: { performances: {}, attentionTargets: {}, pairs: [] } } });
  assert.deepEqual(socket.sent[0].payload, { ...point, bodyRevision: 0 });
  change(1);
  socket.receive({ v: 1, result: "accepted", replyTo: socket.sent[0].id });
  assert.equal(await pending, "undelivered");
  assert.equal(await first(point), "undelivered");
  const next = channel.gazeTarget();
  assert.notEqual(first, next);
  const clear = { op: "clear", generation: 4, seq: 1 };
  const clearing = next(clear);
  assert.deepEqual(socket.sent[1].payload, { ...clear, bodyRevision: 1 });
  socket.receive({ v: 1, result: "accepted", replyTo: socket.sent[1].id });
  assert.equal(await clearing, "accepted");
  change(2, legacy);
  assert.equal(channel.gazeTarget(), null);
  assert.equal(await next(point), "undelivered");
  assert.equal(socket.sent.length, 2);
  change(3);
  const beforeClose = channel.gazeTarget();
  socket.close();
  assert.equal(channel.gazeTarget(), null);
  await channel.connect();
  assert.equal(await beforeClose(point), "undelivered");
  assert.equal(sockets[1].sent.length, 0);
  assert.equal(await channel.gazeTarget()(point), "undelivered"); // timeout, no retry
  assert.equal((await channel.openSpeech("fresh")).result, "accepted");
  assert.deepEqual(sockets[1].sent.map(m => m.kind), ["intent.gaze", "intent.speechStream"]);
  assert.equal(sockets.length, 2);
  await channel.close();
});

test("unset, idle and connecting states never open, queue, or claim delivery", async () => {
  const { channel, sockets } = harness();
  assert.equal((await channel.sendNeutral(request)).result, "undelivered");
  channel.setUrl(null);
  assert.equal((await channel.sendNeutral(request)).result, "undelivered");
  assert.equal(sockets.length, 0);
  channel.setUrl("ws://fixture");
  const connecting = channel.connect();
  assert.equal((await channel.sendNeutral(request)).result, "undelivered");
  await connecting;
  assert.equal(sockets[0].sent.length, 0);
  await channel.close();
});

for (const [name, options, result, code] of [
  ["old player", { supportedKinds: legacy }, "unsupported", "unknownKind"],
  ["rejection", { reply: "rejected" }, "rejected", "invalidPayload"],
  ["timeout", { reply: "pending" }, "undelivered", "reply_timeout"],
  ["send failure", { reply: "throw" }, "undelivered", "channel_send_failed"],
  ["malformed reply", { reply: "wrong-version" }, "undelivered", "invalid_reply"]
]) {
  test(`${name} leaves concurrent speech and speech motion usable on the same socket`, async () => {
    const { channel, sockets } = harness(options);
    await channel.connect();
    const motion = channel.speechSentencePlayback();
    const pending = channel.sendNeutral(request);
    assert.equal((await channel.openSpeech("u1")).result, "accepted");
    assert.deepEqual(await pending, { result, code, connectionGeneration: 1 });
    assert.equal(channel.connectionStatus(), "connected");
    assert.equal(channel.speechSentencePlayback(), motion);
    assert.equal((await channel.endSpeech("u1")).result, "accepted");
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0].sent.filter((message) => message.kind === "intent.neutral").length,
      result === "unsupported" ? 0 : 1);
    await channel.close();
  });
}

test("oversize state does not reach the shared socket", async () => {
  const { channel, sockets } = harness();
  await channel.connect();
  assert.equal((await channel.sendNeutral({ ...request, bad: "x".repeat(65536) })).code, "neutral_envelope_oversize");
  assert.equal(sockets[0].sent.length, 0);
  assert.equal((await channel.openSpeech("ok")).result, "accepted");
  await channel.close();
});

test("only current, valid gesture events reach passive subscribers", async () => {
  const { channel, sockets } = harness();
  const events = [];
  channel.onNeutralGesture(() => { throw new Error("broken observer"); });
  channel.onNeutralGesture(async () => { throw new Error("broken async observer"); });
  const unsubscribe = channel.onNeutralGesture((event) => events.push(event));
  await channel.connect();
  const report = (payload) => sockets[0].receive({ v: 1, kind: "neutral.gesture", payload });
  report(gesture);
  assert.equal((await channel.sendNeutral(request)).result, "accepted");
  assert.deepEqual(sockets[0].sent[0], { v: 1, id: "req-1", kind: "intent.neutral", payload: request });
  report({ ...gesture, generation: 6 });
  report({ ...gesture, context: {} });
  report({ ...gesture, gestureId: "../unsafe" });
  report({ ...gesture, gestureId: "constructor" });
  report(gesture);
  assert.equal((await channel.sendNeutral({ op: "clear", generation: 7 })).result, "accepted");
  report(gesture);
  unsubscribe();
  await channel.sendNeutral({ ...request, generation: 8 });
  report({ ...gesture, generation: 8 });
  assert.deepEqual(events, [{ ...gesture, connectionGeneration: 1 }]);
  await channel.close();
});

test("a superseded pending request cannot confirm delivery or replay on a new URL", async () => {
  const { channel, sockets } = harness({ reply: "pending" });
  await channel.connect();
  const pending = channel.sendNeutral(request);
  await Promise.resolve();
  assert.equal(sockets[0].sent.length, 1);
  channel.setUrl("ws://replacement");
  sockets[0].receive({ v: 1, replyTo: "req-1", result: "accepted" });
  await channel.connect();
  assert.deepEqual(await pending, { result: "undelivered", connectionGeneration: 1, code: "channel_retired" });
  assert.equal((await channel.sendNeutral(request, 1)).code, "channel_retired");
  assert.equal(sockets[1].sent.length, 0);
  assert.equal(sockets[0].readyState, 3);
  await channel.close();
});

test("close before acknowledgement retires the exact socket and permits a fresh connection", async () => {
  const { channel, sockets } = harness({ reply: "drop" });
  await channel.connect();
  assert.equal((await channel.sendNeutral(request)).result, "undelivered");
  assert.equal(channel.connectionStatus(), "error");
  await channel.connect();
  assert.equal(channel.connectionGeneration(), 2);
  assert.equal(sockets[1].sent.length, 0);
  assert.equal((await channel.sendSpeech([])).result, "accepted");
  await channel.close();
});

test("failed handshakes close sockets for which no handle was returned", async () => {
  for (const options of [{ hello: false }, { supportedKinds: [] }]) {
    const { channel, sockets } = harness(options);
    await assert.rejects(channel.connect());
    assert.equal(sockets[0].readyState, 3);
    assert.equal((await channel.sendNeutral(request)).result, "undelivered");
  }
});
