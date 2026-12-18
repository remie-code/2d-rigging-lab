import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { validateFiles } from "../../player-stage-phase4/deploy/inspection.mjs";
import { combine, pinned, survey, verifiedApp } from "./inspection.mjs";

const sha = value => createHash("sha256").update(value).digest("hex");
const dirs = ["resources/spout2", "resources/stage3d/Managed"];
const pins = { candidateName: "candidate-abcdef", productionManifestSha256: sha("candidate"),
  isolatedManifestSha256: sha("resources") };

function setup(t) {
  const parent = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(parent, "phase5-inspection-"));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(root)), parent);
    assert.match(basename(root), /^phase5-inspection-[a-zA-Z0-9]{6}$/);
    rmSync(root, { recursive: true, force: true });
  });
  const normal = join(root, "normal");
  const isolated = join(root, "isolated");
  const target = join(root, "inspection");
  for (const path of [normal, isolated]) {
    for (const dir of dirs) mkdirSync(join(path, dir), { recursive: true });
    writeFileSync(join(path, "resources/spout2/helper"), basename(path));
    writeFileSync(join(path, "resources/stage3d/Managed/assembly"), basename(path));
  }
  writeFileSync(join(normal, "Runtime Player.exe"), "exe");
  writeFileSync(join(normal, "resources/app.asar"), "asar");
  writeFileSync(join(normal, "resources/spout2-other"), "sibling");
  const native = path => ({ spout2: survey(join(path, "resources/spout2")), stage3d: survey(join(path, "resources/stage3d")) });
  const candidate = { registry: "production", sha256: { exe: sha("exe"), asar: sha("asar"), main: sha("main") },
    bundles: { "main/main.js": sha("main") }, ...native(normal), files: survey(normal) };
  const source = { registry: "isolated", ...native(isolated) };
  return { root, normal, isolated, target, candidate, source };
}

test("copies only the isolated native subtrees, preserving the EXE, ASAR and similarly named siblings", t => {
  const { normal, isolated, target, candidate, source } = setup(t);
  survey(normal, target, true);
  for (const key of ["spout2", "stage3d"]) {
    survey(join(isolated, "resources", key), join(target, "resources", key));
  }
  const expected = combine(candidate, source, pins);
  const files = survey(target);
  validateFiles(expected, files);
  assert.deepEqual(expected.sha256, candidate.sha256);
  assert.equal(files["resources/spout2-other"], sha("sibling"));
  assert.equal(files["resources/stage3d/Managed/assembly"], sha("isolated"));
  assert.throws(() => survey(normal, target, true));
  assert.deepEqual(survey(target), files);
});

test("rejects missing, extra, changed and incorrectly identified files and reversed resource roles", t => {
  const { candidate, source } = setup(t);
  const expected = combine(candidate, source, pins);
  assert.throws(() => combine(source, candidate, pins));
  assert.throws(() => combine(candidate, candidate, pins));
  for (const rel of Object.keys(expected.files)) {
    const missing = { ...expected.files };
    delete missing[rel];
    assert.throws(() => validateFiles(expected, missing));
    assert.throws(() => validateFiles(expected, { ...expected.files, [rel]: sha("altered") }));
  }
  assert.throws(() => validateFiles(expected, { ...expected.files, other: sha("extra") }));
  for (const key of ["exe", "asar", "main"]) {
    const sha256 = { ...expected.sha256, [key]: sha("changed") };
    assert.throws(() => validateFiles({ ...expected, sha256 }, expected.files));
  }
  for (const key of ["spout2", "stage3d"]) {
    assert.throws(() => validateFiles({ ...expected, [key]: candidate[key] }, expected.files));
  }
});

test("rejects directory links and extra empty directories", t => {
  const { root, normal, isolated } = setup(t);
  symlinkSync(isolated, join(normal, "junction"), "junction");
  assert.throws(() => survey(normal));
  mkdirSync(join(isolated, "empty"));
  assert.throws(() => survey(isolated));
  assert.throws(() => survey(join(root, "normal/junction")));
});

test("rejects hard links before copying or reading manifests", t => {
  const { root, normal } = setup(t);
  const file = join(normal, "manifest.json");
  writeFileSync(file, "{}");
  assert.deepEqual(pinned(file, sha("{}")), {});
  assert.throws(() => pinned(file, sha("other")));
  linkSync(file, join(root, "duplicate"));
  assert.throws(() => pinned(file, sha("{}")));
  assert.throws(() => survey(normal));
});

test("does not resolve paths supplied in place of a UUID or digest", async () => {
  for (const inspection of ["../outside", ["uuid"], null, "candidate-abcdef"]) {
    await assert.rejects(verifiedApp({ inspection, manifest: sha("manifest") }), /Inspection mismatch/);
  }
  assert.throws(() => pinned("missing", "../manifest"), /Inspection mismatch/);
});
