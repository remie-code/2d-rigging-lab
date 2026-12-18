// Windows only. --preflight | --apply | --verify <UUID> | --restore <UUID>
// No caller-supplied paths, hashes or commands. No app launches.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { verify } from "./backup.mjs";
import { validateFiles } from "./inspection.mjs";
import { inspectChanges, patchScene } from "./prepare.mjs";
import { selection } from "../verify/saved.mjs";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const deploy = join(player, "local/Phase4/deploy");
const w0 = join(deploy, "69635e8c-d29c-4169-bec0-e364ec7793db");
const w2 = join(deploy, "bb565c03-2e22-4d0c-a75c-86f4756530d9");
const reviewed = "f490bb76d3143b01d317312459e939a72662f0b0fe2766dcbb8d552f767363aa";
const candidate = resolve(import.meta.dirname, "../../player-stage-phase3/stage/local/candidate-2vGd1K");
const migration = join(player, "local/Phase4/migration/8abf9efe-cfa3-49eb-b2ea-d90dd3569041/apply");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const present = path => !!lstatSync(path, { throwIfNoEntry: false });
const quiet = { windowsHide: true, timeout: 30000, stdio: ["pipe", "pipe", "pipe"], encoding: "utf8" };

function check(ok) {
  if (!ok) throw new Error("Unexpected state or protected input");
}

function stat(path) {
  const s = lstatSync(path);
  check(realpathSync.native(path) === path && (s.isDirectory() || s.isFile() && s.nlink === 1));
  return s;
}

function read(path) {
  check(stat(path).isFile());
  return readFileSync(path);
}

function record(path, value) {
  stat(dirname(path));
  writeFileSync(path, JSON.stringify(value), { flag: "wx", flush: true });
}

// W0 digest order. Copy only regular files, exclusively, into fresh staging.
function tree(root, output) {
  const files = {}, entries = [];
  function visit(relative) {
    const dir = join(root, relative);
    check(stat(dir).isDirectory());
    if (output) {
      const to = join(output, relative);
      stat(dirname(to));
      mkdirSync(to);
    }
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = relative ? relative + "/" + name : name;
      if (stat(path).isDirectory()) {
        entries.push([rel]);
        visit(rel);
      } else {
        const bytes = read(path);
        files[rel] = sha(bytes);
        entries.push([rel, bytes.length, files[rel]]);
        if (output) {
          stat(join(output, relative));
          copyFileSync(path, join(output, rel), constants.COPYFILE_EXCL);
        }
      }
    }
  }
  visit("");
  return { files, digest: sha(JSON.stringify(entries)) };
}

export function fingerprint(path) {
  stat(dirname(path));
  if (!present(path)) return null;
  return stat(path).isDirectory() ? tree(path).digest : sha(read(path));
}

// Use Windows ReplaceFile to retain existing file ACLs and save the original.
// File.Move and Directory.Move reject occupied destinations. Paths are data,
// passed on stdin so no private names become command-line arguments.
function move(from, to, backup = null) {
  const directory = stat(from).isDirectory();
  stat(dirname(to));
  if (backup) {
    stat(dirname(backup));
    check(!directory && stat(to).isFile() && !present(backup));
  } else check(!present(to));
  const script = `
    $ErrorActionPreference = 'Stop'
    $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $item = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
    if ($item.directory) { [IO.Directory]::Move($item.from, $item.to) }
    elseif ($item.backup) { [IO.File]::Replace($item.from, $item.to, $item.backup, $false) }
    else { [IO.File]::Move($item.from, $item.to) }
  `;
  execFileSync("pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
    { ...quiet, input: Buffer.from(JSON.stringify({ from, to, backup, directory })).toString("base64") });
}

function locations(run, unit) {
  return ["next", "held", "retired"].map(name => join(run, name, unit.key));
}

export function stage(run, units) {
  stat(dirname(run));
  mkdirSync(run);
  for (const name of ["next", "held", "retired", "journal"]) mkdirSync(join(run, name));
  for (const unit of units) {
    const [next] = locations(run, unit);
    check(stat(dirname(unit.live)).dev === stat(run).dev && fingerprint(unit.live) === unit.old);
    if (stat(unit.source).isDirectory()) tree(unit.source, next);
    else copyFileSync(unit.source, next, constants.COPYFILE_EXCL);
    check(fingerprint(next) === unit.fresh);
  }
  record(join(run, "ready.json"), { reviewed, keys: units.map(u => u.key) });
}

// Derive recovery state from actual bytes, even when interrupted between a
// move and its journal write. Stop before undoing any unrelated change.
function state(run, unit) {
  const [next, held, retired] = locations(run, unit).map(fingerprint);
  const live = fingerprint(unit.live);
  if (live === unit.old && held === null &&
      (next === unit.fresh && retired === null || next === null && retired === unit.fresh)) return "old";
  if (held === unit.old && live === unit.fresh && next === null && retired === null) return "new";
  if (unit.app && live === null && held === unit.old &&
      (next === unit.fresh && retired === null || next === null && retired === unit.fresh)) return "gap";
  throw new Error("Conflict. Preserve both states for inspection");
}

function log(run, unit, action) {
  record(join(run, "journal", action + "-" + unit.key + ".json"),
    { action, key: unit.key, before: unit.old, after: unit.fresh, time: new Date().toISOString() });
}

export function restore(run, units, guard) {
  guard();
  for (const unit of units) state(run, unit);
  for (const unit of units) {
    guard();
    const status = state(run, unit);
    if (status === "old") continue;
    const [, held, retired] = locations(run, unit);
    if (unit.app) {
      if (status === "new") move(unit.live, retired);
      move(held, unit.live);
    } else if (unit.old === null) move(unit.live, retired);
    else move(held, unit.live, retired);
    check(state(run, unit) === "old");
    log(run, unit, "restore");
  }
}

export async function install(run, units, guard, verifyNew, verifyOld, hook = () => {}) {
  try {
    for (const unit of units) {
      guard();
      const [next, held] = locations(run, unit);
      check(state(run, unit) === "old" && present(next));
      if (unit.app) {
        move(unit.live, held);
        log(run, unit, "hold");
        hook("hold", unit);
        move(next, unit.live);
      } else move(next, unit.live, unit.old === null ? null : held);
      log(run, unit, "install");
      hook("install", unit);
      check(state(run, unit) === "new");
    }
    await verifyNew();
    record(join(run, "installed.json"), { reviewed });
  } catch (error) {
    restore(run, units, guard);
    await verifyOld();
    record(join(run, "restored.json"), { reviewed });
    throw error;
  }
}

const settings = [
  ["v1", "character-registry.json.v1.bak"],
  ["registry", "character-registry.json"],
  ["tracking-selection", "slots/tracking-default/stage-selection/runtime-player.json"],
  ["frame", "slots/tracking-default/outputs/frame.json"],
  ["other-selection", "slots/autonomous-default/stage-selection"],
  ["other-outputs", "slots/autonomous-default/outputs"]
];

function idle() {
  const result = execFileSync("pwsh.exe", ["-NoProfile", "-NonInteractive", "-File",
    join(import.meta.dirname, "backup.ps1")], quiet).trim();
  check(result === "idle");
  return result;
}

function selected(obs) {
  return selection(...["user.ini", "global.ini"].map(name =>
    new TextDecoder("utf-8", { fatal: true }).decode(read(join(obs, name)))));
}

// Recheck the retained stale owner as well as newly claimed slots between
// steps. Signal zero does not send a signal. PID reuse is a reason to stop.
export function slotLocks(data) {
  const slots = join(data, "slots");
  stat(slots);
  const result = [];
  for (const name of readdirSync(slots).sort()) {
    const slot = join(slots, name);
    if (!stat(slot).isDirectory()) continue;
    const path = join(slot, "slot.lock");
    if (!present(path)) continue;
    const bytes = read(path);
    const { pid } = JSON.parse(bytes);
    check(Number.isSafeInteger(pid) && pid > 0);
    try {
      process.kill(pid, 0);
      throw new Error("Active lock");
    } catch (error) {
      check(error.code === "ESRCH");
    }
    result.push([name, sha(bytes)]);
  }
  return sha(JSON.stringify(result));
}

let runId;
let phase = "inputs";
async function main([action, id, ...rest]) {
  const initial = ["--preflight", "--apply"].includes(action);
  check(!rest.length && (initial ? id === undefined : ["--verify", "--restore"].includes(action)
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)));
  const proof = read(join(w2, "complete.json"));
  check(sha(proof) === reviewed);
  const reference = JSON.parse(proof);
  const backup = join(w0, "backup");
  const obs = join(process.env.APPDATA, "obs-studio");
  const roots = {
    data: join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player"),
    scenes: join(obs, "basic/scenes"),
    "win-unpacked": join(player, "dist/win-unpacked"),
    pin: join(process.env.APPDATA, "Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar")
  };
  const livePin = join(roots.pin, "Runtime Player.lnk");
  const pinDigest = sha(read(join(backup, "pin/Runtime Player.lnk")));
  const scene = selected(obs).file;
  const oldScene = read(join(backup, "scenes", scene));
  const sceneDigest = sha(patchScene(selected(obs), scene, oldScene, oldScene));
  const locks = slotLocks(join(backup, "data"));
  const checkOld = () => verify(w0, reference.backupDigest, roots, idle);
  const guard = () => {
    idle();
    check(slotLocks(roots.data) === locks);
    check(sha(read(livePin)) === pinDigest && sha(patchScene(selected(obs), scene, oldScene, oldScene)) === sceneDigest);
  };
  phase = "baseline";
  if (initial) await checkOld();
  else await verify(w0, reference.backupDigest);
  guard();
  phase = "fixed candidates";
  const manifest = read(join(candidate, "manifest.json"));
  check(sha(manifest) === reference.manifestDigest);
  const app = tree(join(candidate, "win-unpacked"));
  validateFiles(JSON.parse(manifest), app.files);
  check(app.digest === reference.after["win-unpacked"].sha256);
  check(inspectChanges(join(backup, "data"), migration).digest === reference.plan.digest);
  const units = settings.map(([key, rel]) => ({
    key, live: join(roots.data, rel), source: join(migration, "data", rel),
    old: fingerprint(join(backup, "data", rel)), fresh: fingerprint(join(migration, "data", rel))
  }));
  units.push({ key: "obs", live: join(roots.scenes, scene), source: join(w2, "applied/scenes", scene),
    old: sha(oldScene), fresh: sceneDigest },
  { key: "app", live: roots["win-unpacked"], source: join(candidate, "win-unpacked"), app: true,
    old: reference.before["win-unpacked"].sha256, fresh: app.digest });
  for (const unit of units) {
    check(unit.fresh && unit.old !== unit.fresh && stat(dirname(unit.live)).dev === stat(deploy).dev);
    if (initial) check(fingerprint(unit.live) === unit.old && fingerprint(unit.source) === unit.fresh);
  }
  guard();
  if (action === "--preflight") return { ready: true, changes: 7, obs: 1, release: Object.keys(app.files).length };
  runId = id ?? randomUUID();
  const run = join(deploy, runId);
  const checkNew = () => {
    guard();
    for (const unit of units) check(state(run, unit) === "new");
    for (const name of ["data", "scenes", "win-unpacked"]) {
      check(fingerprint(roots[name]) === reference.after[name].sha256);
    }
    guard();
  };
  if (action === "--apply") {
    phase = "stage";
    execFileSync("git", ["check-ignore", "--quiet", "--", "local/Phase4/deploy/" + runId], { cwd: player });
    stage(run, units);
    phase = "final preflight";
    await checkOld();
    phase = "apply or recovery";
    await install(run, units, guard, checkNew, checkOld);
  } else {
    check(JSON.parse(read(join(run, "ready.json"))).reviewed === reviewed);
    phase = action;
    if (action === "--restore") {
      if (present(join(run, "installed.json")) && !readdirSync(join(run, "retired")).length) checkNew();
      restore(run, units, guard);
      await checkOld();
      record(join(run, "restored.json"), { reviewed });
    } else checkNew();
  }
  return { action, id: runId, verified: true, reviewed };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2))));
  } catch {
    console.error(JSON.stringify({ ok: false, phase, id: runId }));
    process.exitCode = 1;
  }
}
