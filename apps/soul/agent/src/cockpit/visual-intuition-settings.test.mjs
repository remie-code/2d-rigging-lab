import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as settle } from "node:timers/promises";
import { createCockpitServer, createInMemorySettingsStore } from "./cockpit-server.mjs";
import { createFileSettingsStore } from "./cockpit-settings-store.mjs";
import { createVisionTargetHooks } from "../eyes/cockpit-vision-target.mjs";
import { createVisualExperience } from "../visual-intuition/visual-experience.mjs";

const endpoint = "/api/visual-intuition";
const gazeEndpoint = "/api/screen-gaze";
async function launch(t, options) {
  const server = createCockpitServer(options);
  t.after(() => server.close());
  const url = await server.listen(0);
  async function request(path, body, status = 200) {
    const response = await fetch(url + path, body === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  return { server, request };
}

function settingsPath(t) {
  const dir = mkdtempSync(join(tmpdir(), "visual-intuition-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "settings.json");
}

for (const venue of ["stream", "discord"]) {
  test(venue + " shares one selected-window sampler across all four thinking/gaze settings", async t => {
    let now = 0, timer, captures = 0, title = "Game", connection = "joined", controls;
    const gaze = [], fires = [], gray = new Uint8Array(320 * 180);
    const send = request => gaze.push(request);
    const settingsStore = createInMemorySettingsStore();
    const { request } = await launch(t, {
      settingsStore,
      ...createVisionTargetHooks({ getVisionTarget: () => title, setVisionTarget: value => { title = value; } }),
      pipelineFactory: () => ({ async start() {}, async dispose() {} }),
      experiences: { discord: {
        visionTarget: { get: () => title, set: value => { title = value; return { ok: true, title }; } },
        connectionStatus: () => connection, voiceChannelKey: () => "fixture",
        async openEntrance(_plan, context) {
          controls = context;
          const ears = context.createEars();
          ears.add("fixture", { async dispose() {} });
          return { ok: true, ears };
        },
        closeEntrance() {}
      } },
      screenGaze: { hasBody: () => true, gazeTarget: () => send },
      fireOrchestratorFactory: () => ({
        getState: () => "idle", dispose() {}, async kill() {}, revive() {},
        async fire(input) { fires.push(input); return { fired: true }; }
      }),
      visualExperienceFactory: hooks => createVisualExperience({
        ...hooks, nowImpl: () => now, clockImpl: () => now,
        captureImpl(name) {
          captures++;
          return { capturedAtMs: now, windowIdentity: name, gray, jpegBase64: "test", width: 320, height: 180 };
        },
        setTimeoutImpl(run, delay) {
          assert.equal(timer, undefined);
          timer = { run, delay };
          return timer;
        },
        clearTimeoutImpl() { timer = undefined; }
      })
    });
    async function advance(count) {
      for (let i = 0; i < count; i++) {
        assert.equal(timer.delay, 100);
        const { run } = timer;
        timer = undefined;
        now += 100;
        run();
        await settle();
      }
      await settle();
    }
    function changeCell(column) {
      for (let y = 0; y < 20; y++) gray.fill(180, y * 320 + column * 20, y * 320 + column * 20 + 20);
    }
    const initial = await request(gazeEndpoint);
    assert.deepEqual(initial.screenGaze, { stream: true, discord: true });
    await request(gazeEndpoint, { venue, enabled: 1 }, 400);
    await request(gazeEndpoint, { venue: "unknown", enabled: true }, 400);
    const thought = await request(endpoint, { venue, enabled: false });
    await request("/api/stream/start", { device: "fixture", experience: venue });
    assert.equal(captures, 1);
    const save = settingsStore.setScreenGazeEnabled;
    settingsStore.setScreenGazeEnabled = () => false;
    await request(gazeEndpoint, { venue, enabled: false }, 500);
    assert.deepEqual(await request(gazeEndpoint), initial);
    assert.equal(timer.delay, 100);
    settingsStore.setScreenGazeEnabled = save;
    await request(gazeEndpoint, { venue, enabled: false });
    assert.equal(timer, undefined);
    const on = await request(gazeEndpoint, { venue, enabled: true });
    assert.deepEqual(on.screenGaze, { ...initial.screenGaze, [venue]: true });
    assert.ok(on.screenGazeRevision > initial.screenGazeRevision);
    assert.deepEqual(await request(endpoint), thought);
    await advance(42);
    changeCell(4);
    await advance(21);
    assert.equal(captures, 65);
    assert.equal(gaze[0].op, "set");
    assert.equal(fires.length, 0);
    await request(endpoint, { venue, enabled: true });
    assert.deepEqual(await request(gazeEndpoint), on);
    await advance(21);
    assert.equal(fires.length, 0);
    changeCell(10);
    await advance(1);
    assert.equal(gaze.at(-1).op, "set");
    await request(gazeEndpoint, { venue, enabled: false });
    assert.equal(gaze.at(-1).op, "clear");
    const count = gaze.length;
    await advance(20);
    assert.equal(fires.length, 1);
    assert.equal(fires[0].intuitionOnly, true);
    assert.equal(captures, 107);
    assert.equal(gaze.length, count);
    await request(gazeEndpoint, { venue, enabled: true });
    await request(endpoint, { venue, enabled: false });
    await advance(20);
    changeCell(8);
    await advance(1);
    assert.equal(gaze.at(-1).op, "set");
    if (venue === "discord") {
      connection = "disconnected";
      controls.voiceLinkDetached();
    } else {
      await request("/api/kill", { killed: true });
    }
    assert.equal(gaze.at(-1).op, "clear");
    assert.equal(timer, undefined);
    await request("/api/stream/stop", {});
    assert.equal(timer, undefined);
  });
}

test("gaze defaults on independently of thought and restores explicit venue choices after concurrent saves", async t => {
  const path = settingsPath(t);
  const original = { streamVisualIntuitionEnabled: false, discordVisualIntuitionEnabled: false,
    streamDirectAudioEnabled: true, custom: { unrelated: 7 } };
  writeFileSync(path, JSON.stringify(original));
  const open = () => launch(t, { settingsStore: createFileSettingsStore({ path }) });
  const h = await open();
  const initial = await h.request("/api/state");
  assert.deepEqual(initial.screenGaze, { stream: true, discord: true });
  assert.deepEqual(initial.visualIntuition, { stream: false, discord: false });
  const [stream, discord, thought] = await Promise.all([
    h.request(gazeEndpoint, { venue: "stream", enabled: false }),
    h.request(gazeEndpoint, { venue: "discord", enabled: false }),
    h.request(endpoint, { venue: "discord", enabled: true })
  ]);
  const [first, last] = [stream, discord].sort((a, b) => a.screenGazeRevision - b.screenGazeRevision);
  assert.ok(initial.screenGazeRevision < first.screenGazeRevision && first.screenGazeRevision < last.screenGazeRevision);
  assert.deepEqual(last.screenGaze, { stream: false, discord: false });
  assert.deepEqual(await h.request(gazeEndpoint), last);
  assert.deepEqual(await h.request(endpoint), thought);
  const saved = await h.request("/api/state");
  assert.equal(saved.screenGazeRevision, last.screenGazeRevision);
  assert.equal(saved.visualIntuitionRevision, thought.visualIntuitionRevision);
  await h.server.close();
  const second = await open();
  assert.deepEqual((await second.request(gazeEndpoint)).screenGaze, last.screenGaze);
  assert.deepEqual((await second.request(endpoint)).visualIntuition, { stream: false, discord: true });
  await second.request(gazeEndpoint, { venue: "stream", enabled: true });
  await second.server.close();
  const third = await open();
  assert.deepEqual((await third.request("/api/state")).screenGaze, { stream: true, discord: false });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    ...original, discordVisualIntuitionEnabled: true, streamScreenGazeEnabled: true, discordScreenGazeEnabled: false
  });
});

test("concurrent changes to one venue restore the highest acknowledged gaze revision", async t => {
  const path = settingsPath(t);
  const h = await launch(t, { settingsStore: createFileSettingsStore({ path }) });
  const changes = await Promise.all([false, true, false, true].map(enabled =>
    h.request(gazeEndpoint, { venue: "stream", enabled })));
  assert.equal(new Set(changes.map(value => value.screenGazeRevision)).size, changes.length);
  assert.deepEqual(changes.map(value => value.screenGaze.stream), [false, true, false, true]);
  const newest = changes.sort((a, b) => b.screenGazeRevision - a.screenGazeRevision)[0];
  assert.deepEqual(await h.request(gazeEndpoint), newest);
  assert.deepEqual(createFileSettingsStore({ path }).getScreenGazeSettings(), newest.screenGaze);
});

test("failed gaze writes keep the live preference, revision and disk unchanged", async t => {
  const path = settingsPath(t);
  const store = createFileSettingsStore({ path });
  store.setScreenGazeEnabled("discord", false);
  const h = await launch(t, { settingsStore: store });
  const initial = await h.request(gazeEndpoint);
  assert.equal(initial.screenGaze.discord, false);
  writeFileSync(path, "{invalid");
  for (const value of [null, [], { venue: "stream", enabled: "false" }, { venue: "unknown", enabled: false }]) {
    await h.request(gazeEndpoint, value, 400);
  }
  await h.request(gazeEndpoint, { venue: "discord", enabled: true }, 500);
  assert.deepEqual(await h.request(gazeEndpoint), initial);
  assert.equal(readFileSync(path, "utf8"), "{invalid");
  const memory = createInMemorySettingsStore();
  memory.setScreenGazeEnabled = () => false;
  const refused = await launch(t, { settingsStore: memory });
  const before = await refused.request(gazeEndpoint);
  await refused.request(gazeEndpoint, { venue: "stream", enabled: false }, 500);
  assert.deepEqual(await refused.request(gazeEndpoint), before);
});

test("independent defaults and file-backed changes survive restart without changing unrelated settings", async t => {
  const path = settingsPath(t);
  const saved = { streamOcrEnabled: false, streamDirectAudioEnabled: true, custom: { keep: 8 } };
  writeFileSync(path, JSON.stringify(saved));
  const h = await launch(t, { settingsStore: createFileSettingsStore({ path }) });
  const initial = await h.request(endpoint);
  assert.deepEqual(initial.visualIntuition, { stream: true, discord: true });
  const a = await h.request(endpoint, { venue: "discord", enabled: false });
  const b = await h.request(endpoint, { venue: "stream", enabled: false });
  const c = await h.request(endpoint, { venue: "discord", enabled: true });
  assert.ok(initial.visualIntuitionRevision < a.visualIntuitionRevision);
  assert.ok(a.visualIntuitionRevision < b.visualIntuitionRevision);
  assert.ok(b.visualIntuitionRevision < c.visualIntuitionRevision);
  assert.equal((await h.request("/api/state")).visualIntuitionRevision, c.visualIntuitionRevision);
  assert.deepEqual(a.visualIntuition, { stream: true, discord: false });
  assert.deepEqual(b.visualIntuition, { stream: false, discord: false });
  assert.deepEqual(c.visualIntuition, { stream: false, discord: true });
  await h.server.close();
  const restarted = await launch(t, { settingsStore: createFileSettingsStore({ path }) });
  assert.deepEqual((await restarted.request("/api/state")).visualIntuition, c.visualIntuition);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    ...saved, streamVisualIntuitionEnabled: false, discordVisualIntuitionEnabled: true
  });
});

test("invalid input and failed writes do not change the active setting or overwrite unreadable files", async t => {
  const path = settingsPath(t);
  writeFileSync(path, "{bad");
  const { request } = await launch(t, { settingsStore: createFileSettingsStore({ path }) });
  const initial = await request(endpoint);
  for (const input of [null, [], {}, { venue: "invalid", enabled: true }, { venue: "stream", enabled: "false" }]) {
    await request(endpoint, input, 400);
  }
  await request(endpoint, { venue: "stream", enabled: false }, 500);
  assert.deepEqual(await request(endpoint), initial);
  assert.equal(readFileSync(path, "utf8"), "{bad");
});

test("window changes and OFF revoke pending snapshots and unspoken turns while manual conversation remains available", async t => {
  const settingsStore = createInMemorySettingsStore();
  let title = null, observer, pending, current;
  const starts = [], fires = [], events = [];
  const { server, request } = await launch(t, {
    settingsStore, selfFireInitialEnabled: true,
    ...createVisionTargetHooks({ getVisionTarget: () => title, setVisionTarget: value => { title = value; } }),
    pipelineFactory: () => ({ async start() {}, async dispose() {}, streamMs: () => 0, stats: () => ({}) }),
    fireOrchestratorFactory: () => ({
      getState: () => "idle",
      fire(options) {
        const result = Promise.withResolvers();
        fires.push({ options, ...result });
        if (!options.intuitionOnly) result.resolve({ fired: true });
        return result.promise;
      },
      dispose() {}
    }),
    visualExperienceFactory(hooks) {
      observer = hooks;
      return {
        setSource(key, name) { current = key; starts.push(name); },
        stop() { current = pending = null; hooks.onReset({ keepExperience: false }); },
        peek: () => pending,
        take() { const value = pending; pending = null; return value; }
      };
    },
    onVisualIntuition: event => events.push(event)
  });
  function ready(tick) {
    const key = current;
    assert.ok(key);
    pending = { startTick: tick, confirmedTick: tick + 20, readyAtMs: Date.now(), isCurrent: () => current === key };
    observer.onReady();
  }

  await server.startStream({ device: "Mic" });
  assert.deepEqual(starts, []);
  await request("/api/vision-target", { title: " Game " });
  await request("/api/stream/ocr-enabled", { enabled: false });
  await request("/api/direct-audio", { experience: "stream", enabled: false });
  await request("/api/window-audio", { experience: "stream", enabled: false });
  await request(endpoint, { venue: "discord", enabled: false });
  assert.deepEqual(starts, [" Game "]);
  ready(43);
  await settle();
  const first = fires[0];
  assert.equal(first.options.canSpeakForIntuition(), true);
  assert.equal(events[0].venue, "stream");
  ready(90);
  await request("/api/vision-target", { title: "Game 2" });
  assert.equal(first.options.intuition.isCurrent(), false);
  assert.equal(first.options.canSpeakForIntuition(), false);
  first.resolve({ fired: false, reason: "intuition-stale" });
  await settle();
  await settle();
  assert.equal(fires.length, 1);
  ready(100);
  await settle();
  ready(160);
  await request(endpoint, { venue: "stream", enabled: false });
  assert.equal(fires[1].options.canSpeakForIntuition(), false);
  assert.equal(fires[1].options.intuition.isCurrent(), false);
  assert.equal(pending, null);
  fires[1].resolve({ fired: false, reason: "intuition-muted" });
  await settle();
  assert.equal((await request("/api/state")).selfFire.enabled, true);
  assert.equal((await request("/api/fire", {}, 202)).fired, true);
  assert.equal(fires[2].options.intuition, undefined);
  await request(endpoint, { venue: "stream", enabled: true });
  await request("/api/vision-target", { title: " " });
  assert.equal(current, null);
  assert.deepEqual(starts, [" Game ", "Game 2", "Game 2"]);
  await server.endStream();
});
