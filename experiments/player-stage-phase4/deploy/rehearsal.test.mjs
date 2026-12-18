import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cycle } from "./rehearsal.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function summary(files) {
  const rows = Object.entries(files).map(([name, bytes]) => [name, bytes.length, sha(bytes)]);
  return { files: rows.length, dirs: 0, sha256: sha(JSON.stringify(rows)) };
}

function fixture(t) {
  const run = realpathSync.native(mkdtempSync(join(tmpdir(), "phase4-cycle-")));
  t.after(() => rmSync(run, { recursive: true, force: true }));
  const old = { data: { config: "old", private: "preserve" }, "win-unpacked": { exe: "old" },
    scenes: { "collection.json": "trial", sibling: "preserve" }, pin: { link: "unchanged" } };
  const staged = { data: { config: "new", extra: "new", private: "preserve" },
    "win-unpacked": { exe: "new", helper: "new" }, scenes: { "collection.json": "normal" } };
  const before = {}, after = {};
  for (const [base, groups] of [["work", old], ["next", staged]]) {
    for (const [key, files] of Object.entries(groups)) {
      mkdirSync(join(run, base, key), { recursive: true });
      for (const [file, text] of Object.entries(files)) writeFileSync(join(run, base, key, file), text);
    }
  }
  for (const [key, files] of Object.entries(old)) {
    before[key] = summary(files);
    after[key] = summary(key === "scenes" ? { ...files, ...staged.scenes } : staged[key] ?? files);
  }
  function restored() {
    assert.deepEqual(JSON.parse(readFileSync(join(run, "recovered.json"))), before);
    for (const [key, files] of Object.entries(old)) {
      const root = join(run, "work", key);
      assert.deepEqual(readdirSync(root).sort(), Object.keys(files));
      for (const [name, value] of Object.entries(files)) assert.equal(readFileSync(join(root, name), "utf8"), value);
    }
  }
  return { run, after, restored, go: hook => cycle(run, "collection.json", before, after, hook) };
}

test("installs and retains the new trees and selected scene, then restores the entire old set", t => {
  const { run, after, go, restored } = fixture(t);
  const steps = [];
  go((phase, key) => steps.push([phase, key]));
  restored();
  assert.deepEqual(JSON.parse(readFileSync(join(run, "installed.json"))), after);
  assert.deepEqual(readdirSync(join(run, "applied/scenes")), ["collection.json"]);
  assert.equal(readFileSync(join(run, "applied/data/extra"), "utf8"), "new");
  assert.equal(readFileSync(join(run, "applied/win-unpacked/helper"), "utf8"), "new");
  assert.deepEqual(steps, [["save", "install"], ["keep", "recover"]].flatMap(phases =>
    ["data", "scenes", "win-unpacked"].flatMap(key => phases.map(phase => [phase, key]))));
  assert.equal(readdirSync(join(run, "journal")).length, 12);
  assert.throws(() => go(), { code: "EEXIST" });
});

for (const phase of ["save", "install"]) {
  for (const target of ["data", "scenes", "win-unpacked"]) {
    test("recovers when interrupted after " + phase + " of " + target, t => {
      const { run, go, restored } = fixture(t);
      assert.throws(() => go((step, key) => {
        if (phase === step && key === target) throw new Error("interrupt");
      }), /interrupt/);
      restored();
      assert(!existsSync(join(run, "installed.json")));
    });
  }
}

test("rejects pre-existing drift or staged corruption before moving the old set", t => {
  for (const file of ["work/pin/link", "next/data/private", "next/scenes/collection.json", "next/win-unpacked/exe"]) {
    const { run, go } = fixture(t);
    writeFileSync(join(run, file), "changed");
    assert.throws(() => go(), /mismatch/);
    assert.equal(readdirSync(join(run, "journal")).length, 0);
  }
});

test("preserves conflicting edits to a newly installed tree and the held old tree", t => {
  const { run, go } = fixture(t);
  assert.throws(() => go((phase, key) => {
    if (phase === "install" && key === "data") {
      writeFileSync(join(run, "work/data/config"), "concurrent");
      throw new Error("interrupt");
    }
  }), /mismatch/);
  assert.equal(readFileSync(join(run, "work/data/config"), "utf8"), "concurrent");
  assert.equal(readFileSync(join(run, "held/data/config"), "utf8"), "old");
  assert(!existsSync(join(run, "recovered.json")));
});
