import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync, statfsSync } from "node:fs";
import { join, resolve } from "node:path";
import { disableOutputs, json, setup, sha } from "./w3-player.mjs";

const root = import.meta.dirname;
export const local = join(root, "local");
const chappy = join(local, "chappy-r844");
const self = join(root, "../frame/real/local/run-hy6RKD/model");
const three = join(root, "../export/local/model");
// Source of the W0 benchmark identifiers. They cover the manifest and model, not texture bytes.
const hashes = {
  2242: "c1d09dcb638271b0a08dd5c5f582c7b88aba55a231006c51576781b3a6591255",
  844: "90e2fa95f83189973b0b97df3bd2f16fce643e8da6c4eeb033c74e5a5e0872a5"
};

function plain(path) {
  const file = lstatSync(path);
  assert(!file.isSymbolicLink() && realpathSync(path) === path);
  return file;
}

function copy(source, target) {
  const info = plain(source);
  if (info.isDirectory()) {
    mkdirSync(target);
    for (const name of readdirSync(source)) copy(join(source, name), join(target, name));
    return;
  }
  assert(info.isFile() && info.size <= 256 * 1024 ** 2);
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  assert.equal(sha(target), sha(source));
}

function checkModel(dir, revision) {
  for (const file of ["runtime-export.json", "runtime/model.json"]) plain(join(dir, file));
  const manifest = json(join(dir, "runtime-export.json"));
  const model = json(join(dir, "runtime/model.json"));
  assert.equal(manifest.sourcePackage.packageRevision, revision);
  assert.equal(manifest.paths.model, "runtime/model.json");
  const hash = createHash("sha256").update(JSON.stringify({ manifest, model })).digest("hex");
  assert.equal(hash, hashes[revision]);
}

export function checkSpace() {
  const stats = statfsSync(local);
  assert(plain(local).isDirectory() && stats.bavail * stats.bsize > 2 * 1024 ** 3, "Insufficient local space");
}

// Separate one-time operation. Normal runs read only isolated local assets.
export function copyChappy() {
  checkSpace();
  const source = resolve("C:/workspace/remie/rigging/astra-chan/exports/astra-chan-runtime");
  checkModel(source, 844);
  copy(source, chappy);
  checkModel(chappy, 844);
}

export function prepareRole({ appDir, dir, record, role, prepareInput = false }) {
  assert(["trackingHost", "autonomousHost"].includes(role));
  const partner = role === "autonomousHost";
  const revision = partner ? 844 : 2242;
  const env = setup(dir);
  const model2d = join(dir, "model-2d");
  copy(partner ? chappy : self, model2d);
  checkModel(model2d, revision);
  const manifest = join(dir, "model-3d/model.stage3d.json");
  if (!partner) {
    mkdirSync(join(dir, "model-3d"));
    for (const file of ["model.stage3d.json", "avatar.bundle"]) {
      copy(join(three, file), join(dir, "model-3d", file));
    }
    const model = json(manifest);
    assert.equal(model.motion.version, 1);
    assert.equal(sha(join(dir, "model-3d/avatar.bundle")), model.sha256);
    assert.equal(model.sha256, "f2d1131b82a623e9848502f869367d71550d23533e35030c70c734bf00bacc71");
  }
  // prepareTracking requires an empty slot. The W5 caller adds disabled outputs immediately afterwards.
  if (!prepareInput) disableOutputs(env.slot);
  const log = (event, data) => record(event, { ...data, role });
  log("fixture", { revision, hash: hashes[revision], sender: env.name });
  return { ...env, appDir, role, model2d, manifest, record: log };
}
