import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { link, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { createReflectionWorkspace } from "./reflection-workspace.mjs";

async function fixture(t, options = {}) {
  const tempDir = await mkdtemp(join(tmpdir(), "soul-room-test-"));
  const workspace = createReflectionWorkspace({ roleId: "fable", tempDir, ...options });
  t.after(async () => {
    await workspace.dispose();
    await rm(tempDir, { force: true, recursive: true });
  });
  return { tempDir, workspace };
}

async function lines(root, name) {
  return (await readFile(join(root, name), "utf8")).trimEnd().split("\n").map(row => JSON.parse(row));
}

test("accepted snapshots drain asynchronously in order, with a searchable UTF-8 transcript and no private IDs", async t => {
  const started = Promise.withResolvers();
  const unblock = Promise.withResolvers();
  let clock = 1000;
  const { workspace, tempDir } = await fixture(t, {
    nowImpl: () => clock,
    async writeFileImpl(...args) {
      started.resolve();
      await unblock.promise;
      return writeFile(...args);
    }
  });
  const originals = ["勝利", "次の一手", "おしまい"].map(text => Buffer.from(text));
  assert.equal(workspace.accept(originals.slice(0, 2), [800, 900]), undefined);
  await started.promise;
  clock += 500;
  workspace.accept(originals.slice(2));
  const transcript = [
    { seq: 1, appendedAtMs: 950, startMs: 50, speaker: "you", displayName: "太郎", speakerId: "private-id", text: "十七枚！\nやったね。" },
    { seq: 2, appendedAtMs: 1500, speaker: "soul", text: "びっくりした。" }
  ];
  const ready = workspace.prepare(transcript);
  assert.equal(workspace.prepare([]), ready);
  workspace.accept([Buffer.from("too late")]);
  unblock.resolve();
  const room = await ready;
  assert.equal(room.roleId, "fable");
  const conversation = await lines(room.root, "conversation.jsonl");
  assert.deepEqual(conversation[0], {
    seq: 1, appendedAtMs: 950, time: "1970-01-01T00:00:00.950Z", speaker: "you", displayName: "太郎", text: "十七枚！\nやったね。"
  });
  assert.equal(conversation[1].text, transcript[1].text);
  assert.deepEqual(room.photos.map(p => [p.order, p.acceptedAtMs, p.capturedAtMs]), [[1, 1000, 800], [2, 1000, 900], [3, 1500, null]]);
  const photos = await lines(room.root, "photos.jsonl");
  assert.equal(photos[2].time, conversation[1].time);
  for (const [index, photo] of room.photos.entries()) {
    assert.equal(photos[index].id, photo.id);
    assert.equal(photo.mediaType, "image/jpeg");
    assert.equal(photo.sha256, createHash("sha256").update(originals[index]).digest("hex"));
    assert.equal(photo.size, originals[index].length);
    assert.deepEqual(await readFile(join(room.root, photos[index].path)), originals[index]);
    assert.deepEqual(await room.readPhoto(photo.id), originals[index]);
  }
  await workspace.dispose();
  await assert.rejects(room.readPhoto(room.photos[0].id));
  assert.deepEqual(await readdir(tempDir), []);
});

test("file substitution, edited index, hard links and directory junctions cannot supply photos", async t => {
  const { workspace, tempDir } = await fixture(t);
  const original = Buffer.from("fixture");
  workspace.accept([original]);
  const room = await workspace.prepare([]);
  const { id } = room.photos[0];
  const dir = join(room.root, "photos");
  const path = join(dir, id + ".jpg");
  await writeFile(join(room.root, "photos.jsonl"), '{"id":"other","path":"../other"}');
  await assert.rejects(room.readPhoto("other"));
  await assert.rejects(room.readPhoto("../" + id));
  assert.throws(() => { room.photos[0].id = "other"; });
  await writeFile(path, "changed");
  await assert.rejects(room.readPhoto(id), /Changed reflection photo/);
  await writeFile(path, original);
  const outside = join(tempDir, "other");
  await t.test("hard link", async t => {
    try {
      await link(path, outside);
    } catch (error) {
      if (error.code === "EPERM") return t.skip("hard links unavailable in this sandbox");
      throw error;
    }
    await assert.rejects(room.readPhoto(id));
    await rm(outside);
  });
  await t.test("directory junction", async t => {
    await rename(dir, outside);
    try {
      await symlink(outside, dir, "junction");
    } catch (error) {
      if (error.code === "EPERM") return t.skip("junctions unavailable in this sandbox");
      throw error;
    }
    await assert.rejects(room.readPhoto(id));
    await workspace.dispose();
    assert.deepEqual(await readFile(join(outside, id + ".jpg")), original);
  });
});

test("a partial photo write is removed, later photos survive, index failures and direct disposal still clean up", async t => {
  let failures = 0;
  const { workspace, tempDir } = await fixture(t, {
    onPhotoFailure() { failures++; },
    async writeFileImpl(path, bytes, opts) {
      await writeFile(path, bytes, opts);
      if (path.endsWith("1.jpg")) throw new Error("disk full");
    }
  });
  workspace.accept([Buffer.from("first"), Buffer.from("second")]);
  const room = await workspace.prepare([]);
  assert.equal(failures, 1);
  assert.deepEqual(room.photos.map(p => p.order), [2]);
  assert.deepEqual(await readdir(join(room.root, "photos")), ["p00000002.jpg"]);
  await workspace.dispose();
  const broken = createReflectionWorkspace({ roleId: "another", tempDir, writeFileImpl: async () => { throw new Error("disk full"); } });
  await assert.rejects(broken.prepare([]), /disk full/);
  await broken.dispose();
  const unprepared = createReflectionWorkspace({ roleId: "another", tempDir });
  unprepared.accept([Buffer.from("pending")]);
  await unprepared.dispose();
  assert.deepEqual(await readdir(tempDir), []);
});

test("four hours of synthetic turns, 1,440 x 64 KiB photos and unabridged conversation", async t => {
  let clock = Date.UTC(2026, 11, 27, 6);
  const { workspace, tempDir } = await fixture(t, { nowImpl: () => clock });
  const transcript = [];
  const start = performance.now();
  const times = [];
  for (let index = 0; index < 1440; index++) {
    const frame = Buffer.alloc(65536, index % 256);
    frame.writeUInt32LE(index);
    const before = performance.now();
    workspace.accept([frame]);
    times.push(performance.now() - before);
    transcript.push({ seq: index + 1, appendedAtMs: clock, speaker: "you", text: "何が起きた？" + index });
    clock += 10_000;
  }
  const enqueued = performance.now();
  const room = await workspace.prepare(transcript);
  const drained = performance.now();
  const photos = await lines(room.root, "photos.jsonl");
  assert.equal(photos.length, 1440);
  assert.equal(photos.at(-1).acceptedAtMs - photos[0].acceptedAtMs, 14_390_000);
  assert.equal((await lines(room.root, "conversation.jsonl")).length, 1440);
  for (const index of [0, 719, 1439]) assert.equal((await room.readPhoto(photos[index].id)).readUInt32LE(), index);
  await workspace.dispose();
  assert.deepEqual(await readdir(tempDir), []);
  times.sort((a, b) => a - b);
  t.diagnostic(`accept p99 ${times[Math.floor(times.length * 0.99)].toFixed(4)}ms, max ${times.at(-1).toFixed(4)}ms`);
  t.diagnostic(`allocate + enqueue ${(enqueued - start).toFixed(1)}ms, drain + indexes ${(drained - enqueued).toFixed(1)}ms, checks + cleanup ${(performance.now() - drained).toFixed(1)}ms`);
});

test("forced process exit leaves only synthetic data in the isolated test root until explicitly removed", async t => {
  const tempDir = await mkdtemp(join(tmpdir(), "soul-interrupted-test-"));
  const child = fork(new URL("../test-support/interrupted-reflection.mjs", import.meta.url), [tempDir], {
    execArgv: [], windowsHide: true
  });
  const exited = once(child, "exit");
  try {
    const [room] = await Promise.race([
      once(child, "message"),
      exited.then(() => { throw new Error("The fixture exited before preparing its room"); })
    ]);
    assert.equal(dirname(room), tempDir);
    assert.match(basename(room), /^soul-reflection-/);
    assert.equal(child.kill("SIGKILL"), true);
    const [code, signal] = await exited;
    assert.ok(signal === "SIGKILL" || code !== 0);
    assert.deepEqual(await readdir(tempDir), [basename(room)]);
    assert.equal((await lines(room, "conversation.jsonl"))[0].text, "合成の会話");
    assert.equal((await lines(room, "photos.jsonl"))[0].id, "p00000001");
    assert.equal(await readFile(join(room, "photos", "p00000001.jpg"), "utf8"), "synthetic screen");
    assert.equal(JSON.parse(await readFile(join(room, "reflection.json"), "utf8")).message, "合成の伝言");
    t.diagnostic("After SIGKILL the private fixture retained a conversation, a photo, an index and a selection.");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
    await rm(tempDir, { recursive: true, force: true, maxRetries: 3 });
  }
  await assert.rejects(readdir(tempDir), { code: "ENOENT" });
});
