import assert from "node:assert/strict";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fingerprint, install, restore, slotLocks, stage } from "./cutover.mjs";

const idle = () => {};
test("checks stale lock identity and stops on active or unknown owners", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "cutover-lock-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "slots/test"), { recursive: true });
  const file = join(root, "slots/test/slot.lock");
  const initial = slotLocks(root);
  writeFileSync(file, JSON.stringify({ pid: 2147483646 }));
  assert.notEqual(slotLocks(root), initial);
  for (const pid of [null, process.pid]) {
    writeFileSync(file, JSON.stringify({ pid }));
    assert.throws(() => slotLocks(root));
  }
});

function fixture(t, keys) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "cutover-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = join(root, "new");
  const untouched = join(root, "private");
  writeFileSync(untouched, "keep");
  const fileId = lstatSync(untouched, { bigint: true }).ino;
  const units = keys.map(key => {
    const live = join(root, "対象-" + key);
    const source = join(root, "source-" + key);
    if (key === "app" || key === "folder") {
      mkdirSync(source);
      writeFileSync(join(source, "nested"), "new");
      if (key === "app") {
        mkdirSync(live);
        writeFileSync(join(live, "old"), "old");
      }
    } else {
      writeFileSync(source, "new");
      if (key === "replace") writeFileSync(live, "old");
    }
    return { key, live, source, old: fingerprint(live), fresh: fingerprint(source), app: key === "app" };
  });
  function check(version) {
    for (const unit of units) assert.equal(fingerprint(unit.live), unit[version]);
    assert.equal(lstatSync(untouched, { bigint: true }).ino, fileId);
    assert.equal(readFileSync(untouched, "utf8"), "keep");
  }
  const old = () => check("old");
  const fresh = () => check("fresh");
  return { units, run, old, fresh, execute: (hook, guard = idle) => install(run, units, guard, fresh, old, hook) };
}

test("Windows replace, exclusive additions and release-directory move retain both versions", async t => {
  const { run, units, old, fresh, execute } = fixture(t, ["replace", "create", "folder", "app"]);
  stage(run, units);
  old();
  assert.throws(() => stage(run, units), { code: "EEXIST" });
  await execute();
  fresh();
  for (const unit of units) assert.equal(fingerprint(join(run, "held", unit.key)), unit.old);
  restore(run, units, idle);
  old();
  for (const unit of units) assert.equal(fingerprint(join(run, "retired", unit.key)), unit.fresh);
});

for (const stop of ["hold", "install"]) {
  test("recovers the previous release and edited settings on exception after app " + stop, async t => {
    const { run, units, old, execute } = fixture(t, ["replace", "app"]);
    stage(run, units);
    await assert.rejects(execute((action, unit) => {
      if (action === stop && unit.app) throw new Error("interrupted");
    }), /interrupted/);
    old();
    assert(existsSync(join(run, "restored.json")));
    assert(!existsSync(join(run, "installed.json")));
  });
}

test("rejects an occupied destination or bad staging input before changing any live file", async t => {
  const { run, units, execute } = fixture(t, ["create"]);
  stage(run, units);
  writeFileSync(units[0].live, "another writer");
  await assert.rejects(execute(), /Conflict/);
  assert.equal(readFileSync(units[0].live, "utf8"), "another writer");
  const other = fixture(t, ["replace"]);
  writeFileSync(other.units[0].source, "drift");
  assert.throws(() => stage(other.run, other.units));
  other.old();
});

test("new activity blocks recovery until idle, then resumes from the retained file", async t => {
  const { run, units, execute, old } = fixture(t, ["replace", "create"]);
  stage(run, units);
  let busy = false;
  await assert.rejects(execute(() => { busy = true; }, () => {
    if (busy) throw new Error("busy");
  }), /busy/);
  assert.equal(fingerprint(units[0].live), units[0].fresh);
  assert.equal(fingerprint(units[1].live), null);
  restore(run, units, idle);
  old();
});

test("recovery checks all destinations before replacing even one if user edits conflict", async t => {
  const { run, units, execute } = fixture(t, ["replace", "create"]);
  stage(run, units);
  await execute();
  writeFileSync(units[1].live, "user edit");
  assert.throws(() => restore(run, units, idle), /Conflict/);
  assert.equal(fingerprint(units[0].live), units[0].fresh);
  assert.equal(readFileSync(units[1].live, "utf8"), "user edit");
  assert.equal(fingerprint(join(run, "held/replace")), units[0].old);
});
