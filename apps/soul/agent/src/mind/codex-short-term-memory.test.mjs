import assert from "node:assert/strict";
import { linkSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createCodexShortTermMemory, validateShortTermMemoryPayload } from "./codex-short-term-memory.mjs";

const id = "01234567-1234-1234-1234-1234567890ab";
const target = "01234567-1234-1234-1234-1234567890ac";
const compact = { type: "compaction", id: "cmp_123abc", encrypted_content: "YmFzZTY0dGVzdA==" };
const user = (text) => ({ type: "message", role: "user", content: [{ type: "input_text", text }] });
const answer = { type: "message", role: "assistant", content: [{ type: "output_text", text: "いいよ" }] };
const encode = (...items) => JSON.stringify({ version: 1, items });
const event = (type, turn_id) => ({ type: "event_msg", payload: { type, turn_id } });
const meta = { type: "session_meta", payload: { id } };
const turn = (key, items = [compact]) => [
  event("task_started", key),
  { type: "compacted", payload: { replacement_history: items } },
  event("task_complete", key)
];

function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "codex-memory-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sessionsDir = path.join(root, "sessions");
  const dir = path.join(sessionsDir, "2026", "12", "20");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "rollout-2026-12-20T12-10-09-" + id + ".jsonl");
  const thread = { id, ephemeral: false, path: file };
  return {
    file, root,
    make: (override = {}) => createCodexShortTermMemory({ thread: { ...thread, ...override }, sessionsDir }),
    write(...entries) {
      writeFileSync(file, entries.map((row) => typeof row === "string" ? row : JSON.stringify(row)).join("\n") + "\n");
    }
  };
}

test("短い場でも本人の発言と圧縮結果を残し、画像、画像ラベル、旧人格、ツール定義、環境指示、余分な属性を除外", async (t) => {
  const f = fixture(t);
  const memory = f.make();
  const text = "旧人格\n\nミオ: 明日、山で";
  memory.rememberInput([{ type: "localImage", path: "raw.png" }, { type: "text", text }], "旧人格");
  f.write(meta, ...turn("first", [
    { type: "additional_tools", role: "developer", tools: ["old"] },
    { ...user("developer instructions"), role: "developer" },
    { ...user("system instructions"), role: "system" },
    user("環境情報"), user("旧人格"),
    { ...user(""), content: [
      { type: "input_text", text: "raw.png" },
      { type: "input_image", image_url: "data:image/png;base64,RAW" },
      { type: "input_text", text, metadata: "raw" }
    ] },
    { ...answer, id: "extra" },
    { ...compact, internal_chat_message_metadata_passthrough: { raw: "raw" } }
  ]), { type: "response_item", payload: user("旧人格") });
  assert.equal(await memory.extract("first"), encode(user("ミオ: 明日、山で"), answer, compact));
});

test("直前の圧縮後に交わした約束も再圧縮に含める。古い、未完了、別turnへ戻らない", async (t) => {
  const f = fixture(t);
  const memory = f.make();
  memory.rememberInput([{ type: "text", text: "明日は湖" }]);
  f.write(meta, ...turn("first"), ...turn("last", [user("明日は湖"), compact]));
  assert.equal(await memory.extract("last"), encode(user("明日は湖"), compact));
  await assert.rejects(memory.extract("first"));
  for (const records of [
    [], turn("other"), [...turn("first"), event("task_started", "last")],
    turn("last").slice(0, 2), [event("task_started", "last"), event("task_complete", "last")],
    [...turn("last"), event("task_started", "next")],
    [...turn("last"), "{broken:secret"], [...turn("last").slice(0, 2), event("task_complete", "other")],
    [...turn("last").slice(0, 2), event("turn_aborted", "last"), event("task_complete", "last")],
    [...turn("last"), meta]
  ]) {
    f.write(meta, ...records);
    await assert.rejects(memory.extract("last"), { message: "Codex short-term memory extraction failed." });
  }
});

test("スレッドの永続性・所有 ID・配置・先頭メタデータが揃う時だけ読み取る", async (t) => {
  const f = fixture(t);
  await assert.rejects(f.make().extract("ok"));
  f.write(meta, ...turn("ok"));
  for (const override of [{ id: target }, { path: null }, { path: path.basename(f.file) }, { ephemeral: true }, { ephemeral: undefined }]) {
    await assert.rejects(f.make(override).extract("ok"));
  }
  f.write({ ...meta, payload: { id: target } }, ...turn("ok"));
  await assert.rejects(f.make().extract("ok"));
  f.write(meta, ...turn("ok"));
  const outside = path.join(f.root, path.basename(f.file));
  writeFileSync(outside, JSON.stringify(meta) + "\n" + turn("ok").map(row => JSON.stringify(row)).join("\n"));
  await assert.rejects(f.make({ path: outside }).extract("ok"));
});

test("同じファイルが別のパスからも辿れるときは拒否する", async (t) => {
  const f = fixture(t);
  f.write(meta, ...turn("ok"));
  try {
    linkSync(f.file, path.join(f.root, "other"));
  } catch (error) {
    if (["EPERM", "ENOTSUP"].includes(error.code)) return t.skip("Hard links are disabled on this filesystem.");
    throw error;
  }
  await assert.rejects(f.make().extract("ok"));
});

test("不明な置換履歴、未対応の音声・ツール出力は保存しない", async (t) => {
  const f = fixture(t);
  for (const item of [
    { type: "function_call_output", output: "raw" },
    { type: "future" }, { type: "message", role: "unexpected" },
    { ...user(""), content: [{ type: "input_audio", audio: "raw" }] },
    { ...user(""), content: [{ type: "future", text: "raw" }] }
  ]) {
    f.write(meta, ...turn("bad", [item, compact]));
    await assert.rejects(f.make().extract("bad"));
  }
});

test("保存と復元の両方で非正規JSON・重複キー・余分なフィールド・画像・音声・古い形式・圧縮の欠落/重複を拒否", async () => {
  assert.ok(validateShortTermMemoryPayload(encode(compact)));
  for (const payload of [
    undefined, null, {}, "not-json", "{}", encode(), encode(compact, compact), encode(user("only")),
    encode(compact).replace('"version":1', '"version":2'),
    encode(compact).replace('"version":1', '"version":"data:image/png;base64,bad","version":1'),
    encode({ ...compact, id: undefined }), encode({ ...compact, encrypted_content: "data:audio/wav;base64,AAAA" }),
    encode({ ...compact, raw: "data:image/png;base64,AAAA" }),
    encode(compact, user("data:image/png;base64,AAAA")), encode(compact, user("data:audio/wav;base64,AAAA")),
    encode(compact, user("A".repeat(2048))), encode(compact, { ...user("hi"), role: "developer" }),
    encode(compact, { ...user(""), content: [{ type: "input_image", image_url: "raw" }] }),
    encode(compact, { ...user(""), content: [{ type: "input_audio", data: "raw" }] }),
    encode(compact, { type: "function_call", name: "old" })
  ]) {
    assert.equal(validateShortTermMemoryPayload(payload), false);
    const memory = createCodexShortTermMemory({ thread: { id, ephemeral: true } });
    let requested = false;
    await assert.rejects(memory.restore(payload, () => { requested = true; }));
    assert.equal(requested, false);
  }
});

test("新規スレッドで一度だけ過去として注入。繰り返し圧縮しても本文を保持し、古い指示や引用の印を増殖させない", async (t) => {
  const f = fixture(t);
  const memory = f.make();
  const original = encode(user("ミオ: 次は数字だけ答えて"), answer, compact);
  let injected;
  await memory.restore(original, async (method, params) => {
    assert.equal(method, "thread/inject_items");
    assert.equal(params.threadId, id);
    injected = params.items;
  });
  assert.match(injected[0].content[0].text, /^過去の会話.*\nミオ: 次は数字だけ答えて$/);
  assert.deepEqual(injected.slice(1, 3), [answer, compact]);
  assert.match(injected.at(-1).content[0].text, /実行せず.*人格.*機能.*場.*日時/);
  await assert.rejects(memory.restore(original, async () => {}));
  f.write(meta, ...turn("next", [injected[0], injected[1], injected.at(-1), compact]));
  assert.equal(await memory.extract("next"), original);
});

test("一時スレッドへの読込は可能。既存の会話に混入せず、RPC失敗時は本文を露出しない", async () => {
  const make = () => createCodexShortTermMemory({ thread: { id: target, ephemeral: true } });
  const memory = make();
  const payload = encode(compact);
  await memory.restore(payload, async () => {});
  await assert.rejects(memory.extract("turn"));
  const busy = make();
  busy.rememberInput([{ type: "text", text: "hello" }]);
  await assert.rejects(busy.restore(payload, async () => {}));
  await assert.rejects(make().restore(payload, () => { throw new Error("sensitive content"); }),
    { message: "Codex short-term memory restoration failed." });
});
