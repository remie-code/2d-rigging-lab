import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertFresh, copyQuickstart, inspectionRoot, setupData, shortcut } from "./w5-candidate.mjs";

function temporary(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "Remie W5 ")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("restricts inspection copies and refuses pre-existing files or directories", t => {
  const testRoot = join(import.meta.dirname, "local/w5-aBc123");
  assert.equal(inspectionRoot(testRoot), testRoot);
  for (const root of [tmpdir(), join(testRoot, "data"), join(import.meta.dirname, "local/w5-")]) {
    assert.throws(() => inspectionRoot(root));
  }
  for (const name of ["data", "models", "Remie Stage.lnk", "Start-Remie.cmd"]) {
    const root = temporary(t);
    assertFresh(root);
    writeFileSync(join(root, name), "keep");
    assert.throws(() => assertFresh(root), /Already exists/);
    assert.equal(readFileSync(join(root, name), "utf8"), "keep");
  }
});

test("copies the quickstart byte for byte and preserves an existing README", t => {
  const root = temporary(t);
  const readme = join(root, "README.txt");
  const source = new URL("../../../discussion/runtime-player/implementation/reviews/player-stage-phase3/w5-quickstart.md", import.meta.url);
  copyQuickstart(root);
  assert.deepEqual(readFileSync(readme), readFileSync(source));
  writeFileSync(readme, "user notes");
  assert.throws(() => copyQuickstart(root), { code: "EEXIST" });
  assert.equal(readFileSync(readme, "utf8"), "user notes");
});

test("the Player reads two synthetic registrations, one saved 3D view and disabled outputs", async t => {
  const root = temporary(t);
  const flat = join(root, "models/remie-2d");
  const three = join(root, "models/remie-3d");
  mkdirSync(flat, { recursive: true });
  mkdirSync(three);
  writeFileSync(join(flat, "runtime-export.json"), JSON.stringify({
    sourcePackage: { packageId: "test-2d", packageRevision: 2242 }
  }));
  copyFileSync(join(import.meta.dirname, "../../../packages/stage3d-format/Tests~/valid.stage3d.json"),
    join(three, "model.stage3d.json"));
  writeFileSync(join(three, "avatar.bundle"), "");
  const setup = await setupData(root, false);
  assert.deepEqual(setup.frame, { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 });
  assert.deepEqual(await setupData(root, true), setup);
  const slot = join(root, "data/slots/remie-phase3");
  const frame = join(slot, "outputs/frame.json");
  writeFileSync(frame, "user edit");
  await assert.rejects(setupData(root, false), { code: "EEXIST" });
  assert.equal(readFileSync(frame, "utf8"), "user edit");
});

test("the shortcut preserves spaces and cannot overwrite a prior shortcut", {
  skip: process.platform !== "win32"
}, t => {
  const root = temporary(t);
  mkdirSync(join(root, "win-unpacked"));
  writeFileSync(join(root, "win-unpacked/Runtime Player.exe"), "unused marker");
  shortcut(root, false);
  shortcut(root, true);
  assert.throws(() => shortcut(root, false));
  shortcut(root, true);
});

test("only an inspection copy can use a test sender", { skip: process.platform !== "win32" }, t => {
  const profile = "test-" + randomUUID();
  assert.throws(() => shortcut(temporary(t), false, profile));
  const local = join(import.meta.dirname, "local");
  mkdirSync(local, { recursive: true });
  const root = mkdtempSync(join(local, "w5-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "win-unpacked"));
  writeFileSync(join(root, "win-unpacked/Runtime Player.exe"), "unused marker");
  shortcut(root, false, profile);
  shortcut(root, true, profile);
});
