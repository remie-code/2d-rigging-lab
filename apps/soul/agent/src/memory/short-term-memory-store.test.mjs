import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { sweepCodexRollouts } from "../mind/codex-session.mjs";
import { DEFAULT_MEMORY_DIR } from "./memory-store.mjs";
import { createShortTermMemoryStore, DEFAULT_SHORT_TERM_MEMORY_DIR } from "./short-term-memory-store.mjs";

const compaction = { type: "compaction", id: "cmp_123abc", encrypted_content: "YmFzZTY0dGVzdA==" };
const payload = JSON.stringify({ version: 1, items: [compaction] });
const other = JSON.stringify({ version: 1, items: [{ ...compaction, encrypted_content: "YW5vdGhlcnRlc3Q=" }] });
const empty = { ok: true, record: null, saveFailed: false };
const stale = { ok: false, error: "stale" };

// チェックサムが正しくても形式や payload が合わない場合の読出しを試す。
function withChecksum(record) {
  const checksum = createHash("sha256").update(JSON.stringify(record)).digest("hex");
  return JSON.stringify({ ...record, checksum });
}

function fixture(t) {
  const home = fs.mkdtempSync(join(tmpdir(), "soul-short-term-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = join(home, "agent", "short-term-memory");
  const reopen = () => createShortTermMemoryStore({ root });
  return { home, root, reopen, store: reopen(), file: join(root, "fable.json") };
}

test("日記とは別の根。ロールを往復しても保存時刻・会話の時点・契機・本文を個別に引き継ぐ", (t) => {
  assert.equal(dirname(DEFAULT_SHORT_TERM_MEMORY_DIR), dirname(DEFAULT_MEMORY_DIR));
  assert.equal(basename(DEFAULT_SHORT_TERM_MEMORY_DIR), "short-term-memory");
  const { root, store, reopen } = fixture(t);
  assert.deepEqual(store.read("fable"), empty);
  assert.equal(fs.existsSync(root), false);
  const first = store.beginSave("fable", "checkpoint");
  const second = store.beginSave("nova", "final").save(other);
  assert.equal(second.ok, true);
  assert.equal(second.coveredThroughMs, second.savedAtMs);
  const result = first.save(payload, 1000);
  assert.deepEqual(result, { ok: true, trigger: "checkpoint", savedAtMs: result.savedAtMs, coveredThroughMs: 1000 });
  assert.ok(result.savedAtMs > 1000);
  const fresh = reopen();
  assert.deepEqual(fresh.read("fable"), {
    ok: true, saveFailed: false,
    record: { version: 1, roleId: "fable", savedAtMs: result.savedAtMs, coveredThroughMs: 1000, trigger: "checkpoint", payload }
  });
  assert.deepEqual(fresh.read("nova"), {
    ok: true, saveFailed: false,
    record: { version: 1, roleId: "nova", savedAtMs: second.savedAtMs, coveredThroughMs: second.savedAtMs, trigger: "final", payload: other }
  });
  assert.deepEqual(fs.readdirSync(root).sort(), ["fable.json", "nova.json"]);
});

test("実際の rollout 掃除を架空のホームで実行しても短期記憶は残る。リセットは他ロール・日記・台帳に触れない", (t) => {
  const { home, root, store } = fixture(t);
  const diary = join(dirname(root), "memories", "fable");
  const sessions = join(home, ".codex", "sessions");
  const ledgerPath = join(dirname(root), "codex-rollouts.local.json");
  const rollout = join(sessions, "rollout-2026-01-01T00-00-00-test-thread.jsonl");
  fs.mkdirSync(diary, { recursive: true });
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(join(diary, "day.md"), "架空の日記");
  fs.writeFileSync(rollout, "{}");
  fs.writeFileSync(ledgerPath, JSON.stringify({ threadIds: ["test-thread"] }));
  assert.equal(store.beginSave("fable", "final").save(payload).ok, true);
  assert.equal(store.beginSave("nova", "final").save(other).ok, true);
  assert.equal(sweepCodexRollouts({ ledgerPath, homeDir: home }).deleted, 1);
  assert.equal(fs.existsSync(rollout), false);
  assert.equal(store.read("fable").record.payload, payload);
  const ledger = fs.readFileSync(ledgerPath, "utf8");
  assert.deepEqual(store.reset("fable"), { ok: true });
  assert.deepEqual(store.read("fable"), empty);
  assert.equal(store.read("nova").record.payload, other);
  assert.equal(fs.readFileSync(ledgerPath, "utf8"), ledger);
  assert.deepEqual(fs.readdirSync(diary), ["day.md"]);
  assert.equal(fs.readFileSync(join(diary, "day.md"), "utf8"), "架空の日記");
});

test("不正なロール名をパスにせず、既存ロールへ代替しない", (t) => {
  const { root, store } = fixture(t);
  const invalid = { ok: false, error: "invalid-role" };
  for (const id of ["", "..", "../fable", "..\\fable", "Fable", "com1", "nul", null, {}]) {
    assert.deepEqual(store.read(id), invalid);
    assert.deepEqual(store.beginSave(id, "final").save(payload), invalid);
    assert.deepEqual(store.beginSave(id, "final").fail(), invalid);
    assert.deepEqual(store.reset(id), invalid);
  }
  assert.equal(fs.existsSync(root), false);
});

test("読出しでも形式・時点・ロール・payload を検査し、壊れたデータや本文を返さない", (t) => {
  const { file, store, reopen } = fixture(t);
  assert.equal(store.beginSave("fable", "final").save(payload).ok, true);
  const valid = store.read("fable").record;
  for (const patch of [
    { version: 2 }, { roleId: "nova" }, { trigger: "other" }, { savedAtMs: -1 }, { coveredThroughMs: valid.savedAtMs + 1 },
    { savedAtMs: "now" }, { private: "unexpected" }, { payload: {} }, { payload: '{"version":2}' }, { payload: "secret" }
  ]) {
    fs.writeFileSync(file, withChecksum({ ...valid, ...patch }));
    assert.deepEqual(reopen().read("fable"), { ok: false, error: "corrupt" });
  }
  fs.writeFileSync(file, '{"secret":');
  assert.deepEqual(store.read("fable"), { ok: false, error: "corrupt" });
  assert.equal(store.beginSave("fable", "final").save(other).ok, true);
  assert.equal(store.read("fable").record.payload, other);
});

test("JSON としては正常な圧縮項目の 1 文字の破損も、保存時のチェックサムで検出する", (t) => {
  const { file, store, reopen } = fixture(t);
  assert.equal(store.beginSave("fable", "final").save(payload).ok, true);
  const previous = fs.readFileSync(file, "utf8");
  const changed = previous.replace("YmFz", "ZmFz");
  assert.notEqual(changed, previous);
  fs.writeFileSync(file, changed);
  assert.deepEqual(reopen().read("fable"), { ok: false, error: "corrupt" });
});

test("画像・直接音声・未対応形式は保存前と読出し時に拒否。元データを失敗理由やログに出さない", (t) => {
  const { file, store, root } = fixture(t);
  assert.equal(store.beginSave("fable", "checkpoint").save(payload).ok, true);
  const previous = fs.readFileSync(file, "utf8");
  const valid = store.read("fable").record;
  const logs = ["log", "warn", "error"].map((key) => t.mock.method(console, key, () => {}));
  for (const part of [
    { type: "input_image", image_url: "data:image/png;base64,AAAA" },
    { type: "input_audio", input_audio: { data: "QUFBQQ==", format: "wav" } },
    { type: "future_item", secret: "unknown" }
  ]) {
    const unsafe = JSON.stringify({ version: 1, items: [compaction, { type: "message", role: "user", content: [part] }] });
    assert.deepEqual(store.beginSave("fable", "final").save(unsafe), { ok: false, error: "invalid-record" });
    assert.equal(fs.readFileSync(file, "utf8"), previous);
    assert.equal(fs.statSync(`${file}.tmp`).size, 0);
    assert.deepEqual(fs.readdirSync(root).sort(), ["fable.json", "fable.json.tmp"]);
    fs.writeFileSync(file, withChecksum({ ...valid, payload: unsafe }));
    assert.deepEqual(store.read("fable"), { ok: false, error: "corrupt" });
    fs.writeFileSync(file, previous);
  }
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
});

test("部分書込・置換の失敗は旧版を保つ。空の印を再起動後にも読めて、次の成功で解消する", (t) => {
  const { file, store, reopen } = fixture(t);
  assert.equal(store.beginSave("fable", "checkpoint").save(payload, 1000).ok, true);
  const previous = fs.readFileSync(file, "utf8");
  const old = store.read("fable");
  const write = fs.writeFileSync;
  for (const method of ["writeFileSync", "renameSync"]) {
    const failure = t.mock.method(fs, method, (path) => {
      if (method === "writeFileSync") write(path, "{");
      throw new Error("private information");
    });
    try {
      assert.deepEqual(store.beginSave("fable", "final").save(other), { ok: false, error: "write" });
    } finally {
      failure.mock.restore();
    }
    assert.equal(fs.readFileSync(file, "utf8"), previous);
    assert.equal(fs.statSync(`${file}.tmp`).size, 0);
    assert.deepEqual(reopen().read("fable"), { ...old, saveFailed: true });
  }
  assert.equal(store.beginSave("fable", "final").save(other).ok, true);
  assert.equal(reopen().read("fable").record.payload, other);
  assert.equal(reopen().read("fable").saveFailed, false);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
});

test("本体を消せずリセットが失敗したら、既存の正常版と以前の失敗の印をどちらも保つ", (t) => {
  const { file, store, reopen } = fixture(t);
  assert.equal(store.beginSave("fable", "checkpoint").save(payload).ok, true);
  assert.equal(store.beginSave("fable", "final").fail().ok, false);
  const previous = store.read("fable");
  assert.equal(previous.saveFailed, true);
  const remove = fs.rmSync;
  const failure = t.mock.method(fs, "rmSync", (path, options) => {
    if (path === file) throw new Error("locked");
    return remove(path, options);
  });
  try {
    assert.deepEqual(store.reset("fable"), { ok: false, error: "reset" });
  } finally {
    failure.mock.restore();
  }
  assert.deepEqual(reopen().read("fable"), previous);
  assert.deepEqual(store.reset("fable"), { ok: true });
  assert.deepEqual(reopen().read("fable"), empty);
});

test("初回の抽出失敗・書き込み中の終了を初回未保存と区別し、リセット後は失敗を引きずらない", (t) => {
  const { file, store, reopen } = fixture(t);
  assert.deepEqual(store.beginSave("fable", "final").fail(), { ok: false, error: "capture" });
  assert.deepEqual(reopen().read("fable"), { ...empty, saveFailed: true });
  assert.equal(store.beginSave("fable", "checkpoint").save(payload).ok, true);
  const old = store.read("fable");
  fs.writeFileSync(`${file}.tmp`, '{"partial":');
  assert.deepEqual(reopen().read("fable"), { ...old, saveFailed: true });
  assert.deepEqual(store.reset("fable"), { ok: true });
  assert.deepEqual(reopen().read("fable"), empty);
  assert.equal(fs.existsSync(`${file}.tmp`), false);
});

test("後続保存・リセット後は遅い完了と失敗を無視。古い予約や二重完了で巻き戻さない", (t) => {
  const { store, reopen } = fixture(t);
  const early = store.beginSave("fable", "checkpoint");
  const later = reopen().beginSave("fable", "final");
  assert.deepEqual(early.fail(), stale);
  assert.equal(later.save(other).ok, true);
  assert.deepEqual(early.save(payload), stale);
  assert.deepEqual(later.fail(), stale);
  assert.equal(store.read("fable").record.payload, other);
  assert.equal(store.read("fable").saveFailed, false);
  const pending = store.beginSave("fable", "final");
  assert.deepEqual(reopen().reset("fable"), { ok: true });
  assert.deepEqual(pending.save(payload), stale);
  assert.deepEqual(pending.fail(), stale);
  assert.deepEqual(store.read("fable"), empty);
});

test("保存先の障害は初回扱いせず、対象外のフォルダを消さない", (t) => {
  const { file, store } = fixture(t);
  fs.mkdirSync(file, { recursive: true });
  fs.writeFileSync(join(file, "unrelated"), "safe");
  assert.deepEqual(store.read("fable"), { ok: false, error: "read" });
  assert.deepEqual(store.beginSave("fable", "final").save(payload), { ok: false, error: "write" });
  assert.deepEqual(store.reset("fable"), { ok: false, error: "reset" });
  assert.equal(fs.readFileSync(join(file, "unrelated"), "utf8"), "safe");
});
