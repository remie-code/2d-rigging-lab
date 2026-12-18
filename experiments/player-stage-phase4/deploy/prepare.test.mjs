import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { selection } from "../verify/saved.mjs";
import { inspectChanges, patchScene, validatePlan } from "./prepare.mjs";

const digest = text => createHash("sha256").update(text).digest("hex");
const encode = value => Buffer.from(JSON.stringify(value));

function fixture() {
  const paths = ["character-registry.json", "slots/tracking-default/stage-selection/runtime-player.json",
    "slots/tracking-default/outputs/frame.json", "slots/autonomous-default/outputs/browser.json",
    "slots/autonomous-default/outputs/spout2.json", "slots/autonomous-default/stage-selection/runtime-player.json",
    "character-registry.json.v1.bak"];
  const before = { files: new Map(), dirs: new Set(["empty"]) };
  const after = structuredClone(before);
  const files = paths.map((path, i) => {
    if (i < 2) before.files.set(path, digest("old"));
    after.files.set(path, digest(i === 6 ? "old" : "new"));
    return { path, before: before.files.get(path) ?? null, after: after.files.get(path) };
  });
  for (const tree of [before, after]) tree.files.set("preserved", digest("private"));
  const plan = { version: 1, files };
  return { plan, before, after, verify: () => validatePlan(encode(plan), before, after) };
}

test("accepts a full copy with exactly two replacements, five additions and unsorted raw hashes", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "phase4-plan-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { plan, before, after } = fixture();
  const original = join(root, "original"), apply = join(root, "apply");
  for (const [dir, tree] of [[original, before], [join(apply, "data"), after]]) {
    for (const [path, hash] of tree.files) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), ["private", "old", "new"].find(value => digest(value) === hash));
    }
  }
  writeFileSync(join(apply, "changes.json"), encode(plan));
  assert.deepEqual(inspectChanges(original, apply), { changed: 7, created: 5, digest: digest(encode(plan)) });
  writeFileSync(join(apply, "data/preserved"), "unexpected");
  assert.throws(() => inspectChanges(original, apply));
});

test("rejects unintended paths, duplicates, omissions, stale hashes and inconsistent create flags", () => {
  for (const mutate of [
    files => files.pop(), files => { files[0].path = "../registry"; },
    files => { files[2].path = files[3].path; }, files => { files[0].before = null; },
    files => { files[3].before = digest("old"); }, files => { files[0].after = files[0].after.toUpperCase(); }
  ]) {
    const { plan, verify } = fixture();
    mutate(plan.files);
    assert.throws(verify);
  }
});

test("rejects changed v1 copy, missing original, new files and folder drift even with consistent listed hashes", () => {
  for (const mutate of [
    ({ plan, after }) => {
      const bak = plan.files.at(-1);
      bak.after = digest("wrong");
      after.files.set(bak.path, bak.after);
    },
    ({ plan, before }) => { before.files.delete(plan.files[0].path); plan.files[0].before = null; },
    ({ after }) => after.files.set("unlisted", digest("extra")),
    ({ after }) => after.dirs.delete("empty"), ({ after }) => after.dirs.add("extra")
  ]) {
    const f = fixture();
    mutate(f);
    assert.throws(f.verify);
  }
});

const ini = "[Basic]\nSceneCollectionFile=test\nSceneCollection=sample\n[BasicWindow]\nPreviewProgramMode=false";
const selected = selection(ini, ini);
const trial = "RiggingLab-Stage-remie-phase3";
function sample(change = () => {}) {
  const scene = { name: "sample", scene_order: Array.from("ABCDEFG", name => ({ name })),
    current_scene: "B", current_program_scene: "B", note: "日本語", sources: [
      { enabled: true, id: "spout_capture", settings: { spoutsenders: trial, compositemode: 4 } },
      { enabled: true, id: "browser_source", settings: {} }
    ] };
  change(scene);
  return Buffer.from("\ufeff" + JSON.stringify(scene, null, 2).replaceAll("\n", "\r\n") + "\r\n");
}

test("preserves every unrelated byte including BOM, UTF-8, CRLF and trailing whitespace", () => {
  const original = sample();
  const patched = patchScene(selected, "test.json", original, sample());
  assert.deepEqual(patched, Buffer.from(original.toString().replace(trial, "RiggingLab-Stage-tracking-default")));
  assert.deepEqual(original, sample());
});

test("refuses drift, ambiguous or inactive sources, wrong sender, mode or selection", () => {
  const original = sample();
  assert.throws(() => patchScene(selected, "other.json", original, original));
  assert.throws(() => patchScene(selected, "test.json", original, sample(s => { s.note = "changed"; })));
  for (const change of [
    s => s.sources.push(s.sources[0]), s => { s.sources[0].enabled = false; },
    s => { s.sources[0].settings.compositemode = 1; }, s => { s.sources[0].settings.spoutsenders = "other"; },
    s => { s.name = "other"; }, s => { s.current_program_scene = "A"; }, s => { s.note = trial; }
  ]) {
    const bytes = sample(change);
    assert.throws(() => patchScene(selected, "test.json", bytes, bytes));
  }
});
