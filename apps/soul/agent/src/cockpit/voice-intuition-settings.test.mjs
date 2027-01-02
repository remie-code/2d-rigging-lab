import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCockpitServer, createInMemorySettingsStore } from "./cockpit-server.mjs";
import { createFileSettingsStore } from "./cockpit-settings-store.mjs";

const endpoint = "/api/voice-intuition";

async function launch(t, settingsStore) {
  const server = createCockpitServer({ settingsStore });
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
  const dir = mkdtempSync(join(tmpdir(), "voice-intuition-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "settings.json");
}

test("声の直感は場ごとに保存・復元し、同時に保存した他の設定を消さない", async t => {
  const path = settingsPath(t);
  const original = { streamDirectAudioEnabled: true, custom: { keep: 8 } };
  writeFileSync(path, JSON.stringify(original));
  const h = await launch(t, createFileSettingsStore({ path }));
  const initial = await h.request("/api/state");
  assert.deepEqual(initial.voiceIntuition, { stream: "standard", discord: "standard" });
  assert.deepEqual(initial.voiceIntuitionStatus, { state: "idle", connected: false });
  const [a, b] = await Promise.all([
    h.request(endpoint, { venue: "stream", level: "high" }),
    h.request(endpoint, { venue: "discord", level: "off" }),
    h.request("/api/visual-intuition", { venue: "stream", enabled: false }),
    h.request("/api/screen-gaze", { venue: "discord", enabled: false })
  ]);
  const last = a.voiceIntuitionRevision > b.voiceIntuitionRevision ? a : b;
  assert.ok(Math.min(a.voiceIntuitionRevision, b.voiceIntuitionRevision) > initial.voiceIntuitionRevision);
  assert.notEqual(a.voiceIntuitionRevision, b.voiceIntuitionRevision);
  assert.deepEqual(last, {
    voiceIntuition: { stream: "high", discord: "off" }, voiceIntuitionRevision: last.voiceIntuitionRevision
  });
  assert.deepEqual(await h.request(endpoint), last);
  const state = await h.request("/api/state");
  assert.deepEqual(state.voiceIntuition, last.voiceIntuition);
  assert.equal(state.voiceIntuitionRevision, last.voiceIntuitionRevision);
  await h.server.close();
  const restarted = await launch(t, createFileSettingsStore({ path }));
  assert.deepEqual((await restarted.request("/api/state")).voiceIntuition, last.voiceIntuition);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    ...original, streamVoiceIntuitionLevel: "high", discordVoiceIntuitionLevel: "off",
    streamVisualIntuitionEnabled: false, discordScreenGazeEnabled: false
  });
});

test("保存済みの不正値は標準に戻し、正しい場の値は残す", t => {
  const path = settingsPath(t);
  const store = createFileSettingsStore({ path });
  for (const level of [null, true, 2, "HIGH", "", {}, "toString"]) {
    writeFileSync(path, JSON.stringify({ streamVoiceIntuitionLevel: level, discordVoiceIntuitionLevel: "low" }));
    assert.deepEqual(store.getVoiceIntuitionSettings(), { stream: "standard", discord: "low" });
  }
  writeFileSync(path, "{bad");
  assert.deepEqual(store.getVoiceIntuitionSettings(), { stream: "standard", discord: "standard" });
});

test("不正な要求と保存の失敗では、値・版・ファイルを変えない", async t => {
  const path = settingsPath(t);
  const store = createFileSettingsStore({ path });
  assert.equal(store.setVoiceIntuitionLevel("stream", "low"), true);
  assert.throws(() => store.setVoiceIntuitionLevel("stream", "loud"), TypeError);
  assert.throws(() => store.setVoiceIntuitionLevel("vc", "low"), TypeError);
  const { request } = await launch(t, store);
  const initial = await request(endpoint);
  assert.equal(initial.voiceIntuition.stream, "low");
  writeFileSync(path, "{bad");
  for (const body of [
    null, [], {}, { venue: "stream" }, { venue: "stream", level: true },
    { venue: "stream", level: "loud" }, { venue: "unknown", level: "high" }
  ]) await request(endpoint, body, 400);
  await request(endpoint, { venue: "stream", level: "high" }, 500);
  assert.deepEqual(await request(endpoint), initial);
  assert.equal(readFileSync(path, "utf8"), "{bad");

  const memory = createInMemorySettingsStore();
  memory.setVoiceIntuitionLevel = () => false;
  const refused = await launch(t, memory);
  const before = await refused.request(endpoint);
  await refused.request(endpoint, { venue: "stream", level: "off" }, 500);
  assert.deepEqual(await refused.request(endpoint), before);
  const legacy = await launch(t, { getLastDevice: () => null, setLastDevice() {} });
  assert.equal((await legacy.request(endpoint)).voiceIntuition.stream, "standard");
  await legacy.request(endpoint, { venue: "stream", level: "off" }, 503);
});
