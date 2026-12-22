import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as settle } from "node:timers/promises";
import { createCockpitServer, createInMemorySettingsStore } from "./cockpit-server.mjs";
import { createFileSettingsStore } from "./cockpit-settings-store.mjs";
import { createVisionTargetHooks } from "../eyes/cockpit-vision-target.mjs";

const endpoint = "/api/visual-intuition";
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
