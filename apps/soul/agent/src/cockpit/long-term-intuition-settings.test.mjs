import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCockpitServer, createInMemorySettingsStore } from "./cockpit-server.mjs";
import { createFileSettingsStore } from "./cockpit-settings-store.mjs";
import { MODEL_IDENTITIES } from "../mind/model-identity.mjs";

const endpoint = "/api/long-term-intuition";
const defaults = { enabled: true, threshold: .7 };

function settingsFile(t, content) {
  const dir = mkdtempSync(join(tmpdir(), "long-term-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  if (content !== undefined) writeFileSync(path, content, "utf8");
  return path;
}

async function launch(t, settingsStore) {
  const state = { runs: [], stops: 0, available: true };
  const server = createCockpitServer({
    settingsStore,
    currentRoleIdentity: () => MODEL_IDENTITIES.chappy,
    getLongTermMemoryPlace: () => state.available ? { roleId: "chappy", dir: "fixture/chappy" } : null,
    recallRunner: async () => ({ found: false }),
    speakNowJudge: async () => ({ choice: "wait" }),
    pipelineFactory: () => ({ async start() {}, async dispose() {}, streamMs: () => 0, stats: () => ({}) }),
    fireOrchestratorFactory(hooks) {
      state.hooks = hooks;
      return { getState: () => "idle", async fire() {}, dispose() {}, kill() {}, revive() {} };
    },
    longTermRuntimeFactory({ onDiagnostic }) {
      state.emit = (kind, fields = {}) => {
        const { venue, generation } = state.runs.at(-1);
        onDiagnostic({ atMs: Date.now(), kind, venue, generation, ...fields });
      };
      return {
        start(binding) { state.runs.push(binding); },
        stop() { state.stops++; state.emit("worker", { state: "stopped" }); },
        close() {}
      };
    }
  });
  t.after(() => server.close());
  const url = await server.listen(0);
  async function request(body, code = 200, path = endpoint) {
    const response = await fetch(url + path, body === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, code, JSON.stringify(result));
    return result;
  }
  const open = async () => assert.equal((await server.startStream({ device: "Mic" })).ok, true);
  return { request, state, server, open, url };
}

test("配信と Discord の片側ずつを保存し、再読込時に未知の設定と明示 OFF を保つ", async t => {
  const other = { streamVisualIntuitionEnabled: false, untouched: { limit: 3 } };
  const path = settingsFile(t, JSON.stringify(other));
  const { request, server } = await launch(t, createFileSettingsStore({ path }));
  const first = await request();
  assert.deepEqual(first.longTermIntuition, { stream: defaults, discord: defaults });
  assert.deepEqual(first.longTermIntuitionStatus.stream, { state: "stopped", reason: "venue-closed" });
  const a = await request({ venue: "discord", enabled: false, threshold: .925 });
  const b = await request({ venue: "stream", threshold: 0 });
  const c = await request({ venue: "stream", enabled: false });
  const d = await request({ venue: "stream", threshold: 1 });
  const revisions = [first, a, b, c, d].map(item => item.longTermIntuitionRevision);
  assert.ok(revisions.every((n, i) => !i || revisions[i - 1] < n));
  assert.equal(b.longTermIntuition.stream.threshold, 0);
  assert.deepEqual(d.longTermIntuition, {
    stream: { enabled: false, threshold: 1 }, discord: { enabled: false, threshold: .925 }
  });
  assert.equal(d.longTermIntuitionStatus.discord.reason, "disabled");
  assert.equal((await request(undefined, 200, "/api/state")).longTermIntuitionRevision, d.longTermIntuitionRevision);
  await server.close();
  const restored = await launch(t, createFileSettingsStore({ path }));
  assert.deepEqual((await restored.request()).longTermIntuition, d.longTermIntuition);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    ...other, streamLongTermIntuition: d.longTermIntuition.stream, discordLongTermIntuition: d.longTermIntuition.discord
  });
});

test("旧既定値0.90の明示保存とOFFを維持し、未設定の場だけ0.70を使う", async t => {
  for (const venue of ["stream", "discord"]) {
    const saved = { enabled: false, threshold: .9 };
    const original = JSON.stringify({ [venue + "LongTermIntuition"]: saved });
    const path = settingsFile(t, original);
    const { request } = await launch(t, createFileSettingsStore({ path }));
    const other = venue === "stream" ? "discord" : "stream";
    assert.deepEqual((await request()).longTermIntuition, { [venue]: saved, [other]: defaults });
    assert.equal(readFileSync(path, "utf8"), original);
    assert.deepEqual((await request({ venue: other, threshold: .71 })).longTermIntuition[venue], saved);
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8"))[venue + "LongTermIntuition"], saved);
  }
});

test("壊れた項目だけ既定に戻し、不正 JSON・範囲外・保存失敗では設定や購読を変更しない", async t => {
  const path = settingsFile(t, JSON.stringify({
    streamLongTermIntuition: { enabled: "false", threshold: -1 },
    discordLongTermIntuition: { enabled: false, threshold: "0.925" }
  }));
  const { request, state, open } = await launch(t, createFileSettingsStore({ path }));
  await open();
  const initial = await request();
  assert.deepEqual(initial.longTermIntuition, { stream: defaults, discord: { enabled: false, threshold: .7 } });
  for (const body of [null, [], "{", {}, { venue: "stream" }, { venue: "invalid", enabled: true },
    { venue: "stream", enabled: "false" }, { venue: "stream", enabled: true, unknown: 1 },
    ...[null, "0.9", false, -0.1, 1.001, {}, []].map(threshold => ({ venue: "stream", threshold })),
    '{"venue":"stream","threshold":1e999}']) await request(body, 400);
  for (const content of ["{bad", "[]", "null"]) {
    writeFileSync(path, content, "utf8");
    await request({ venue: "stream", enabled: false }, 500);
    assert.equal(readFileSync(path, "utf8"), content);
  }
  assert.deepEqual(await request(), initial);
  assert.equal(state.runs.length, 1);
  assert.equal(state.stops, 0);
});

test("保存口がないときは 503、失敗の詳細や保存先は応答に含めない", async t => {
  for (const [setter, code] of [[undefined, 503], [() => false, 500], [() => { throw Error("private"); }, 500]]) {
    const settings = createInMemorySettingsStore();
    settings.setLongTermIntuitionSettings = setter;
    const { request } = await launch(t, settings);
    const before = await request();
    assert.doesNotMatch(JSON.stringify(await request({ venue: "stream", enabled: false }, code)), /private/);
    assert.deepEqual(await request(), before);
  }
});

test("別の場の変更は購読に影響せず、同じ場の途中で感度と利用可否を反映する", async t => {
  const { state, server, open, request } = await launch(t);
  await open();
  const first = state.runs[0];
  assert.equal(first.threshold, .7);
  await request({ venue: "discord", enabled: false });
  assert.equal(state.runs.length, 1);
  await request({ venue: "stream", threshold: .925 });
  assert.equal(first.isActive(), false);
  assert.equal(state.runs[1].threshold, .925);
  assert.equal(state.runs[1].isActive(), true);
  const off = await request({ venue: "stream", enabled: false });
  assert.equal(off.longTermIntuitionStatus.stream.reason, "disabled");
  assert.equal(state.stops, 1);
  state.emit("index", { state: "ready", device: "cuda" });
  assert.deepEqual(await request(), off);
  state.available = false;
  server.memoryStatusChanged();
  const on = await request({ venue: "stream", enabled: true });
  assert.equal(on.longTermIntuitionStatus.stream.reason, "memory-unavailable");
  assert.equal(state.runs.length, 2);
  state.available = true;
  server.memoryStatusChanged();
  assert.equal(state.runs.length, 3);
  await request({ killed: true }, 200, "/api/kill");
  assert.equal((await request()).longTermIntuitionStatus.stream.reason, "killed");
  await request({ killed: false }, 200, "/api/kill");
  state.emit("index", { state: "ready", device: "cuda", generation: first.generation });
  assert.equal((await request()).longTermIntuitionStatus.stream.state, "preparing");
  await server.endStream();
  assert.equal((await request()).longTermIntuitionStatus.stream.reason, "venue-closed");
});

test("キル中は閾値や OFF→ON の変更後も停止中で、キルのまま閉じた場合は閉場を示す", async t => {
  const { state, open, request, server } = await launch(t);
  await open();
  await request({ killed: true }, 200, "/api/kill");
  const threshold = await request({ venue: "stream", threshold: .925 });
  assert.equal(threshold.longTermIntuitionStatus.stream.reason, "killed");
  const disabled = await request({ venue: "stream", enabled: false });
  assert.equal(disabled.longTermIntuitionStatus.stream.reason, "disabled");
  const enabled = await request({ venue: "stream", enabled: true });
  assert.equal(enabled.longTermIntuitionStatus.stream.reason, "killed");
  assert.equal(enabled.longTermIntuitionStatus.discord.reason, "venue-closed");
  assert.equal(state.runs.length, 1);
  await server.endStream();
  const closed = await request();
  assert.equal(closed.longTermIntuitionStatus.stream.reason, "venue-closed");
  assert.ok(closed.longTermIntuitionRevision > enabled.longTermIntuitionRevision);
});

test("索引が揃ってから稼働とし、CPU 縮退・故障・回復は設定と共通の版を進める", async t => {
  const { state, open, request } = await launch(t);
  await open();
  const before = await request();
  assert.equal(before.longTermIntuitionStatus.stream.state, "preparing");
  state.emit("worker", { state: "degraded", device: "cpu", reason: "gpu-unavailable" });
  assert.deepEqual(await request(), before);
  state.emit("index", { state: "ready", device: "cpu", phase: "initial" });
  const cpu = await request();
  assert.equal(cpu.longTermIntuitionStatus.stream.state, "degraded");
  assert.equal(cpu.longTermIntuitionStatus.stream.reason, "gpu-unavailable");
  assert.equal(cpu.longTermIntuitionStatus.stream.device, "cpu");
  assert.ok(cpu.longTermIntuitionRevision > before.longTermIntuitionRevision);
  state.emit("worker", { state: "failed", reason: "worker-timeout" });
  state.emit("index", { state: "failed", reason: "index-failed" });
  const failed = await request();
  assert.equal(failed.longTermIntuitionStatus.stream.state, "failed");
  assert.equal(failed.longTermIntuitionStatus.stream.reason, "worker-timeout");
  assert.ok(failed.longTermIntuitionRevision > cpu.longTermIntuitionRevision);
  state.emit("index", { state: "preparing" });
  state.emit("worker", { state: "ready", device: "cuda" });
  assert.equal((await request()).longTermIntuitionStatus.stream.state, "preparing");
  state.emit("index", { state: "ready", device: "cuda" });
  const ready = await request();
  assert.ok(ready.longTermIntuitionRevision > failed.longTermIntuitionRevision);
  assert.equal(ready.longTermIntuitionStatus.stream.state, "ready");
  assert.equal(ready.longTermIntuitionStatus.stream.device, "cuda");
  assert.equal(ready.longTermIntuitionStatus.stream.reason, undefined);
  assert.equal(ready.longTermIntuitionStatus.discord.reason, "venue-closed");
  state.emit("index", { state: "ready", device: "cuda", atMs: Date.now() + 1 });
  assert.deepEqual(await request(), ready);
});

test("専用 SSE は本文を除き、発生・受領・発声や無発生では全状態を再送しない。OFF でも検索は報告する", async t => {
  const { state, open, request, url } = await launch(t);
  await open();
  const response = await fetch(url + "/api/events", { signal: AbortSignal.timeout(5000) });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const events = [];
  let buffer = "";
  async function until(predicate) {
    while (!events.some(predicate)) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      const frames = (buffer + value).split("\n\n");
      buffer = frames.pop();
      for (const frame of frames) {
        const match = /^event: (.+)\ndata: (.+)$/.exec(frame);
        if (match) events.push({ type: match[1], data: JSON.parse(match[2]) });
      }
    }
  }
  try {
    await until(e => e.type === "state");
    const privateFields = { roleId: "private-role", excerpt: "private-text", request: "private-query", error: "private-error" };
    state.emit("index", { state: "ready", device: "cuda", ...privateFields });
    await until(e => e.type === "state" && e.data.longTermIntuitionStatus.stream.state === "ready");
    const ready = await request();
    const count = events.filter(e => e.type === "state").length;
    state.emit("unknown", privateFields);
    for (const [kind, fields] of [
      ["observation", { reason: "insufficient-input" }], ["candidate", { rank: 1, similarity: .5 }],
      ["skipped", { reason: "below-threshold" }], ["occurred", { score: .94 }],
      ["received", { mode: "standalone" }], ["speech", { phase: "silent" }]
    ]) state.emit(kind, { ...privateFields, ...fields });
    await until(e => e.type === "longTermIntuition" && e.data.kind === "speech");
    assert.deepEqual(await request(), ready);
    const off = await request({ venue: "stream", enabled: false });
    await until(e => e.type === "state" && e.data.longTermIntuitionRevision === off.longTermIntuitionRevision);
    assert.equal(events.filter(e => e.type === "state").length, count + 1);
    const scope = state.hooks.getRecallScope(state.hooks.getBuffer());
    scope.onDiagnostic({ kind: "recall", phase: "started", atMs: Date.now(), venue: "stream", ...privateFields });
    await until(e => e.type === "longTermIntuition" && e.data.kind === "recall");
    const diagnostics = events.filter(e => e.type === "longTermIntuition").map(e => e.data);
    assert.deepEqual(diagnostics.map(e => e.kind),
      ["index", "observation", "candidate", "skipped", "occurred", "received", "speech", "settings", "worker", "recall"]);
    assert.doesNotMatch(JSON.stringify(diagnostics), /private/);
    assert.equal(diagnostics.at(-1).phase, "started");
    assert.equal(diagnostics.find(e => e.kind === "speech").phase, "silent");
  } finally { await reader.cancel(); }
});
