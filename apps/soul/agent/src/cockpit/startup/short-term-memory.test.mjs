import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createShortTermMemoryStore } from "../../memory/short-term-memory-store.mjs";
import { createSessionMemory } from "../../mind/codex-session-memory.mjs";
import { createCockpitServer } from "../cockpit-server.mjs";
import { createCockpitShortTermMemory, shortTermMemoryNotice } from "./short-term-memory.mjs";

const id = "fable";
const covered = Date.parse("2026-12-19T23:03:04Z");
const payload = JSON.stringify({ version: 1, items: [
  { type: "message", role: "user", content: [{ type: "input_text", text: "架空の秘密の会話" }] },
  { type: "compaction", id: "cmp_123abc", encrypted_content: "YmFzZTY0dGVzdA==" }
] });
const valid = { roleId: id, confirmed: true };
const path = "/api/short-term-memory/reset";
const headers = { "content-type": "application/json" };
const empty = { roleId: id, status: "empty", failure: null, savedAtMs: null, coveredThroughMs: null, trigger: null };

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "soul-memory-status-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "short-term-memory");
  const store = createShortTermMemoryStore({ root });
  const events = [];
  const reopen = () => createCockpitShortTermMemory({
    store: createShortTermMemoryStore({ root }), onDiagnostic: e => events.push(e)
  });
  return { home, root, store, events, reopen, control: reopen() };
}

function save(control, trigger = "final", roleId = id) {
  const binding = control.forSession(roleId, false);
  const result = binding.beginSave(trigger).save(payload, covered);
  assert.equal(result.ok, true);
  binding.onEvent({ type: "saved", phase: trigger, ...result });
  return result;
}

test("時点は会話の時刻を日本時間で伝える。初回・正常終了・リセットの後には欠落の案内を付けない", t => {
  const { control, store } = fixture(t);
  assert.deepEqual(control.status(id), empty);
  assert.equal(shortTermMemoryNotice(store.read(id)), null);
  save(control, "checkpoint");
  const notice = shortTermMemoryNotice(store.read(id));
  assert.match(notice, /2026年12月20日 0?8:03:04（日本時間）/);
  assert.match(notice, /抜けている可能性/);
  assert.match(notice, /自分で判断/);
  assert.doesNotMatch(notice, /<recall|秘密|encrypted_content/);
  save(control);
  assert.equal(shortTermMemoryNotice(store.read(id)), null);
  store.beginSave(id, "final").fail();
  assert.match(shortTermMemoryNotice(store.read(id)), /0?8:03:04/);
  control.reset(id);
  assert.equal(shortTermMemoryNotice(store.read(id)), null);
  assert.deepEqual(control.status(id), empty);
});

test("再起動後も前回失敗を表示。旧版の復元に成功しても欠落の印を残し、保存成功で消す", async t => {
  const { control, reopen, events, home } = fixture(t);
  const result = save(control, "checkpoint");
  const first = control.forSession(id, false);
  first.beginSave("final").fail();
  first.onEvent({ type: "failed", phase: "final", reason: "private-error", payload });
  assert.equal(control.status(id).failure, "final");
  const second = reopen();
  const expected = {
    roleId: id, status: "failed", failure: "save", savedAtMs: result.savedAtMs,
    coveredThroughMs: covered, trigger: "checkpoint"
  };
  assert.deepEqual(second.status(id), expected);
  for (const ephemeral of [true, false]) {
    const binding = second.forSession(id, ephemeral);
    if (ephemeral) assert.equal(binding.beginSave, undefined);
    const memory = createSessionMemory(binding, home, ephemeral);
    const thread = { id: randomUUID(), ephemeral };
    assert.equal(await memory.start(thread, async () => {}), true);
    assert.match(memory.firstPrompt("現在の指示"), /現在の指示\n\n.*0?8:03:04/);
    memory.accepted(thread.id, [], null);
    assert.deepEqual(second.status(id), expected);
  }
  save(second);
  assert.equal(second.status(id).failure, null);
  assert.equal(second.status(id).status, "saved");
  assert.deepEqual(events.map(e => [e.kind, e.phase]), [
    ["saved", "checkpoint"], ["failed", "final"], ["restored", "restore"], ["restored", "restore"], ["saved", "final"]
  ]);
  assert.doesNotMatch(JSON.stringify(events), /秘密|private-error|encrypted_content|payload|soul-memory-status/);
});

test("復元に失敗した本人には保存時刻を復元できた時点として伝えない。会話成立後の欠落は再起動をまたぐ", async t => {
  const { home, control, reopen, events } = fixture(t);
  save(control);
  const memory = createSessionMemory(control.forSession(id, false), home, false);
  const thread = { id: randomUUID(), ephemeral: false };
  assert.equal(await memory.start(thread, async () => { throw new Error("private-error"); }), false);
  assert.match(memory.firstPrompt("現在の指示"), /時点は分かりません/);
  assert.doesNotMatch(memory.firstPrompt("現在の指示"), /08:03:04|private-error/);
  assert.equal(control.status(id).failure, "restore");
  assert.equal(events.at(-1).kind, "failed");
  memory.accepted(randomUUID(), [], null);
  assert.equal(reopen().status(id).status, "failed");
});

test("記録なしの初回失敗と破損・読出し障害を区別し、別ロールの時刻や本文を混ぜない", t => {
  const { root, store, reopen, control } = fixture(t);
  save(control, "final", "nova");
  store.beginSave(id, "final").fail();
  assert.deepEqual(reopen().status(id), { ...empty, status: "failed", failure: "save" });
  assert.match(shortTermMemoryNotice(store.read(id)), /時点は分かりません/);
  writeFileSync(join(root, "fable.json"), '{"secret":');
  assert.deepEqual(control.status(id), { ...empty, status: "failed", failure: "corrupt" });
  assert.match(shortTermMemoryNotice(store.read(id)), /時点は分かりません/);
  control.reset(id);
  mkdirSync(join(root, "fable.json"));
  assert.deepEqual(control.status(id), { ...empty, status: "failed", failure: "read" });
  assert.equal(control.status("nova").status, "saved");
});

test("状態を繰り返し取得しても本文は再検証しない。他プロセス相当の置換、失敗、リセットは検出する", t => {
  const { store, control } = fixture(t);
  const observer = createCockpitShortTermMemory({ store });
  const read = t.mock.method(store, "read");
  save(control);
  for (let i = 0; i < 40; i++) assert.equal(observer.status(id).trigger, "final");
  assert.equal(read.mock.callCount(), 1);
  save(control, "checkpoint");
  assert.equal(observer.status(id).trigger, "checkpoint");
  store.beginSave(id, "final").fail();
  assert.equal(observer.status(id).failure, "save");
  control.reset(id);
  assert.deepEqual(observer.status(id), empty);
  assert.equal(read.mock.callCount(), 4);
});

async function serve(t, extra = {}) {
  const f = fixture(t);
  let role = id, recording = false, onStatus;
  const control = createCockpitShortTermMemory({ store: f.store, onDiagnostic: e => server.broadcastShortTermMemory(e) });
  const server = createCockpitServer({
    port: 0,
    memoryStatus() {
      onStatus?.();
      return { roleId: role, recording, dir: "private-diary-path", shortTerm: control.status(role) };
    },
    onResetShortTermMemory: control.reset,
    experiences: { discord: { openEntrance: () => ({ ok: true }), closeEntrance() {} } },
    ...extra
  });
  t.after(() => server.close());
  const url = await server.listen();
  const reset = (body = valid, opts = {}) => fetch(url + path, { method: "POST", headers, body: JSON.stringify(body), ...opts });
  return {
    ...f, server, control, url, reset,
    select: next => { role = next; },
    recording: flag => { recording = flag; },
    beforeBody: cb => { onStatus = cb; }
  };
}

test("POST は閉場中、明示確認と対象一致の両方が必要。再実行しても他ロールと日記に触れない", async t => {
  const h = await serve(t);
  save(h.control);
  save(h.control, "final", "nova");
  const diary = join(h.home, "memories");
  mkdirSync(diary);
  writeFileSync(join(diary, "day.md"), "架空の日記");
  for (const body of [{}, { roleId: id }, { ...valid, confirmed: "true" }, { ...valid, roleId: ".." }, { ...valid, extra: 1 }]) {
    assert.equal((await h.reset(body)).status, 400);
  }
  assert.equal((await h.reset(valid, { body: "{" })).status, 400);
  assert.equal((await h.reset(valid, { headers: { ...headers, origin: "https://example.invalid" } })).status, 400);
  assert.equal((await h.reset({ ...valid, roleId: "nova" })).status, 409);
  h.recording(true);
  assert.equal((await h.reset()).status, 409);
  h.recording(false);
  assert.equal(h.control.status(id).status, "saved");
  for (let i = 0; i < 2; i++) {
    const response = await h.reset();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, shortTerm: empty });
  }
  assert.equal(h.control.status("nova").status, "saved");
  assert.equal(readFileSync(join(diary, "day.md"), "utf8"), "架空の日記");
});

test("開場途中・開場中・最終保存待ちのリセットは拒否", { timeout: 5000 }, async t => {
  const opening = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const h = await serve(t, { streamHooks: { openSession: () => opening.promise, closeSession: () => closing.promise } });
  save(h.control);
  const open = h.server.startStream({ experience: "discord" });
  assert.equal(h.server.streamStatus().phase, "opening");
  assert.equal((await h.reset()).status, 409);
  opening.resolve();
  assert.equal((await open).ok, true);
  assert.equal((await h.reset()).status, 409);
  const close = h.server.endStream();
  assert.equal((await h.reset()).status, 409);
  closing.resolve();
  await close;
  assert.equal(h.control.status(id).status, "saved");
});

test("POST の途中でロールや場が変わったら、閉場に戻っていても実行しない", { timeout: 5000 }, async t => {
  const h = await serve(t);
  save(h.control);
  for (const change of ["role", "venue"]) {
    const entered = Promise.withResolvers();
    h.beforeBody(() => entered.resolve());
    const pending = Promise.withResolvers();
    const req = request(h.url + path, { method: "POST", headers }, response => {
      response.resume();
      pending.resolve(response.statusCode);
    });
    req.on("error", pending.reject);
    req.flushHeaders();
    await entered.promise;
    if (change === "role") h.select("nova");
    else {
      assert.equal((await h.server.startStream({ experience: "discord" })).ok, true);
      await h.server.endStream();
    }
    req.end(JSON.stringify(valid));
    assert.equal(await pending.promise, 409);
    assert.equal(h.control.status(id).status, "saved");
    h.select(id);
  }
});

test("リセットの例外は固定文だけにし、本文・パス・例外を返さない", async t => {
  const h = await serve(t, { onResetShortTermMemory() { throw new Error("private-error"); } });
  save(h.control);
  const response = await h.reset();
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "短期記憶をリセットできませんでした" });
  assert.equal(h.control.status(id).status, "saved");
});

test("表示中のロールと記憶のロールが不一致なら削除しない。リセット失敗後は旧版を維持して再試行できる", async t => {
  let selected = "nova";
  const h = await serve(t, { roleStatus: () => ({ id: selected }) });
  save(h.control);
  assert.equal((await h.reset()).status, 409);
  selected = id;
  const fail = t.mock.method(h.store, "reset", () => ({ ok: false, error: "reset" }));
  assert.equal((await h.reset()).status, 500);
  assert.equal(h.control.status(id).failure, "reset");
  assert.equal(h.store.read(id).record.payload, payload);
  fail.mock.restore();
  assert.equal((await h.reset()).status, 200);
  assert.deepEqual(h.control.status(id), empty);
});

test("SSE のログと状態には保存・復元・失敗・リセットの公開項目だけを載せる", { timeout: 5000 }, async t => {
  const h = await serve(t);
  const stream = await fetch(h.url + "/api/events");
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());
  save(h.control, "checkpoint");
  const binding = h.control.forSession(id, false);
  binding.onEvent({ type: "restored", phase: "restore", payload });
  binding.beginSave("final").fail();
  binding.onEvent({ type: "failed", phase: "final", reason: "private-error" });
  assert.equal((await h.reset()).status, 200);
  let text = "";
  while (!text.includes('"kind":"reset"')) text += (await reader.read()).value;
  const events = text.split("\n\n").filter(frame => frame.startsWith("event: diagnostic"))
    .map(frame => JSON.parse(frame.split("data: ")[1])).filter(e => e.type === "shortTermMemory");
  assert.deepEqual(events.map(e => e.kind), ["saved", "restored", "failed", "reset"]);
  assert.doesNotMatch(JSON.stringify(events), /秘密|private-error|private-diary-path|payload|encrypted_content/);
  assert.match(text, /"status":"restored"/);
  assert.match(text, /"failure":"final"/);
  assert.doesNotMatch(text, /秘密|private-error|payload|encrypted_content/);
});
