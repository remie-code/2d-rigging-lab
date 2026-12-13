import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createLazyChannel } from "../../channel/cockpit-channel.mjs";
import { createNeutralDriver } from "./neutral-driver.mjs";

const base = { attention: "none", focus: "normal", participation: "neither" };
const game = { attention: "game", focus: "focused" };
const partner = { attention: "partner", focus: "relaxed" };

function harness(t, overrides = {}) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const attempts = [];
  const sends = [];
  const logs = [];
  const changes = [];
  const subscriptions = new Set();
  const input = {
    participation: "neither",
    materials: { revision: 1, recentConversation: ["ボス戦だ"] },
    connection: 1,
    status: "connected",
    connects: 0,
    reads: 0,
    reconnect: async () => { input.connection++; input.status = "connected"; },
    send: async (_request, connectionGeneration) => ({ result: "accepted", connectionGeneration }),
    decide: async () => game,
    ...overrides
  };
  const channel = {
    connectionGeneration: () => input.connection,
    connectionStatus: () => input.status,
    connect() {
      input.connects++;
      return input.reconnect();
    },
    onNeutralGesture(callback) {
      subscriptions.add(callback);
      return () => subscriptions.delete(callback);
    },
    sendNeutral(request, target) {
      sends.push({ ...request, target });
      return input.send(request, target);
    }
  };
  const driver = createNeutralDriver({
    channel,
    judge(materials, { signal }) {
      attempts.push({ materials, signal });
      return input.decide();
    },
    getParticipation: () => input.participation,
    getMaterials: () => { input.reads++; return input.materials; },
    onChange: () => changes.push(driver.snapshot()),
    onDiagnostic: (event) => logs.push(event)
  });
  t.after(() => driver.close());
  return {
    input, driver, sends, logs, changes, attempts, subscriptions,
    async advance(ms) { t.mock.timers.tick(ms); await setImmediate(); }
  };
}

test("sends all axes on open and tracks participation without waiting for a judge or a receipt", async (t) => {
  const pending = Promise.withResolvers();
  const receipt = Promise.withResolvers();
  const { input, driver, sends, changes, attempts, advance } = harness(t, {
    decide: () => pending.promise, send: () => receipt.promise
  });
  driver.open({ bodyless: false });
  assert.deepEqual(sends, [{ op: "set", generation: 1, context: base, target: 1 }]);
  assert.deepEqual(driver.snapshot(), { context: base, delivery: "pending" });
  await advance(9999);
  assert.equal(attempts.length, 0);
  await advance(1);
  assert.deepEqual(attempts[0].materials, { recentConversation: ["ボス戦だ"], context: base });
  input.participation = "listening";
  driver.refreshParticipation();
  driver.refreshParticipation();
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[1].context, { ...base, participation: "listening" });
  input.participation = "speaking";
  pending.resolve(game);
  await setImmediate();
  assert.deepEqual(sends[2].context, { ...game, participation: "speaking" });
  receipt.resolve({ result: "accepted", connectionGeneration: 1 });
  await setImmediate();
  assert.equal(changes.filter((s) => s.delivery === "accepted").length, 1);
  input.participation = "neither";
  await advance(1000);
  assert.deepEqual(driver.snapshot(), { context: { ...game, participation: "neither" }, delivery: "accepted" });
});

test("only fresh changed text triggers a decision, silent expiry keeps the participation axis", async (t) => {
  const { driver, input, attempts, logs, sends, advance } = harness(t);
  input.materials = { revision: 0, recentConversation: [] };
  driver.open({ bodyless: false });
  await advance(10_000);
  assert.equal(attempts.length, 0);
  input.materials = { revision: 1, gameText: ["古い", "現在"] };
  await advance(10_000);
  assert.equal(attempts.length, 1);
  input.materials.revision++;
  await advance(10_000);
  assert.equal(attempts.length, 1, "identical effective input");
  input.materials.gameText.shift();
  input.participation = "listening";
  await advance(19_999);
  assert.deepEqual(driver.snapshot().context, { ...game, participation: "listening" });
  await advance(1);
  assert.deepEqual(driver.snapshot().context, { ...base, participation: "listening" });
  await advance(20_000);
  assert.equal(attempts.length, 1, "expiry and participation are not fresh evidence");
  assert.equal(sends.length, 4);
  assert.equal(logs.filter((e) => e.event === "decision").length, 2);
});

test("failure retains the previous decision, then relaxes without charging retries or logging input", async (t) => {
  const { driver, input, attempts, logs, advance } = harness(t);
  driver.open({ bodyless: false });
  await advance(10_000);
  input.materials = { revision: 2, gameText: ["私的な資料"] };
  input.decide = async () => { throw new Error("機密のエラー本文"); };
  await advance(10_000);
  await advance(10_000);
  assert.deepEqual(driver.snapshot().context, { ...base, ...game });
  await advance(10_000);
  assert.deepEqual(driver.snapshot().context, base);
  assert.equal(attempts.length, 2);
  assert.match(logs.find((e) => e.message.includes("失敗")).message, /保持/);
  assert.doesNotMatch(JSON.stringify(logs), /機密|私的|ボス戦/);
});

test("a stalled decision cannot overwrite the next decision even on the same socket", async (t) => {
  const pending = Promise.withResolvers();
  const { driver, input, attempts, advance } = harness(t, { decide: () => pending.promise });
  driver.open({ bodyless: false });
  await advance(10_000);
  input.decide = async () => partner;
  input.materials = { revision: 2, selectedComments: ["休憩しよう"] };
  await advance(10_000);
  assert.ok(attempts[0].signal.aborted);
  assert.equal(attempts.length, 2);
  pending.resolve(game);
  await setImmediate();
  assert.deepEqual(driver.snapshot().context, { ...base, ...partner });
});

test("KILL and close clear exactly once, unsubscribe and invalidate early and late callbacks", async (t) => {
  const pending = Promise.withResolvers();
  const result = Promise.withResolvers();
  const { input, driver, sends, attempts, subscriptions, logs, advance } = harness(t, {
    decide: () => pending.promise, send: () => result.promise
  });
  driver.open({ bodyless: false });
  const [oldListener] = subscriptions;
  await advance(10_000);
  driver.close();
  driver.close();
  assert.equal(driver.snapshot(), null);
  assert.equal(subscriptions.size, 0);
  assert.ok(attempts[0].signal.aborted);
  await advance(20_000);
  assert.equal(input.reads, 1);
  input.send = async () => ({ result: "rejected", connectionGeneration: 1 });
  const beforeResume = logs.length;
  driver.open({ bodyless: false });
  pending.resolve(game);
  result.resolve({ result: "accepted", connectionGeneration: 1 });
  await setImmediate();
  assert.deepEqual(driver.snapshot(), { context: base, delivery: "rejected" });
  assert.ok(logs.slice(beforeResume).every((event) => event.generation === 2));
  oldListener({ generation: 1, connectionGeneration: 1, gestureId: "stale", context: base });
  assert.equal(logs.filter((e) => e.event === "gesture").length, 0);
  assert.deepEqual(sends.map(({ op, generation }) => [op, generation]), [["set", 1], ["clear", 1], ["set", 2]]);
  input.decide = async () => partner;
  await advance(10_000);
  assert.deepEqual(driver.snapshot().context, { ...base, ...partner });
  driver.close();
  assert.deepEqual(sends.at(-1), { op: "clear", generation: 2, target: 1 });
  await setImmediate();
  assert.equal(logs.at(-1).event, "clear");
  assert.equal(logs.at(-1).delivery, "rejected");
});

test("a socket replaced by speech invalidates both decision and receipt before the next poll", async (t) => {
  const result = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const { driver, input, sends, advance, logs, subscriptions } = harness(t, { decide: () => pending.promise });
  driver.open({ bodyless: false });
  await advance(10_000);
  assert.equal(driver.snapshot().delivery, "accepted");
  input.connection = 2;
  assert.equal(driver.snapshot().delivery, "undelivered");
  pending.resolve(game);
  input.send = () => result.promise;
  await advance(1000);
  assert.deepEqual(sends[1], { op: "set", generation: 1, target: 2, context: base });
  input.connection = 3;
  result.resolve({ result: "accepted", connectionGeneration: 2 });
  await setImmediate();
  assert.equal(driver.snapshot().delivery, "undelivered");
  input.send = async () => ({ result: "accepted", connectionGeneration: 3 });
  await advance(1000);
  assert.equal(sends[2].target, 3);
  assert.equal(driver.snapshot().delivery, "accepted");
  const [gesture] = subscriptions;
  const actual = { generation: 1, connectionGeneration: 3, gestureId: "nod", context: { ...game, participation: "listening" } };
  gesture({ ...actual, connectionGeneration: 2 });
  gesture({ ...actual, generation: 2 });
  gesture(actual);
  const gestures = logs.filter((e) => e.event === "gesture");
  assert.equal(gestures.length, 1);
  assert.deepEqual(gestures[0].context, actual.context);
  assert.match(gestures[0].message, /nod.*ゲーム.*集中.*聞き手/);
  input.connection = 4;
  driver.close();
  assert.equal(sends.length, 3, "never clear a different socket");
});

test("silent reconnect is rate limited and only sends the current state", async (t) => {
  const { driver, input, sends, advance, attempts } = harness(t);
  driver.open({ bodyless: false });
  await advance(10_000);
  input.status = "error";
  assert.equal(driver.snapshot().delivery, "undelivered");
  const reconnect = input.reconnect;
  input.reconnect = async () => { throw new Error("offline"); };
  await advance(1000);
  input.participation = "speaking";
  driver.refreshParticipation();
  input.participation = "listening";
  await advance(9999);
  assert.equal(input.connects, 1);
  assert.equal(attempts.length, 1);
  input.reconnect = reconnect;
  await advance(1);
  assert.equal(input.connects, 2);
  assert.equal(sends.length, 3);
  assert.deepEqual(sends.at(-1), {
    op: "set", generation: 1, target: 2, context: { ...game, participation: "listening" }
  });
  assert.equal(driver.snapshot().delivery, "accepted");
});

test("a reconnect finishing after stop cannot publish or rearm the timer", async (t) => {
  const pending = Promise.withResolvers();
  const { driver, input, sends, advance } = harness(t, { reconnect: () => pending.promise });
  driver.open({ bodyless: false });
  input.status = "error";
  await advance(1000);
  driver.close();
  input.status = "connected";
  input.connection = 2;
  pending.resolve();
  await advance(30_000);
  assert.equal(input.connects, 1);
  assert.equal(input.reads, 0);
  assert.equal(sends.length, 1);
  assert.equal(driver.snapshot(), null);
});

test("unsupported player skips judgment and further sets until the next connection", async (t) => {
  const { driver, input, attempts, sends, advance } = harness(t, {
    send: async () => ({ result: "unsupported", connectionGeneration: 1 })
  });
  driver.open({ bodyless: false });
  await setImmediate();
  input.participation = "speaking";
  await advance(10_000);
  assert.equal(driver.snapshot().delivery, "unsupported");
  assert.equal(attempts.length, 0);
  assert.equal(sends.length, 1);
  input.connection++;
  input.send = async () => ({ result: "accepted", connectionGeneration: 2 });
  await advance(1000);
  assert.deepEqual(sends.at(-1).context, { ...base, participation: "speaking" });
  assert.equal(driver.snapshot().delivery, "accepted");
});

test("bodyless venues keep participation local without reading text or touching a player", async (t) => {
  const { driver, input, attempts, sends, advance, subscriptions } = harness(t, { status: "error" });
  driver.open({ bodyless: true });
  input.participation = "listening";
  await advance(60_000);
  assert.deepEqual(driver.snapshot(), { delivery: "bodyless", context: { ...base, participation: "listening" } });
  assert.equal(subscriptions.size, 0);
  driver.close();
  assert.deepEqual([input.connects, input.reads, attempts.length, sends.length], [0, 0, 0, 0]);
});

test("lost receipts stay unconfirmed, stale acks cannot supersede newer rejection", async (t) => {
  const late = Promise.withResolvers();
  const { driver, input, sends, advance } = harness(t, {
    send: async () => { throw new Error("reply_timeout"); }
  });
  driver.open({ bodyless: false });
  await advance(1000);
  assert.equal(driver.snapshot().delivery, "undelivered");
  assert.equal(input.connects, 0);
  assert.equal(sends.length, 1);
  input.send = () => late.promise;
  input.participation = "listening";
  driver.refreshParticipation();
  input.send = async () => ({ result: "rejected", connectionGeneration: 1 });
  input.participation = "speaking";
  driver.refreshParticipation();
  await setImmediate();
  late.resolve({ result: "accepted", connectionGeneration: 1 });
  await advance(1000);
  assert.equal(driver.snapshot().delivery, "rejected");
  assert.equal(sends.length, 3);
  assert.equal(input.connects, 0);
});

test("a pending neutral update and clear never block speech or retire its shared lazy channel", async (t) => {
  const receipt = Promise.withResolvers();
  const calls = [];
  const channel = createLazyChannel("ws://fixture", {
    async connectImpl() {
      calls.push("connect");
      return {
        async sendNeutral({ op }) { calls.push(op); return receipt.promise; },
        async openSpeech() { calls.push("speech"); return { result: "accepted" }; },
        async close() { calls.push("close"); }
      };
    }
  });
  await channel.connect();
  const driver = createNeutralDriver({
    channel, judge: null, getMaterials: () => ({}), getParticipation: () => "neither"
  });
  t.after(async () => { driver.close(); await channel.close(); });
  driver.open({ bodyless: false });
  assert.equal((await channel.openSpeech("one")).result, "accepted");
  driver.close();
  assert.equal((await channel.openSpeech("two")).result, "accepted");
  receipt.resolve({ result: "undelivered", connectionGeneration: 1, code: "reply_timeout" });
  await setImmediate();
  assert.deepEqual(calls, ["connect", "set", "speech", "clear", "speech"]);
  assert.equal(channel.connectionStatus(), "connected");
});
