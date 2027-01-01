import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here, "../../../../apps/runtime-player/assets/stage3d-motions");
const extensions = resolve(here, "../extensions");
const load = path => JSON.parse(readFileSync(path, "utf8"));
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const profile = join(here, "remie.json");
const { sha256, modelId } = load(profile);
const [mode, directory] = process.argv.slice(2);
assert(["prepare", "verify"].includes(mode) && directory, "Use prepare|verify <work>");
const work = resolve(directory);
const manifest = load(join(work, "model/model.stage3d.json"));
assert.equal(manifest.modelId, modelId);
assert.equal(hash(join(work, "model/avatar.bundle")), sha256);
assert.deepEqual(manifest.shapes.map(s => s.role).sort(),
  ["Blink", "EyeSmile", "Mouth_A", "Mouth_E", "Mouth_I", "Mouth_O", "Mouth_U"]);
const plans = {};
const cases = [];
const takes = load(join(here, "../../catalog/takes.json"));
for (const pass of ["original", "body"]) {
  const root = join(work, pass);
  const dest = join(root, "profiles", sha256 + ".json");
  if (mode === "prepare") {
    mkdirSync(root);
    mkdirSync(dirname(dest));
    copyFileSync(profile, dest);
  }
  assert.equal(hash(dest), hash(profile));
  const approval = { root, profileSha256: hash(dest), speech: [], neutral: [] };
  for (const folder of ["speech", "neutral"]) {
    const files = readdirSync(join(base, folder)).filter(f => f.endsWith(".json")).sort()
      .map(f => join(base, folder, f));
    assert.equal(files.length, folder === "speech" ? 52 : 22);
    if (folder === "speech") files.push(join(extensions, "initial/stage3d-motions/speech/wave-right.json"));
    else for (const id of ["listen-tilt", "soft-nod"])
      files.push(join(extensions, "addition/stage3d-motions/neutral", id + ".json"));
    if (mode === "prepare") mkdirSync(join(root, folder));
    for (const path of files) {
      const clip = load(path);
      const { id, kind, durationMs } = clip;
      const output = join(root, folder, id + ".json");
      const supported = clip.tracks.filter(t => !/^(face|gaze)\./.test(t.target) ||
        ["face.Blink", "face.EyeSmile"].includes(t.target));
      const intact = supported.length === clip.tracks.length;
      if (pass === "original" || intact) {
        if (mode === "prepare") copyFileSync(path, output);
        assert.equal(hash(output), hash(path));
      } else {
        const body = { ...clip, tracks: supported };
        if (mode === "prepare") writeFileSync(output, JSON.stringify(body));
        assert.deepEqual(load(output), body);
      }
      approval[folder].push({ id, sha256: hash(output) });
      if (pass === "body") {
        const take = takes.find(t => t.clipId === id);
        const speech = kind === "speech" ? {
          performanceId: take?.performanceId ?? "wave", attentionTargetId: take?.targets[0] ?? "viewers"
        } : {};
        cases.push({ id, kind, durationMs, intact, ...speech });
      }
    }
  }
  plans[pass] = approval;
}
const plan = join(work, "plan.json");
if (mode === "prepare") writeFileSync(plan, JSON.stringify({ ...plans, cases }));
assert.deepEqual(load(plan), { ...plans, cases });
if (mode === "verify") {
  const { original, body, playback } = load(join(work, "results.json"));
  for (const caps of [original, body]) {
    for (const feature of ["legs", "chinRight", "fingers", "sleeves"]) assert.equal(caps[feature], true);
    assert.equal(caps.gaze, false);
    for (const folder of ["speech", "neutral"]) {
      const expected = cases.filter(c => (c.kind === "speech") === (folder === "speech") &&
        (caps === body || c.intact)).map(c => c.id);
      assert.deepEqual(caps[folder + "Ids"].sort(), expected.sort());
    }
  }
  assert.deepEqual(original.speechIds, ["wave-right"]);
  assert.deepEqual(original.neutralIds, ["chin-dip", "listen-tilt", "long-exhale", "soft-nod"]);
  assert.deepEqual(playback.map(r => r.id), cases.map(c => c.id));
  for (const [i, row] of playback.entries()) {
    assert.equal(row.frames, Math.ceil(cases[i].durationMs * 30 / 1000), row.id);
    const contact = ["wonder-ponder-v1", "cinema-chin"].includes(row.id);
    assert(contact ? row.held > 60 : row.held === 0, row.id);
    assert(row.feet < 1 && row.error < 1, JSON.stringify(row));
    if (contact) assert(row.index < (row.id === "cinema-chin" ? 20 : 2), JSON.stringify(row));
    if (row.id === "wave-right") assert(row.handTravel > 250, JSON.stringify(row));
    if (["listen-tilt", "soft-nod", "chin-dip", "long-exhale"].includes(row.id))
      assert(row.headTurn > 1, JSON.stringify(row));
  }
  for (const view of ["front", "side", "full"]) {
    const captures = ["wonder-ponder-v1", "cinema-chin", "cinema-lean", "listen-tilt", "wave-right"]
      .map(id => hash(join(work, id + "-" + view + ".jpg")));
    assert.equal(new Set(captures).size, captures.length);
  }
  console.log({
    clips: playback.length, frames: playback.reduce((sum, r) => sum + r.frames, 0),
    maxFootMm: Math.max(...playback.map(r => r.feet)),
    measured: playback.filter(r => r.held || original.neutralIds.includes(r.id) || r.id === "wave-right")
  });
}
