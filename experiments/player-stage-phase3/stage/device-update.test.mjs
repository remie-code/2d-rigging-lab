import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkFresh, checkIdle, copyRelease, inspectTree } from "./device-update.mjs";

const version = "versions/device-switch-fix";
const expected = { "resources/app.asar": createHash("sha256").update("new").digest("hex") };

function fixture(t) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "device-update-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const from = join(base, "source");
  const root = join(base, "Phase3");
  const slot = join(root, "data/slots/remie-phase3");
  const app = join(from, "win-unpacked");
  mkdirSync(slot, { recursive: true });
  mkdirSync(join(app, "resources"), { recursive: true });
  writeFileSync(join(from, "manifest.json"), "fixture");
  writeFileSync(join(app, "resources/app.asar"), "new");
  return { from, root, slot, app };
}

test("requires both a confirmed idle process check and an unlocked existing slot", t => {
  const { root, slot } = fixture(t);
  checkIdle(root, () => "idle");
  assert.throws(() => checkIdle(root, () => "unknown"));
  assert.throws(() => checkIdle(root, () => { throw new Error("running"); }), /running/);
  writeFileSync(join(slot, "slot.lock"), "");
  assert.throws(() => checkIdle(root, () => "idle"), /slot.lock/);
  assert.throws(() => checkIdle(join(root, "data"), () => "idle"), /ENOENT/);
});

for (const name of [version, "Remie Stage Fix.lnk", "Start-Remie-Fix.cmd"]) {
  test("never replaces an existing " + name, t => {
    const { root, from, app } = fixture(t);
    mkdirSync(join(root, "versions"));
    writeFileSync(join(root, name), "existing");
    assert.throws(() => copyRelease(from, root, inspectTree(app, expected)), /Already present/);
    assert.equal(readFileSync(join(root, name), "utf8"), "existing");
    assert(!existsSync(join(root, version, "manifest.json")));
  });
}

test("rejects links redirecting either the destination or the source", t => {
  const { root, app, slot } = fixture(t);
  symlinkSync(slot, join(root, "versions"), "junction");
  assert.throws(() => checkFresh(root), /real directory/);
  symlinkSync(slot, join(app, "redirect"), "junction");
  assert.throws(() => inspectTree(app, expected), /regular file|real directory/);
});

test("detects an added file and a changed SHA", t => {
  const { app } = fixture(t);
  assert.throws(() => inspectTree(app, {}), /mismatch/);
  writeFileSync(join(app, "resources/app.asar"), "changed");
  assert.throws(() => inspectTree(app, expected), /mismatch/);
});

test("adds only the versioned release and preserves the originals", t => {
  const { root, from, app } = fixture(t);
  mkdirSync(join(root, "win-unpacked"));
  mkdirSync(join(root, "models"));
  const preserved = ["Remie Stage.lnk", "Start-Remie.cmd", "manifest.json",
    "win-unpacked/Runtime Player.exe", "models/avatar.bundle", "data/slots/remie-phase3/settings"];
  for (const name of preserved) writeFileSync(join(root, name), "old");
  copyRelease(from, root, inspectTree(app, expected));
  inspectTree(join(root, version, "win-unpacked"), expected);
  assert.equal(readFileSync(join(root, version, "manifest.json"), "utf8"), "fixture");
  for (const name of preserved) assert.equal(readFileSync(join(root, name), "utf8"), "old");
  assert.throws(() => copyRelease(from, root, inspectTree(app, expected)), /Already present/);
});
