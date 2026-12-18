// Offline rehearsal only. The CLI accepts no live destination or input paths.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { verify } from "./backup.mjs";
import { validateFiles } from "./inspection.mjs";
import { patchScene, validatePlan } from "./prepare.mjs";
import { selection } from "../verify/saved.mjs";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const deploy = join(player, "local/Phase4/deploy");
const baseline = join(deploy, "69635e8c-d29c-4169-bec0-e364ec7793db");
const backupDigest = "e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4";
const candidate = resolve(import.meta.dirname, "../../player-stage-phase3/stage/local/candidate-2vGd1K");
const manifestDigest = "ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d";
const apply = join(player, "local/Phase4/migration/8abf9efe-cfa3-49eb-b2ea-d90dd3569041/apply");
const changesDigest = "90cfd2588cd00381f97d0c7072c0f5d96e4fe8900ea24315b8e904eadc6de4a0";
const groups = ["data", "scenes", "win-unpacked", "pin"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const exists = path => !!lstatSync(path, { throwIfNoEntry: false });

function check(condition) {
  if (!condition) throw new Error("Rehearsal input or state mismatch");
}

function checked(path) {
  const stat = lstatSync(path);
  check((stat.isDirectory() || stat.isFile() && stat.nlink === 1) && realpathSync.native(path) === path);
  return stat;
}

function exclusive(path, bytes) {
  checked(dirname(path));
  writeFileSync(path, bytes, { flag: "wx" });
}

function read(path) {
  check(checked(path).isFile());
  return readFileSync(path);
}

function copy(from, to) {
  checked(dirname(to));
  check(!exists(to));
  cpSync(from, to, {
    recursive: true, force: false, errorOnExist: true,
    filter: (src, dest) => {
      checked(src);
      checked(dirname(dest));
      check(!exists(dest));
      return true;
    }
  });
}

// Reproduce the W0 tree digest while retaining per-file hashes for validatePlan.
function tree(root, replacement) {
  const files = new Map(), dirs = new Set(), entries = [];
  function visit(relative) {
    const dir = join(root, relative);
    check(checked(dir).isDirectory());
    for (const name of readdirSync(dir).sort()) {
      const rel = relative ? relative + "/" + name : name;
      const path = join(root, rel);
      if (checked(path).isDirectory()) {
        dirs.add(rel);
        entries.push([rel]);
        visit(rel);
      } else {
        const bytes = replacement?.name === rel ? replacement.bytes : read(path);
        const hash = sha(bytes);
        files.set(rel, hash);
        entries.push([rel, bytes.length, hash]);
      }
    }
  }
  visit("");
  return { files, dirs, summary: { files: files.size, dirs: dirs.size, sha256: sha(JSON.stringify(entries)) } };
}

function inspectSet(root) {
  check(checked(root).isDirectory() && readdirSync(root).length === groups.length);
  return Object.fromEntries(groups.map(key => [key, tree(join(root, key)).summary]));
}

// Move the old tree aside before installing its replacement. Keep the scene
// collection's siblings in place. Never overwrite an unexpected concurrent edit.
export function cycle(run, scene, before, after, hook = () => {}) {
  check(scene === basename(scene) && /^[^\\/:]+\.json$/i.test(scene));
  const work = join(run, "work"), next = join(run, "next");
  const held = join(run, "held"), applied = join(run, "applied");
  const journal = join(run, "journal");
  checked(run);
  for (const dir of [held, applied, journal]) mkdirSync(dir);
  for (const dir of [held, applied]) mkdirSync(join(dir, "scenes"));
  const targets = ["data", "scenes", "win-unpacked"];
  const path = (base, key) => key === "scenes" ? join(base, key, scene) : join(base, key);
  const fingerprint = (base, key) => key === "scenes"
    ? sha(read(path(base, key))) : tree(path(base, key)).summary.sha256;
  const old = {}, fresh = {};
  for (const key of targets) {
    old[key] = fingerprint(work, key);
    fresh[key] = fingerprint(next, key);
    if (key !== "scenes") check(old[key] === before[key].sha256 && fresh[key] === after[key].sha256);
  }
  check(isDeepStrictEqual(inspectSet(work), before));
  const updated = tree(join(work, "scenes"), { name: scene, bytes: read(path(next, "scenes")) });
  check(isDeepStrictEqual(updated.summary, after.scenes));
  let step = 0;
  function move(from, to, key, hash, phase) {
    check(fingerprint(from, key) === hash);
    checked(dirname(path(to, key)));
    check(!exists(path(to, key)));
    renameSync(path(from, key), path(to, key));
    exclusive(join(journal, String(++step).padStart(2, "0") + ".json"), JSON.stringify({ key, phase, hash }));
    hook(phase, key);
  }
  try {
    for (const key of targets) {
      move(work, held, key, old[key], "save");
      move(next, work, key, fresh[key], "install");
    }
    check(isDeepStrictEqual(inspectSet(work), after));
    exclusive(join(run, "installed.json"), JSON.stringify(after));
  } finally {
    // Validate the entire recovery set before moving anything back. A failure
    // between the two renames leaves an empty slot, not a half-written tree.
    for (const key of targets) {
      if (exists(path(held, key))) {
        check(fingerprint(held, key) === old[key]);
        if (exists(path(work, key))) check(fingerprint(work, key) === fresh[key]);
      } else check(fingerprint(work, key) === old[key]);
    }
    for (const key of targets) {
      if (!exists(path(held, key))) continue;
      if (exists(path(work, key))) move(work, applied, key, fresh[key], "keep");
      move(held, work, key, old[key], "recover");
    }
    check(isDeepStrictEqual(inspectSet(work), before));
    exclusive(join(run, "recovered.json"), JSON.stringify(before));
  }
}

function obsSelection() {
  const obs = join(process.env.APPDATA, "obs-studio");
  return selection(...["user.ini", "global.ini"].map(name =>
    new TextDecoder("utf-8", { fatal: true }).decode(read(join(obs, name)))));
}

let phase = "inputs";
async function rehearse() {
  const { summary } = await verify(baseline, backupDigest);
  const manifestBytes = read(join(candidate, "manifest.json"));
  const changeBytes = read(join(apply, "changes.json"));
  check(sha(manifestBytes) === manifestDigest && sha(changeBytes) === changesDigest);
  const manifest = JSON.parse(manifestBytes);
  check(manifest.registry === "production");
  phase = "old copy";
  const id = randomUUID();
  const run = join(deploy, id);
  execFileSync("git", ["check-ignore", "--quiet", "--", "local/Phase4/deploy/" + id], { cwd: player });
  checked(deploy);
  mkdirSync(run);
  const work = join(run, "work"), next = join(run, "next");
  copy(join(baseline, "backup"), work);
  const before = inspectSet(work);
  for (const key of groups) check(before[key].sha256 === summary[key].sha256);
  phase = "candidate copy";
  mkdirSync(next);
  copy(join(candidate, "win-unpacked"), join(next, "win-unpacked"));
  copy(join(apply, "data"), join(next, "data"));
  const app = tree(join(next, "win-unpacked"));
  validateFiles(manifest, Object.fromEntries(app.files));
  const data = tree(join(next, "data"));
  const plan = validatePlan(changeBytes, tree(join(work, "data")), data);
  phase = "scene";
  const selected = obsSelection();
  const name = selected.file;
  const live = join(process.env.APPDATA, "obs-studio/basic/scenes", name);
  const bytes = patchScene(selected, name, read(live), read(join(work, "scenes", name)));
  mkdirSync(join(next, "scenes"));
  exclusive(join(next, "scenes", name), bytes);
  const scenes = tree(join(work, "scenes"), { name, bytes });
  const after = { ...before, data: data.summary, scenes: scenes.summary, "win-unpacked": app.summary };
  phase = "cycle";
  cycle(run, name, before, after);
  phase = "final verification";
  await verify(baseline, backupDigest);
  check(patchScene(obsSelection(), name, read(live), read(join(work, "scenes", name))).equals(bytes));
  const evidence = { id, backupDigest, manifestDigest, plan, before, after };
  exclusive(join(run, "complete.json"), JSON.stringify(evidence));
  return evidence;
}

if (import.meta.main) {
  try {
    check(process.argv.length === 3 && process.argv[2] === "--run");
    console.log(JSON.stringify(await rehearse()));
  } catch {
    console.error("Rehearsal incomplete at " + phase + ". Check protected inputs and the private journal.");
    process.exitCode = 1;
  }
}
