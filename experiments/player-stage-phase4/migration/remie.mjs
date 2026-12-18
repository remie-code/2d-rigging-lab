// Windows, Node 24. Only --install-initial writes. Later exports go through StageOutput.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readers } from "./audit.mjs";

const production = "C:\\workspace\\remie\\codex\\astra-3d-modeling";
const parent = join(production, "output/avatar-player-model");
export const remieDirectory = join(parent, "remie");
export const initialSource = resolve(import.meta.dirname, "../../player-stage-phase3/export/local/model");
const manifest = "model.stage3d.json";
const files = [manifest, "avatar.bundle"];
const present = path => !!lstatSync(path, { throwIfNoEntry: false });

function check(condition) {
  if (!condition) throw new Error("Remie output mismatch");
}

export function checkDirectory(dir) {
  for (let path = dir; ; path = dirname(path)) {
    check(lstatSync(path).isDirectory() && realpathSync.native(path) === path);
    if (dirname(path) === path) return;
  }
}

function checkIgnored() {
  check(process.platform === "win32");
  checkDirectory(dirname(parent));
  for (const name of files) {
    execFileSync("git", ["check-ignore", "--quiet", "--", "output/avatar-player-model/remie/" + name],
      { cwd: production, stdio: "ignore" });
  }
}

export async function verifyRemie(api, dir, initial) {
  checkDirectory(dir);
  const entries = readdirSync(dir);
  check(entries.length === 2 && files.every(name => entries.includes(name)));
  for (const name of files) {
    const file = lstatSync(join(dir, name));
    check(file.isFile() && file.nlink === 1);
  }
  const model = await api.readStage3dManifest(join(dir, manifest));
  check(model.directoryPath === dir && model.packageId === "remie-v1.7-garmentknot");
  if (initial) {
    // Phase 3 W2 B. The Player reader also hashes the actual adjacent Bundle.
    check(model.sha256 === "f2d1131b82a623e9848502f869367d71550d23533e35030c70c734bf00bacc71" &&
      createHash("sha256").update(readFileSync(model.manifestPath)).digest("hex") ===
        "4a170e78559e36f7fc03a11f4880209172dc8d27538cb21ba45d828b1bd40e45");
  }
  return model;
}

export async function installInitial(api, target) {
  if (present(target)) {
    await verifyRemie(api, target, true);
    return "unchanged";
  }
  await verifyRemie(api, initialSource, true);
  const root = dirname(target);
  checkDirectory(dirname(root));
  if (!present(root)) mkdirSync(root);
  checkDirectory(root);
  const stage = mkdtempSync(join(root, ".remie-initial-"));
  const created = [];
  try {
    checkDirectory(stage);
    for (const name of files) {
      const to = join(stage, name);
      copyFileSync(join(initialSource, name), to, constants.COPYFILE_EXCL);
      created.push(to);
    }
    await verifyRemie(api, stage, true);
    check(!present(target));
    renameSync(stage, target);
  } catch (error) {
    checkDirectory(stage);
    for (const file of created) unlinkSync(file);
    rmdirSync(stage);
    throw error;
  }
  await verifyRemie(api, target, true);
  return "installed";
}

if (import.meta.main) {
  let phase = "arguments";
  try {
    const action = process.argv[2];
    check(process.argv.length === 3 && ["--install-initial", "--verify-initial", "--verify-current"].includes(action));
    phase = "output-and-git";
    checkIgnored();
    phase = "player-readers";
    const api = await readers();
    phase = "pair";
    const result = action === "--install-initial" ? await installInitial(api, remieDirectory) : "verified";
    await verifyRemie(api, remieDirectory, action !== "--verify-current");
    checkIgnored();
    console.log(JSON.stringify({ ok: true, result, initialPinsChecked: action !== "--verify-current" }));
  } catch {
    console.error(JSON.stringify({ ok: false, phase }));
    process.exitCode = 1;
  }
}
