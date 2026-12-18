import assert from "node:assert/strict";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { capture, verify } from "./backup.mjs";

const idle = () => "idle";
function fixture(t) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "phase4-backup-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const roots = {};
  for (const group of ["win-unpacked", "data", "scenes", "pin"]) {
    roots[group] = join(dir, group);
    mkdirSync(roots[group]);
  }
  mkdirSync(join(roots["win-unpacked"], "resources"));
  mkdirSync(join(roots.data, "empty"));
  for (const file of ["win-unpacked/Runtime Player.exe", "win-unpacked/resources/app.asar",
    "data/.hidden", "scenes/saved", "pin/Runtime Player.lnk", "pin/unrelated.lnk"]) {
    writeFileSync(join(dir, file), file);
  }
  return { run: join(dir, "snapshot"), roots, lock: join(roots.data, "slot.lock") };
}

test("copies the complete set including empty folders and a stale lock, with only the intended pin", async t => {
  const { run, roots, lock } = fixture(t);
  writeFileSync(lock, JSON.stringify({ pid: 2147483646 }));
  const result = await capture(run, roots, idle);
  assert.equal(result.summary.data.locks, 1);
  assert.equal(result.summary.data.files, 2);
  assert.equal(result.summary.data.dirs, 1);
  assert.equal(result.summary.pin.files, 1);
  for (const name of ["backup", "restore"]) {
    assert.deepEqual(readFileSync(join(run, name, "data/slot.lock")), readFileSync(lock));
    assert(!existsSync(join(run, name, "pin/unrelated.lnk")));
  }
  assert.deepEqual(await verify(run, result.digest, roots, idle), result);
  await assert.rejects(capture(run, roots, idle), { code: "EEXIST" });
  await assert.rejects(verify(run, "0".repeat(64)), /digest/);
});

test("rejects activity, unknown status and unexpected launch settings before copying", async t => {
  const { run, roots } = fixture(t);
  for (const status of ["busy", "unknown", "pin-mismatch"]) {
    await assert.rejects(capture(run, roots, () => status), /running|unknown|settings/);
  }
  assert(!existsSync(run));
});

test("preserves a busy or unrecognized lock and refuses to certify a partial copy", async t => {
  for (const pid of [process.pid, null]) {
    const { run, roots, lock } = fixture(t);
    writeFileSync(lock, JSON.stringify({ pid }));
    await assert.rejects(capture(run, roots, idle), /Lock PID|lock owner/);
    assert.equal(JSON.parse(readFileSync(lock)).pid, pid);
    assert(!existsSync(join(run, "summary.json")));
  }
});

test("rejects redirected sources and destination parents", async t => {
  const { run, roots } = fixture(t);
  symlinkSync(roots.data, run, "junction");
  await assert.rejects(capture(join(run, "new"), roots, idle), /redirected/);
  assert(!existsSync(join(roots.data, "new")));
  symlinkSync(roots.scenes, join(roots.data, "redirect"), "junction");
  await assert.rejects(capture(run + "-new", roots, idle), /redirected/);
});

test("drift and late activity invalidate the rehearsal before completion", async t => {
  for (const drift of [true, false]) {
    const { run, roots } = fixture(t);
    let calls = 0;
    await assert.rejects(capture(run, roots, () => {
      if (++calls === 2) {
        if (!drift) return "busy";
        writeFileSync(join(roots.scenes, "saved"), "changed");
      }
      return "idle";
    }), /drift|running/);
    assert(!existsSync(join(run, "summary.json")));
  }
});

test("detects live drift separately from backup or restore damage", async t => {
  for (const copy of ["backup", "restore"]) {
    const { run, roots } = fixture(t);
    const { digest } = await capture(run, roots, idle);
    mkdirSync(join(roots.data, "added"));
    await assert.rejects(verify(run, digest, roots, idle), /drift/);
    await verify(run, digest);
    writeFileSync(join(run, copy, "scenes/saved"), "scenes/SAVED");
    await assert.rejects(verify(run, digest), /drift/);
  }
});
