import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pinnedGitArgs, prepareMemoryFolder } from "../memory/memory-store.mjs";
import { diaryPhotoId, diaryPhotoPath, readDiaryPhoto, readDiaryReflection } from "./diary-reflection.mjs";
import { createReflectionWorkspace } from "./reflection-workspace.mjs";
import { createStreamRecordLog, writeStreamRecord } from "./memory.mjs";
import { organiseMemory } from "./memory-organizer.mjs";
import { createMemoryRecorder } from "./venue-memory-recorder.mjs";

const roleId = "fable";
const photos = ["first", "private-unselected", "third"].map(text => Buffer.from(text));
const date = Date.UTC(2026, 11, 26, 21);
const fileName = "2026-12-27.md";
const defaultSelection = { message: "明日も遊ぼう。", photos: [
  { id: "p00000003", caption: "最後の一枚\n好き！" }, { id: "p00000001" }, { id: "p00000003", caption: "重複" }
] };

async function fixture(t) {
  const tempDir = await mkdtemp(join(tmpdir(), "diary-reflection-test-"));
  const workspace = createReflectionWorkspace({ roleId, tempDir, nowImpl: () => date });
  t.after(async () => {
    await workspace.dispose();
    await rm(tempDir, { recursive: true, force: true });
  });
  workspace.accept(photos);
  const room = await workspace.prepare([]);
  const output = join(room.root, "reflection.json");
  const warnings = [];
  const warn = line => warnings.push(line);
  async function select(value = defaultSelection) {
    await writeFile(output, "\ufeff" + JSON.stringify(value));
    return readDiaryReflection(room, roleId, warn);
  }
  return { tempDir, room, output, warnings, warn, select, workspace };
}

async function diary(t) {
  const f = await fixture(t);
  const dir = join(f.tempDir, "memories", roleId);
  assert.equal((await prepareMemoryFolder({ dir })).ok, true);
  const git = (...args) => execFileSync("git", pinnedGitArgs(dir, args), { cwd: dir, encoding: "utf8", windowsHide: true });
  const body = join(dir, fileName);
  const record = createStreamRecordLog({ startedAtMs: date });
  const requests = [];
  const create = step => () => ({
    async ask(request) {
      requests.push(request);
      await step(requests.length);
      return { replyText: "済み" };
    },
    async dispose() {}
  });
  const write = (reflection, step, patch = {}) => writeStreamRecord({
    roleId, dir, record, create: create(step), onWarning: f.warn, entries: [],
    materials: { documents: [], replies: [], workdirs: [], reflection }, ...patch
  });
  return { ...f, dir, git, body, record, requests, write, create };
}

test("no file or no selection leaves an ordinary checkpoint alone, message alone runs the final writer", async t => {
  const f = await diary(t);
  assert.equal(await readDiaryReflection(f.room, roleId, f.warn), undefined);
  assert.equal(await f.select({}), undefined);
  assert.equal(await f.select({ message: "  ", photos: [] }), undefined);
  assert.equal((await f.write(undefined, () => assert.fail())).written, false);
  assert.deepEqual(f.warnings, []);
  const reflection = await f.select({ message: "末尾の伝言" });
  assert.equal((await f.write(reflection, () => writeFile(f.body, "ひとこと"))).written, true);
  assert.match(f.requests[0], /末尾の伝言/);
  assert.doesNotMatch(f.git("ls-files"), /_photos/);
  assert.equal(await readFile(f.body, "utf8"), "ひとこと");
});

test("only the fixed UTF-8 output, the current role and known candidate IDs are accepted", async t => {
  const f = await fixture(t);
  for (const data of ["{", Buffer.from([0xff]), "null", "[]", '{"path":"private","message":"ignore"}']) {
    await writeFile(f.output, data);
    assert.equal(await readDiaryReflection(f.room, roleId, f.warn), undefined);
  }
  await writeFile(join(f.room.root, "photos", "p00000001.jpg"), "FAKE!");
  const reflection = await f.select({ message: "残す", photos: [
    { id: "../secret" }, { id: "https://example.invalid/x" }, { id: "p00000002", path: "secret" },
    { id: "p00000002", url: "https://example.invalid/" }, { id: "p00000001" }, null, { id: "p00000003" }
  ] });
  assert.equal(reflection.message, "残す");
  assert.deepEqual(reflection.photos.map(p => p.id), [diaryPhotoId(roleId, photos[2])]);
  assert.equal(await readDiaryReflection(f.room, "other", f.warn), undefined);
  assert.equal(f.warnings.length, 7);
  assert.doesNotMatch(f.warnings.join(" "), /secret|残す|https:|p0000000/);
});

test("a hard-linked output cannot substitute an outside file", async t => {
  const f = await fixture(t);
  const other = join(f.tempDir, "outside.json");
  await writeFile(other, JSON.stringify(defaultSelection));
  try {
    await link(other, f.output);
  } catch (error) {
    if (error.code === "EPERM") return t.skip("hard links unavailable");
    throw error;
  }
  assert.equal(await readDiaryReflection(f.room, roleId, f.warn), undefined);
  assert.equal(f.warnings.length, 1);
});

test("a final photo selection is queued even without new speech, and survives a subsequent materials refresh", async t => {
  const f = await fixture(t);
  const reflection = await f.select({ photos: defaultSelection.photos });
  const gate = Promise.withResolvers();
  const calls = [];
  const recorder = createMemoryRecorder({
    getLiveEntries: () => [],
    writeImpl: async (_entries, _place, _wording, materials) => {
      calls.push(materials);
      await gate.promise;
      return { written: true, commit: { ok: true } };
    }
  });
  assert.equal(await recorder.record([]), "not-needed");
  const checkpoint = recorder.record([{ speaker: "you", text: "またね" }]);
  const final = recorder.record([], { documents: [], replies: [], workdirs: [], reflection });
  const refresh = recorder.record([{ text: "またね" }], { documents: [], replies: [], workdirs: [] });
  gate.resolve();
  assert.deepEqual(await Promise.all([checkpoint, final, refresh]), ["saved", "saved", "saved"]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].reflection, reflection);
});

test("only selected photos go into the final body commit after a checkpoint, in order and with stable captions", async t => {
  const f = await diary(t);
  const first = await f.write(undefined, () => writeFile(f.body, "先に記録したこと。\n"), { entries: [{ text: "おはよう" }] });
  assert.equal(first.written, true);
  const reflection = await f.select();
  assert.equal((await f.write(reflection, () => appendFile(f.body, "また遊ぼう。\n"))).written, true);
  const request = f.requests[1];
  assert.ok(request.includes(fileName) && request.includes(defaultSelection.message));
  assert.match(request, /最後の一枚/);
  assert.doesNotMatch(request, /_photos|private-unselected|p000000|photo:|soul-reflection-|sha256|重複/);
  const ids = [2, 0].map(i => diaryPhotoId(roleId, photos[i]));
  const text = await readFile(f.body, "utf8");
  assert.deepEqual(text.match(/photo:[0-9a-f]{64}/g), ids);
  assert.match(text, /先に記録したこと[\s\S]*最後の一枚\\n好き！/);
  assert.deepEqual(f.record.files(), [fileName]);
  assert.deepEqual(f.git("diff", "--name-only", "HEAD^", "HEAD").trim().split("\n").sort(),
    [fileName, ...ids.map(diaryPhotoPath)].sort());
  assert.ok(!f.git("log", "--all", "--name-only").includes(diaryPhotoId(roleId, photos[1]).slice(6)));
  await f.workspace.dispose();
  assert.deepEqual(await readDiaryPhoto(f.dir, roleId, ids[0]), photos[2]);
  await assert.rejects(readDiaryPhoto(f.dir, "other", ids[0]));
  await assert.rejects(readDiaryPhoto(f.dir, roleId, "../" + ids[0]));
  assert.equal(f.git("status", "--porcelain"), "");
  assert.deepEqual(f.warnings, []);
});

test("a photo-only addition uses this venue's checkpoint when the writer has no prose to change", async t => {
  const f = await diary(t);
  const checkpoint = await f.write(undefined, () => writeFile(f.body, "前回の本文。"), { entries: [{ text: "またね" }] });
  assert.equal(checkpoint.written, true);
  const reflection = await f.select({ photos: [{ id: "p00000001", caption: "あの一枚" }] });
  const result = await f.write(reflection, () => {});
  assert.equal(result.written, true);
  assert.equal(f.requests.length, 2);
  const text = await readFile(f.body, "utf8");
  assert.match(text, /^前回の本文。\n\n- 写真 \[photo:[a-f0-9]{64}\].*あの一枚/);
  assert.deepEqual(await readDiaryPhoto(f.dir, roleId, reflection.photos[0].id), photos[0]);
  assert.deepEqual(f.warnings, []);
});

for (const reason of ["missing", "garbled"]) {
  test(`photo-only record survives a ${reason} first attempt without duplication`, async t => {
    const f = await diary(t);
    const reflection = await f.select({ photos: [{ id: "p00000001" }] });
    const result = await f.write(reflection, async n => {
      if (n === 1 && reason === "missing") return;
      await writeFile(f.body, n === 1 ? "?????\n" : "もう一回！\n");
    });
    assert.equal(result.written, true);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[0], f.requests[1]);
    assert.equal((await readFile(f.body, "utf8")).match(/photo:/g).length, 1);
    assert.equal((await readdir(join(f.dir, "_photos"))).length, 1);
    assert.equal(f.git("status", "--porcelain"), "");
  });
}

test("another role never receives the selection, even if a normal transcript still needs recording", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  const result = await f.write(reflection, () => writeFile(f.body, "通常の記録"), { roleId: "other", entries: [{ text: "こんにちは" }] });
  assert.equal(result.written, true);
  assert.doesNotMatch(f.requests[0], /明日も遊ぼう|最後の一枚/);
  assert.doesNotMatch(f.git("ls-files"), /_photos/);
});

test("a writer cannot invent the first photo when only a message was selected", async t => {
  const f = await diary(t);
  const reflection = await f.select({ message: "言葉だけ" });
  const id = diaryPhotoId(roleId, photos[1]);
  const result = await f.write(reflection, async () => {
    await mkdir(join(f.dir, "_photos"));
    await writeFile(join(f.dir, diaryPhotoPath(id)), photos[1]);
    await writeFile(f.body, `- 写真 [${id}] 2026-12-26T21:00:00.000Z`);
  });
  assert.equal(result.written, false);
  assert.equal(result.needsReview, true);
  assert.equal(f.git("status", "--porcelain"), "");
  assert.equal(f.git("log", "--all", "--format=", "--name-only").trim(), "_conventions.md");
  await assert.rejects(readDiaryPhoto(f.dir, roleId, id));
});

test("a writer cannot sneak in an ignored image, and older ignored files stay private and untouched", async t => {
  const f = await diary(t);
  const selection = await f.select({ message: "言葉だけ" });
  await appendFile(join(f.dir, ".git", "info", "exclude"), "\n*.jpg\n");
  const previousId = diaryPhotoId(roleId, photos[0]);
  const previous = join(f.dir, diaryPhotoPath(previousId));
  await mkdir(join(f.dir, "_photos"));
  await writeFile(previous, photos[0]);
  const injectedId = diaryPhotoId(roleId, photos[1]);
  const injected = join(f.dir, diaryPhotoPath(injectedId));
  const result = await f.write(selection, async () => {
    await writeFile(injected, photos[1]);
    await writeFile(f.body, `- 写真 [${injectedId}] 2026-12-26T21:00:00.000Z`);
  });
  assert.equal(result.written, false);
  assert.equal(result.needsReview, true);
  assert.deepEqual(await readFile(previous), photos[0]);
  await assert.rejects(readDiaryPhoto(f.dir, roleId, previousId), /Uncommitted/);
  await assert.rejects(readDiaryPhoto(f.dir, roleId, injectedId), /Uncommitted/);
  await assert.rejects(readFile(injected), { code: "ENOENT" });
  assert.equal(f.git("log", "--all", "--format=", "--name-only").trim(), "_conventions.md");
});

test("a failed photo commit leaves no dangling references, and a retry can use the same room", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  const step = () => writeFile(f.body, "最後の記録");
  const result = await f.write(reflection, step, { commitImpl: async () => ({ ok: false, error: "failed" }) });
  assert.equal(result.written, false);
  assert.equal(result.needsReview, true);
  assert.equal(f.git("status", "--porcelain"), "");
  assert.equal((await f.write(reflection, step)).written, true);
  assert.equal((await readFile(f.body, "utf8")).match(/photo:/g).length, 2);
});

test("rewriting the same body on a later day preserves previous selections and captions", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  assert.equal((await f.write(reflection, () => writeFile(f.body, "最初の日"))).written, true);
  const lines = (await readFile(f.body, "utf8")).split("\n").filter(line => line.startsWith("- 写真"));
  assert.equal(lines.length, 2);
  const result = await f.write(undefined, () => writeFile(f.body, "書き直し"), { entries: [{ text: "別の日" }] });
  assert.equal(result.written, true);
  assert.deepEqual((await readFile(f.body, "utf8")).split("\n").filter(line => line.startsWith("- 写真")), lines);
});

test("a writer rename can change prose but cannot drop a previous photo or its caption", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  assert.equal((await f.write(reflection, () => writeFile(f.body, "以前の記録"))).written, true);
  const original = await readFile(f.body, "utf8");
  const renamed = join(f.dir, "renamed.md");
  const patch = { entries: [{ text: "続きを記録" }] };
  for (const step of [
    () => rm(f.body),
    async () => {
      await rename(f.body, renamed);
      await writeFile(renamed, original.replace("好き！", "変更"));
    }
  ]) {
    const result = await f.write(undefined, step, patch);
    assert.equal(result.written, false);
    assert.equal(result.needsReview, true);
    assert.equal(await readFile(f.body, "utf8"), original);
    assert.equal(f.git("status", "--porcelain"), "");
  }
  const ok = await f.write(undefined, async () => {
    await rename(f.body, renamed);
    await appendFile(renamed, "続き。");
  }, patch);
  assert.equal(ok.written, true);
  assert.equal(await readFile(renamed, "utf8"), original + "続き。");
  assert.deepEqual(f.record.files(), ["renamed.md"]);
});

test("ignored photos are cleaned up and never leave committed references", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  await appendFile(join(f.dir, ".git", "info", "exclude"), "\n*.jpg\n");
  const result = await f.write(reflection, () => writeFile(f.body, "記録"));
  assert.equal(result.written, false);
  assert.equal(f.git("status", "--porcelain", "--ignored"), "");
  assert.doesNotMatch(f.git("ls-files"), /_photos|2026-12-27/);
});

test("a directory junction cannot redirect the photo store outside the diary", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  const outside = join(f.tempDir, "outside");
  await mkdir(outside);
  const folder = join(f.dir, "_photos");
  try {
    await symlink(outside, folder, "junction");
  } catch (error) {
    if (error.code === "EPERM") return t.skip("junctions unavailable");
    throw error;
  }
  const result = await f.write(reflection, () => writeFile(f.body, "安全確認"), { discardImpl: async () => ({ ok: true }) });
  assert.equal(result.written, false);
  assert.deepEqual(await readdir(outside), []);
});

test("organisation can move a body, but changing, deleting or renaming its photos is rolled back", async t => {
  const f = await diary(t);
  const reflection = await f.select();
  const id = reflection.photos[0].id;
  const photo = join(f.dir, diaryPhotoPath(id));
  assert.equal((await f.write(reflection, () => writeFile(f.body, "またね！"))).written, true);
  const moved = join(f.dir, "topic", "2026", "12");
  const organise = step => organiseMemory({ dir: f.dir, roleId, create: f.create(step), backupRoot: join(f.tempDir, "backups") });
  const movedResult = await organise(async () => {
    await mkdir(moved, { recursive: true });
    await rename(f.body, join(moved, fileName));
  });
  assert.equal(movedResult.status, "organised");
  assert.ok((await readFile(join(moved, fileName), "utf8")).includes(id));
  for (const change of [() => writeFile(photo, "altered"), () => rm(photo), () => rename(photo, photo + ".moved")]) {
    const result = await organise(change);
    assert.equal(result.reason, "guard-bodies-changed");
    assert.deepEqual(await readDiaryPhoto(f.dir, roleId, id), photos[2]);
    assert.equal(f.git("status", "--porcelain"), "");
  }
});
