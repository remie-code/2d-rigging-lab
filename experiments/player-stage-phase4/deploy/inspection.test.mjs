import assert from "node:assert/strict";
import test from "node:test";
import { expectedInspection, validateFiles } from "./inspection.mjs";

const exe = "a".repeat(64), asar = "b".repeat(64), main = "c".repeat(64);
const old = "d".repeat(64), replacement = "e".repeat(64), extra = "f".repeat(64);
const common = { "Runtime Player.exe": exe, "resources/app.asar": asar,
  "resources/spout2-sibling/other": extra };
const candidate = {
  registry: "production", sha256: { exe, asar, main }, bundles: { "main/main.js": main },
  spout2: { sender: old }, stage3d: { "data/old": old },
  files: { ...common, "resources/spout2/sender": old, "resources/stage3d/data/old": old }
};
const source = {
  registry: "isolated", sha256: { exe: extra, asar: extra, main: extra },
  bundles: { "main/main.js": extra }, spout2: { sender: replacement }, stage3d: { "data/new": replacement }
};
const expectedFiles = {
  ...common, "resources/spout2/sender": replacement, "resources/stage3d/data/new": replacement
};

test("replaces only the two complete subtrees, preserving production hashes and similar prefixes", () => {
  const before = structuredClone(candidate);
  const inspection = expectedInspection(candidate, source);
  assert.equal(inspection.registry, "isolated");
  assert.deepEqual(inspection.sha256, candidate.sha256);
  assert.deepEqual(inspection.bundles, candidate.bundles);
  assert.deepEqual(inspection.files, expectedFiles);
  validateFiles(inspection, expectedFiles);
  assert.deepEqual(candidate, before);
  validateFiles(candidate, candidate.files);
});

test("refuses reversed or ambiguous input roles", () => {
  assert.throws(() => expectedInspection(source, candidate));
  assert.throws(() => expectedInspection(candidate, candidate));
  assert.throws(() => expectedInspection(source, source));
});

test("refuses leftover, missing, changed and extra files even outside both resource trees", () => {
  const inspection = expectedInspection(candidate, source);
  for (const name of Object.keys(expectedFiles)) {
    const missing = { ...expectedFiles };
    delete missing[name];
    assert.throws(() => validateFiles(inspection, missing));
    assert.throws(() => validateFiles(inspection, { ...expectedFiles, [name]: old }));
  }
  for (const name of ["resources/stage3d/data/old", "other"]) {
    assert.throws(() => validateFiles(inspection, { ...expectedFiles, [name]: old }));
  }
});

test("rejects inconsistent EXE, ASAR, main or resource metadata with unchanged file list", () => {
  for (const key of ["exe", "asar", "main"]) {
    const sha256 = { ...candidate.sha256, [key]: extra };
    assert.throws(() => validateFiles({ ...candidate, sha256 }, candidate.files));
  }
  for (const key of ["spout2", "stage3d", "bundles"]) {
    assert.throws(() => validateFiles({ ...candidate, [key]: source[key] }, candidate.files));
  }
});
