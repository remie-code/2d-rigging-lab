import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createVisionHistory,
  normalizeVisionHistorySettings
} from "./vision-history.mjs";

function image(jpegBase64, capturedAtMs, windowIdentity = "12:345") {
  return { jpegBase64, capturedAtMs, windowIdentity, width: 2, height: 1, elapsedMs: 0 };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function setup() {
  let clock = 1000;
  let capture = (_title, options) => image(options.background ? String(clock) : "now", clock);
  const timers = new Set();
  const requests = [];
  const vision = createVisionHistory({
    captureImpl(title, options) {
      requests.push({ title, ...options });
      return capture(title, options);
    },
    nowImpl: () => clock,
    setIntervalImpl(fn, intervalMs) {
      const timer = { fn, intervalMs };
      timers.add(timer);
      return timer;
    },
    clearIntervalImpl: (timer) => timers.delete(timer)
  });
  return {
    ...vision,
    timers,
    requests,
    setCapture: (impl) => { capture = impl; },
    move: (ms) => { clock += ms; },
    async tick(ms) {
      clock += ms;
      for (const timer of timers) timer.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
  };
}

const summarize = (result) => result.frames.map(({ jpegBase64, offsetMs }) => [jpegBase64, offsetMs]);

test("default sampling selects distinct frames around the request time and always takes a fresh frame", async () => {
  const h = setup();
  h.setSource("stream", "Game");
  await h.tick(0);
  await h.tick(500);
  await h.tick(500);
  h.move(180);
  assert.deepEqual(summarize(await h.capture("Game")), [["1000", -1180], ["1500", -680], ["now", 0]]);
  const { signal, ...options } = h.requests.at(-1);
  assert.equal(signal.aborted, false);
  assert.deepEqual(options, {
    title: "Game", background: false, includeWindowIdentity: true, includeCaptureTimestamp: true
  });
});

test("one frame and absent sources schedule no periodic work; invalid settings use per-field defaults", async () => {
  const h = setup();
  assert.deepEqual(normalizeVisionHistorySettings({ frameCount: 1, intervalMs: "500" }), { frameCount: 1, intervalMs: 500 });
  assert.deepEqual(normalizeVisionHistorySettings({ frameCount: 7, intervalMs: 2000 }), { frameCount: 3, intervalMs: 2000 });
  assert.deepEqual(normalizeVisionHistorySettings(null), { frameCount: 3, intervalMs: 500 });
  h.setSource("stream", "Game", { frameCount: 1 });
  await h.tick(5000);
  assert.equal(h.timers.size, 0);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(summarize(await h.capture("Game")), [["now", 0]]);
  h.setSource("stream", null);
  assert.equal((await h.capture("Game")).error.kind, "notFound");
  assert.equal(h.requests.length, 1);
});

test("an unfinished sample is skipped, and foreground work starts without waiting", async () => {
  const h = setup();
  const slow = deferred();
  const foreground = deferred();
  h.setCapture((_title, { background }) => background ? slow.promise : foreground.promise);
  h.setSource("stream", "Game");
  await h.tick(500);
  await h.tick(500);
  const reply = h.capture("Game");
  assert.deepEqual(h.requests.map(({ background }) => background), [true, false]);
  assert.equal((await h.capture("Game")).error.kind, "failed");
  await h.tick(500);
  foreground.resolve(image("fresh", 2500));
  assert.deepEqual(summarize(await reply), [["fresh", 0]]);
  assert.equal(h.requests.length, 2);
  slow.resolve(image("late", 1900));
  await h.tick(0);
});

test("uses capture timestamps rather than dispatch or result time, and skips empty time slots", async () => {
  const h = setup();
  h.setCapture((_title, { background }) => background ? image("delayed capture", 1470) : image("fresh", 2190));
  h.setSource("stream", "Game");
  // The image was taken 470 ms after the scheduled sampling request.
  await h.tick(1000);
  assert.deepEqual(summarize(await h.capture("Game")), [["delayed capture", -720], ["fresh", 0]]);
});

test("a failed fresh capture returns its error and a disappeared window clears old history", async () => {
  const h = setup();
  h.setSource("stream", "Game");
  await h.tick(0);
  h.move(500);
  const timeout = { error: { kind: "timeout", message: "slow capture" } };
  h.setCapture(() => timeout);
  assert.equal(await h.capture("Game"), timeout);
  const missing = { error: { kind: "notFound", message: "disappeared" } };
  h.setCapture(() => missing);
  await h.tick(0);
  h.setCapture(() => image("reappeared", 1500));
  assert.deepEqual(summarize(await h.capture("Game")), [["reappeared", 0]]);
  h.setCapture(() => { throw new Error("unavailable"); });
  assert.deepEqual(await h.capture("Game"), { error: { kind: "failed", message: "unavailable" } });
});

test("same-title windows are isolated by the identity reported by the capture backend", async () => {
  const h = setup();
  h.setSource("stream", "Game");
  await h.tick(0);
  h.move(500);
  h.setCapture(() => image("other handle", 1500, "12:678"));
  assert.deepEqual(summarize(await h.capture("Game")), [["other handle", 0]]);
  await h.tick(0);
  h.move(500);
  h.setCapture(() => image("same handle again", 2000, "12:678"));
  assert.deepEqual(summarize(await h.capture("Game")), [["other handle", -500], ["same handle again", 0]]);
  h.setCapture(() => ({ ...image("unknown", 2000), windowIdentity: undefined }));
  assert.deepEqual(summarize(await h.capture("Game")), [["unknown", 0]]);
});

test("a new capture generation cannot reuse cached frames from the same window identity", async () => {
  const h = setup();
  let generation = 1;
  h.setCapture((_title, { background }) => {
    const accepted = generation;
    return {
      ...image(background ? "old frame" : "fresh", background ? 1000 : 1500),
      isCurrent: () => accepted === generation
    };
  });
  h.setSource("stream", "Game");
  await h.tick(0);
  h.move(500);
  generation++;
  const result = await h.capture("Game");
  assert.deepEqual(summarize(result), [["fresh", 0]]);
  assert.equal(result.isCurrent(), true);
  generation++;
  assert.equal(result.isCurrent(), false);
});

test("returning to title lookup clears history and preserves the already pinned foreground result", async () => {
  const h = setup();
  const pinned = deferred();
  const settings = { frameCount: 3, intervalMs: 500 };
  h.setCapture((_title, { background }) => background ? image("pinned history", 1000) : pinned.promise);
  h.setSource("stream", "Game", settings, true);
  await h.tick(0);
  h.move(500);
  const pending = h.capture("Game");
  h.setSource("stream", "Game", settings, false);
  assert.equal(h.requests.at(-1).signal.aborted, false);
  pinned.resolve(image("pinned foreground", 1500));
  assert.deepEqual(summarize(await pending), [["pinned foreground", 0]]);
  h.move(500);
  h.setCapture(() => image("new title lookup", 2000, "30:190"));
  assert.deepEqual(summarize(await h.capture("Game")), [["new title lookup", 0]]);
});

test("window, venue and settings changes discard history and reuse a timer only for identical settings", async () => {
  const h = setup();
  h.setSource("stream", "Game");
  const firstTimer = [...h.timers][0];
  h.setSource("stream", "Game", { frameCount: 3, intervalMs: 500 });
  assert.equal([...h.timers][0], firstTimer);
  await h.tick(0);
  h.move(500);
  h.setSource("stream", "Other Game");
  assert.deepEqual(summarize(await h.capture("Other Game")), [["now", 0]]);
  h.setSource("discord", "Other Game");
  assert.deepEqual(summarize(await h.capture("Other Game")), [["now", 0]]);
  h.setSource("discord", "Other Game", { frameCount: 4, intervalMs: 1000 });
  assert.equal(h.timers.size, 1);
  assert.equal([...h.timers][0].intervalMs, 1000);
  assert.deepEqual(summarize(await h.capture("Other Game")), [["now", 0]]);
  h.setSource("discord", "Other Game", { frameCount: 1 });
  assert.equal(h.timers.size, 0);
});

test("late capture results cannot cross a stop and reopen, even for the same title and handle", async () => {
  const h = setup();
  const oldSample = deferred();
  const oldForeground = deferred();
  h.setCapture((_title, { background }) => background ? oldSample.promise : oldForeground.promise);
  h.setSource("stream", "Game");
  const fire = h.capture("Game");
  h.stop();
  assert.equal(h.timers.size, 0);
  h.setSource("stream", "Game");
  await h.tick(500);
  assert.equal(h.requests.length, 2);
  oldSample.resolve(image("late sample", 1000));
  oldForeground.resolve(image("late foreground", 1000));
  assert.equal((await fire).error.kind, "aborted");
  h.setCapture((_title, { background }) => image(background ? "after reopen" : "fresh", 1500 + (background ? 0 : 500)));
  assert.deepEqual(summarize(await h.capture("Game")), [["fresh", 0]]);
  await h.tick(0);
  h.move(500);
  assert.deepEqual(summarize(await h.capture("Game")), [["after reopen", -500], ["fresh", 0]]);
});

for (const oldFinishesFirst of [true, false]) {
  test(`a new venue can capture before a stale foreground settles (old finishes first: ${oldFinishesFirst})`, async () => {
    const h = setup();
    const stale = deferred();
    const current = deferred();
    h.setCapture((title) => (title === "Old Game" ? stale : current).promise);
    h.setSource("stream", "Old Game", { frameCount: 1 });
    const oldReply = h.capture("Old Game");
    const oldSignal = h.requests[0].signal;
    h.stop();
    assert.equal(oldSignal.aborted, true);

    h.setSource("discord", "New Game", { frameCount: 1 });
    const newReply = h.capture("New Game");
    assert.deepEqual(h.requests.map(({ title }) => title), ["Old Game", "New Game"]);
    assert.equal(h.requests[1].signal.aborted, false);

    async function finishOld() {
      stale.resolve(image("stale", 1000));
      assert.equal((await oldReply).error.kind, "aborted");
    }
    if (oldFinishesFirst) await finishOld();
    assert.equal((await h.capture("New Game")).error.kind, "failed");
    current.resolve(image("current", 1500));
    assert.deepEqual(summarize(await newReply), [["current", 0]]);
    if (!oldFinishesFirst) await finishOld();
    assert.equal(h.requests.length, 2);
  });
}

test("a long-running sampler ages out history and enforces a size limit", async () => {
  const h = setup();
  const large = "a".repeat(2 * 1024 * 1024 + 1);
  let sequence = 0;
  let captureAt = 1000;
  h.setCapture((_title, { background }) => background ? image(String(++sequence) + large, captureAt) : image("fresh", captureAt + 500));
  h.setSource("stream", "Game", { frameCount: 6 });
  await h.tick(0);
  for (let i = 0; i < 7200; i += 1) {
    captureAt += 500;
    await h.tick(500);
  }
  h.move(500);
  const recent = await h.capture("Game");
  assert.equal(recent.frames.length, 2);
  assert.ok(recent.frames[0].jpegBase64.startsWith("7201"));
  assert.equal(recent.frames[0].offsetMs, -500);
  assert.equal(h.timers.size, 1);
  captureAt += 60_500;
  h.move(60_000);
  assert.deepEqual(summarize(await h.capture("Game")), [["fresh", 0]]);
});
