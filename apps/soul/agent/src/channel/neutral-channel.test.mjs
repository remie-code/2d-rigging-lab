import assert from "node:assert/strict";
import { test } from "node:test";
import { connectChannel } from "./channel-client.mjs";
import { createLazyChannel } from "./cockpit-channel.mjs";

const context = { attention: "game", focus: "focused", participation: "listening" };
const request = { op: "set", generation: 7, context };
const gesture = { generation: 7, gestureId: "brief-glance", context };
const legacy = ["intent.speech", "intent.envelope", "intent.speechStream", "intent.motion"];

function harness({ supportedKinds = [...legacy, "intent.neutral"], reply = "accepted", hello = true } = {}) {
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
        if (hello) this.receive({ kind: "server.hello", v: 1, payload: { protocol: 1, supportedKinds } });
      });
    }
    receive(message) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
    send(text) {
      const message = JSON.parse(text);
      this.sent.push(message);
      const result = message.kind === "intent.neutral" ? reply : "accepted";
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
