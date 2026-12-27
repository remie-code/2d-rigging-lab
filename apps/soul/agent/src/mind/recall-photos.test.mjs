import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareMemoryFolder } from "../memory/memory-store.mjs";
import { createReflectionWorkspace } from "./reflection-workspace.mjs";
import { diaryPhotoPath, readDiaryReflection } from "./diary-reflection.mjs";
import { createStreamRecordLog, writeStreamRecord } from "./memory.mjs";
import { RECALL_SUMMARY_MAX_CHARS, runRecall } from "./recall.mjs";
import { createRecallDesk } from "./recall-desk.mjs";

const roleId = "fable";
const frames = [1, 2, 3].map(n => Buffer.from([0xff, 0xd8, 0, n, 0xff, 0xd9]));
const fake = "photo:" + "b".repeat(64);
const control = id => `写真: [${id}]`;
const tick = () => new Promise(resolve => setImmediate(resolve));

async function makeDiary(t) {
  const root = await mkdtemp(join(tmpdir(), "soul-recall-photos-"));
  const workspace = createReflectionWorkspace({ roleId, tempDir: root });
  t.after(async () => {
    await workspace.dispose();
    await rm(root, { force: true, recursive: true });
  });
  const dir = join(root, roleId);
  assert.equal((await prepareMemoryFolder({ dir })).ok, true);
  workspace.accept(frames);
  const room = await workspace.prepare([]);
  await writeFile(join(room.root, "reflection.json"), JSON.stringify({ photos: room.photos.map(({ id }) => ({ id })) }));
  const reflection = await readDiaryReflection(room, roleId);
  const body = join(dir, "test.md");
  const result = await writeStreamRecord({
    dir, roleId, entries: [], record: createStreamRecordLog({ startedAtMs: Date.now() }),
    materials: { documents: [], replies: [], workdirs: [], reflection },
    create: () => ({
      async ask() {
        await writeFile(body, "あの日のこと。");
        return { replyText: "済み" };
      },
      async dispose() {}
    })
  });
  assert.equal(result.written, true);
  await workspace.dispose();
  const ids = [...(await readFile(body, "utf8")).matchAll(/^- 写真 \[(photo:[a-f0-9]{64})\]/gm)].map(match => match[1]);
  assert.equal(ids.length, 3);
  return { dir, ids };
}

async function search(dir, replyText, patch = {}) {
  const replies = [];
  const warnings = [];
  const prompts = [];
  const result = await runRecall({
    dir, roleId, request: "このときの写真は？", entries: [], nowMs: Date.now(),
    create: options => ({
      async ask(content) {
        assert.equal(options.cwd, dir);
        assert.equal(options.sandbox, "read-only");
        prompts.push(content);
        return { replyText };
      },
      async dispose() {}
    }),
    onReply: text => replies.push(text), onWarning: text => warnings.push(text), ...patch
  });
  return { result, prompts, replies, warnings };
}

test("the searcher's dedicated lines recover multiple selected originals in order outside the summary limit", async t => {
  const { dir, ids } = await makeDiary(t);
  const prose = "あ".repeat(RECALL_SUMMARY_MAX_CHARS + 10) + "末尾も記録する";
  const answer = ["見つかった", prose, ...[ids[2], ids[0], ids[2]].map(control)].join("\r\n");
  const { result, replies, warnings, prompts } = await search(dir, answer, {
    request: `確認したい [${ids[0]}]`, entries: [{ text: control(ids[1]) }]
  });
  assert.match(prompts[0], /写真: \[photo:小文字の16進数字64桁\]/);
  assert.ok(!prompts[0].includes(ids[0]) && !prompts[0].includes(ids[1]));
  assert.deepEqual(result, {
    found: true, summary: "あ".repeat(RECALL_SUMMARY_MAX_CHARS) + "…",
    recallPhotos: [{ id: ids[2], bytes: frames[2] }, { id: ids[0], bytes: frames[0] }]
  });
  assert.equal(replies[0].trim(), "見つかった\r\n" + prose);
  assert.deepEqual(warnings, []);
});

test("missing, tampered, unknown and other-role photos leave text and any valid selections available", async t => {
  const { dir, ids } = await makeDiary(t);
  await rm(join(dir, diaryPhotoPath(ids[0])));
  await writeFile(join(dir, diaryPhotoPath(ids[1])), frames[0]);
  const answer = ["見つかった", "大切な場面。", ...[...ids, fake].map(control)].join("\n");
  const mixed = await search(dir, answer);
  assert.deepEqual(mixed.result, { found: true, summary: "大切な場面。", recallPhotos: [{ id: ids[2], bytes: frames[2] }] });
  assert.equal(mixed.warnings.length, 1);
  assert.doesNotMatch(mixed.warnings.join(" "), /photo:|_photos|大切な場面|fable/);
  const other = await search(dir, answer, { roleId: "different" });
  assert.deepEqual(other.result, { found: true, summary: "大切な場面。" });
  const photoOnly = await search(dir, "見つかった\n" + control(ids[2]));
  assert.deepEqual(photoOnly.result.recallPhotos, [{ id: ids[2], bytes: frames[2] }]);
  assert.ok(photoOnly.result.found && photoOnly.result.summary);
  const missing = await search(dir, "見つかった\n" + control(ids[0]));
  assert.deepEqual(missing.result, { found: false, summary: "" });
});

test("text, inline diary references, negative answers, paths and URLs cannot select a file", async t => {
  const { dir, ids } = await makeDiary(t);
  const id = ids[0];
  const legacy = "見つかった\n昔の日記には文章だけ。";
  const old = await search(dir, legacy);
  assert.deepEqual(old.result, { found: true, summary: "昔の日記には文章だけ。" });
  assert.deepEqual(old.replies, [legacy]);
  for (const text of [
    `見つかった\n本文に [${id}] があった。`, `見つかった\n- 写真 [${id}] 2026-12-27`,
    `見つかった\n${control(id)} 追加`, `見つかった\n写真: [../${diaryPhotoPath(id)}]`,
    `見つかった\n写真: [https://example.invalid/${id}]`, `見つかった\n写真: [${id.toUpperCase()}]`,
    `見つからなかった\n${control(id)}`, `推測\n${control(id)}`
  ]) {
    const { result, warnings, replies } = await search(dir, text);
    assert.equal(result.recallPhotos, undefined, text);
    assert.deepEqual(warnings, []);
    assert.ok(!JSON.stringify([result, replies]).includes(id));
  }
  const noRole = await search(dir, legacy + "\n" + control(id), { roleId: undefined });
  assert.deepEqual(noRole.result, old.result);
  assert.doesNotMatch(noRole.prompts[0], /写真: \[photo:/);
});

const photos = [{ id: fake, bytes: frames[0] }, { id: "photo:" + "c".repeat(64), bytes: frames[2] }];
const found = { found: true, summary: "写真の要約", recallPhotos: photos };

function deskFor(patch = {}) {
  const calls = { fires: [], defers: [], events: [], results: [], judges: [], errors: [] };
  const desk = createRecallDesk({
    runRecall: async () => found, getEntries: () => [], getName: () => "サキ", isBusy: () => false,
    judge: async input => { calls.judges.push(input); return { answers: {} }; },
    fire: async opts => { calls.fires.push(opts); return { fired: true }; },
    defer: (...args) => { calls.defers.push(args); }, onEvent: e => calls.events.push(e),
    onResult: r => calls.results.push(r), onRecallError: e => calls.errors.push(e), onJudgeError: e => calls.errors.push(e),
    ...patch
  });
  return { desk, calls };
}

test("the immediate delivery keeps its photos through a busy retry, separate from the judge and diagnostics", async () => {
  const attempts = [];
  const { desk, calls } = deskFor({
    fire: async opts => {
      attempts.push(opts);
      return attempts.length === 1 ? { reason: "busy" } : { fired: true };
    }
  });
  desk.request(`あの日の写真 [${fake}]`);
  await tick();
  assert.equal(desk.pendingDeliveries(), 1);
  desk.notifyIdle();
  await tick();
  assert.equal(attempts.length, 2);
  assert.equal(desk.pendingDeliveries(), 0);
  for (const attempt of attempts) {
    assert.deepEqual(attempt.recallPhotos, photos);
    assert.doesNotMatch(JSON.stringify([attempt.instruction, attempt.cause]), /photo:|Buffer/);
  }
  assert.equal(calls.judges.length, 2);
  assert.doesNotMatch(JSON.stringify(calls), /photo:|Buffer/);
  assert.doesNotMatch(JSON.stringify(calls.events), /写真の要約/);
  desk.dispose();
});

test("malformed photo controls never reach text consumers, and recent transcript IDs stay out of the judge", async () => {
  const answer = [
    "見つかった", "写真: 今日はいい天気だった。",
    "写真: [data:image/jpeg;base64,/9j/AA==]", "写真: [https://example.invalid/secret.jpg]",
    "写真: [../secret.jpg]", "写真： [file:///private]", "写真: [photo:not-an-id]"
  ].join("\n");
  const { desk, calls } = deskFor({
    getEntries: () => [{ text: `最近の話 [${fake}]`, speaker: "you", appendedAtMs: Date.now() }],
    runRecall: job => runRecall({
      ...job, dir: tmpdir(), roleId,
      create: () => ({ async ask() { return { replyText: answer }; }, async dispose() {} })
    })
  });
  desk.request("どんな日？");
  await tick();
  assert.equal(calls.results[0].reply.trim(), "見つかった\n写真: 今日はいい天気だった。");
  assert.match(calls.judges[0].input, /最近の話/);
  assert.match(calls.fires[0].instruction, /今日はいい天気だった/);
  assert.equal(calls.fires[0].recallPhotos, undefined);
  assert.doesNotMatch(JSON.stringify(calls), /photo:|secret|data:image|base64|9j|example\.invalid|private/);
  desk.dispose();
});

test("inline data URIs are removed before search, judgement, writer and diagnostics", async () => {
  const image = "data:image/jpeg;base64,/9j/AA==";
  const warnings = [];
  const prompts = [];
  const { desk, calls } = deskFor({
    runRecall: job => runRecall({
      ...job, dir: tmpdir(), roleId, onWarning: line => warnings.push(line),
      create: options => ({
        async ask(content) {
          prompts.push(content);
          options.onWarning("非公開の中身 " + image);
          return { replyText: "見つかった\n思い出 " + image };
        },
        async dispose() {}
      })
    })
  });
  desk.request("日記 " + image);
  await tick();
  assert.equal(calls.fires.length, 1);
  assert.deepEqual(warnings, ["recall: photo processing failed"]);
  assert.doesNotMatch(JSON.stringify([prompts, calls, warnings]), /data:image|base64|9j\/AA|非公開の中身/);
  desk.dispose();
});

for (const [name, patch] of [
  ["self-fire off", { isSelfFireOn: () => false }], ["killed", { isKilled: () => true }],
  ["avoided", { judge: async () => ({ answers: { avoid: { type: "predicate", probability: 1 } } }) }],
  ["fire rejected", { fire: async () => ({ reason: "unavailable" }) }]
]) {
  test(`deferred delivery keeps the matching photos once when ${name}`, async () => {
    const { desk, calls } = deskFor(patch);
    desk.request("昨日");
    await tick();
    desk.notifyIdle();
    await tick();
    assert.equal(calls.defers.length, 1);
    const [note, attached] = calls.defers[0];
    assert.match(note, /写真の要約/);
    assert.deepEqual(attached, photos);
    assert.doesNotMatch(JSON.stringify([note, calls.results, calls.events]), /photo:|Buffer/);
    desk.dispose();
  });
}

test("stopping a venue during a judgement drops pictures and text before delivery", async () => {
  const gate = Promise.withResolvers();
  const { desk, calls } = deskFor({ judge: () => gate.promise });
  desk.request("古い場");
  await tick();
  desk.stopAccepting();
  gate.resolve({ answers: {} });
  await tick();
  assert.equal(desk.pendingDeliveries(), 0);
  assert.deepEqual(calls.fires, []);
  assert.deepEqual(calls.defers, []);
  await desk.waitForIdle();
});

test("normal close keeps the full accepted reply for the final writer, without controls or photo delivery", async t => {
  const { dir, ids } = await makeDiary(t);
  const gate = Promise.withResolvers();
  const answer = "見つかった\n" + "長".repeat(RECALL_SUMMARY_MAX_CHARS + 50) + "最後の言葉";
  const { desk, calls } = deskFor({
    runRecall: job => runRecall({
      ...job, dir, roleId,
      create: () => ({
        async ask() {
          await gate.promise;
          return { replyText: answer + "\n" + control(ids[0]) };
        },
        async dispose() {}
      })
    })
  });
  desk.request("閉じる前の頼み");
  desk.stopAccepting();
  gate.resolve();
  await desk.waitForIdle();
  assert.equal(calls.results[0].reply.trim(), answer);
  assert.deepEqual([calls.fires, calls.defers, calls.judges], [[], [], []]);
  assert.doesNotMatch(JSON.stringify(calls.events), /photo:|最後の言葉|Buffer/);
});

test("a replaced desk drops late replies, and legacy text-only requests carry no extra fields or arguments", async () => {
  const previous = Promise.withResolvers();
  const old = deskFor({ runRecall: () => previous.promise });
  old.desk.request("前の場");
  old.desk.dispose();
  previous.resolve(found);
  await old.desk.waitForIdle();
  assert.deepEqual([old.calls.fires, old.calls.defers, old.calls.results], [[], [], []]);
  for (const silent of [false, true]) {
    const fresh = deskFor({ runRecall: async () => ({ found: true, summary: "過去の文章" }), isSelfFireOn: () => !silent });
    fresh.desk.request("次の場");
    await tick();
    if (silent) assert.equal(fresh.calls.defers[0].length, 1);
    else assert.deepEqual(Object.keys(fresh.calls.fires[0]), ["instruction", "cause"]);
    fresh.desk.dispose();
  }
});

test("a failed search cannot send a previous photo through the next request or diagnostics", async () => {
  const { desk, calls } = deskFor({
    runRecall: async job => {
      if (job.request === "1") return found;
      throw new Error("recall failed " + fake);
    }
  });
  desk.request("1");
  desk.request("2");
  await tick();
  assert.deepEqual(calls.fires[0].recallPhotos, photos);
  assert.equal(calls.fires[1].recallPhotos, undefined);
  assert.doesNotMatch(JSON.stringify([calls.events, calls.errors]), /photo:|写真の要約|Buffer/);
  desk.dispose();
});
