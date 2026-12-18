// This one-off installer never launches a player. No caller-supplied paths or hashes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync,
  realpathSync, writeFileSync
} from "node:fs";
import { join, resolve } from "node:path";
import { checkSpout2Resources } from "../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";

const root = resolve(import.meta.dirname, "../../../apps/runtime-player/local/Phase3");
const source = join(import.meta.dirname, "local/candidate-LA9yuG");
const version = "versions/device-switch-fix";
const link = "Remie Stage Fix.lnk";
const cmd = "Start-Remie-Fix.cmd";
const command = '@echo off\r\nstart "" "%~dp0Remie Stage Fix.lnk"\r\n';
const digest = "ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d";

function powershell(action) {
  return execFileSync("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "device-update.ps1"),
    "-Action", action
  ], { windowsHide: true, encoding: "utf8", timeout: 30000 }).trim();
}

function directory(path) {
  assert(lstatSync(path).isDirectory() && realpathSync.native(path) === path, "Expected real directory: " + path);
  return path;
}

function file(path) {
  assert(lstatSync(path).isFile(), "Expected regular file: " + path);
  return readFileSync(path);
}

function absent(path) {
  assert(!lstatSync(path, { throwIfNoEntry: false }), "Already present: " + path);
}

export function checkIdle(base, query) {
  directory(base);
  directory(join(base, "data"));
  directory(join(base, "data/slots"));
  const slot = directory(join(base, "data/slots/remie-phase3"));
  assert.equal(query("Idle"), "idle");
  absent(join(slot, "slot.lock"));
}

export function checkFresh(base) {
  if (lstatSync(join(base, "versions"), { throwIfNoEntry: false })) directory(join(base, "versions"));
  for (const path of [version, link, cmd]) absent(join(base, path));
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// Walk the disk rather than trusting paths supplied by a manifest.
export function inspectTree(path, expected) {
  const files = new Map();
  const dirs = [];
  function walk(relative) {
    for (const name of readdirSync(directory(join(path, relative)))) {
      const entry = relative ? relative + "/" + name : name;
      const child = join(path, entry);
      if (lstatSync(child).isDirectory()) {
        dirs.push(entry);
        walk(entry);
      } else {
        files.set(entry, sha256(file(child)));
      }
    }
  }
  walk("");
  assert.deepEqual(Object.fromEntries(files), expected, "Distribution file list or SHA-256 mismatch");
  return { dirs, files };
}

async function inspect(base) {
  const bytes = file(join(directory(base), "manifest.json"));
  assert.equal(sha256(bytes), digest, "Wrong release manifest");
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.registry, "production");
  assert.equal(manifest.files["Runtime Player.exe"], manifest.sha256.exe);
  assert.equal(manifest.files["resources/app.asar"], manifest.sha256.asar);
  const app = join(base, "win-unpacked");
  const tree = inspectTree(app, manifest.files);
  await checkSpout2Resources(join(app, "resources/spout2"), false);
  await checkStage3dResources(join(app, "resources/stage3d"), false);
  return tree;
}

export function copyRelease(from, base, tree) {
  checkFresh(base);
  const versions = join(base, "versions");
  if (!lstatSync(versions, { throwIfNoEntry: false })) mkdirSync(versions);
  directory(versions);
  const to = join(base, version);
  mkdirSync(to);
  const copy = path => copyFileSync(join(from, path), join(to, path), constants.COPYFILE_EXCL);
  copy("manifest.json");
  mkdirSync(join(to, "win-unpacked"));
  for (const dir of tree.dirs) mkdirSync(join(to, "win-unpacked", dir));
  for (const name of tree.files.keys()) copy(join("win-unpacked", name));
}

function originals() {
  assert.equal(powershell("VerifyOld"), "verified");
  return ["Remie Stage.lnk", "Start-Remie.cmd", "manifest.json"].map(name => sha256(file(join(root, name))));
}

async function main(action) {
  assert(["--preflight", "--install", "--verify"].includes(action));
  checkIdle(root, powershell);
  const before = originals();
  const target = join(root, version);
  if (action !== "--verify") checkFresh(root);
  const tree = await inspect(action === "--verify" ? target : source);
  if (action === "--install") {
    checkIdle(root, powershell);
    copyRelease(source, root, tree);
    await inspect(target);
    const encoded = Buffer.from(powershell("Encode"), "base64");
    assert(encoded.length > 0);
    checkIdle(root, powershell);
    writeFileSync(join(root, link), encoded, { flag: "wx" });
    assert.equal(powershell("Verify"), "verified");
    writeFileSync(join(root, cmd), command, { flag: "wx" });
  }
  if (action !== "--preflight") {
    assert.equal(powershell("Verify"), "verified");
    assert.equal(file(join(root, cmd)).toString("ascii"), command);
  }
  assert.deepEqual(originals(), before);
  checkIdle(root, powershell);
  console.log(JSON.stringify({ action, files: tree.files.size, digest, registry: "production",
    slotPresent: true, slotLocked: false, phase3Processes: 0, originalLaunchersUnchanged: true }));
}

if (import.meta.main) {
  assert.equal(process.argv.length, 3);
  await main(process.argv[2]);
}
