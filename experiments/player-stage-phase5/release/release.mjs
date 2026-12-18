// Windows directory cutover only. The command never launches the app or edits
// a profile. Use --prepare, then --apply/--verify/--restore <UUID> <ready SHA>.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { capture, verify } from "../../player-stage-phase4/deploy/backup.mjs";
import { fingerprint, slotLocks } from "../../player-stage-phase4/deploy/cutover.mjs";
import { validateFiles } from "../../player-stage-phase4/deploy/inspection.mjs";
import { pinned, survey } from "../deploy/inspection.mjs";

// Change only after the production build has passed independent review.
const reviewed = {
  name: "candidate-nn7Xvj",
  manifest: "413595d700d9171c4abf2a8ce75e7b2eb3c25de4ced762ec3e9f49423789e546"
};
const app = "win-unpacked";
const pin = "Runtime Player.lnk";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const exists = path => Boolean(lstatSync(path, { throwIfNoEntry: false }));
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const commands = ["--apply", "--verify", "--restore", "--recover-gap"];

function check(condition, reason = "Conflict") {
  if (!condition) throw new Error(reason);
}

function directory(path) {
  const stat = lstatSync(path);
  check(stat.isDirectory() && !stat.isSymbolicLink() && realpathSync.native(path) === path, "Invalid directory");
  return stat;
}

function fresh(path) {
  directory(dirname(path));
  mkdirSync(path);
  directory(path);
}

function record(run, file, value) {
  directory(run);
  const bytes = Buffer.from(JSON.stringify(value) + "\n");
  writeFileSync(join(run, file), bytes, { flag: "wx", flush: true });
  return sha(bytes);
}

function candidateTree(candidate, pins, output) {
  directory(candidate);
  const manifest = pinned(join(candidate, "manifest.json"), pins.manifest);
  check(manifest.registry === "production", "Wrong registry");
  const source = join(candidate, app);
  validateFiles(manifest, survey(source));
  const digest = fingerprint(source);
  if (output) {
    survey(source, output);
    validateFiles(manifest, survey(output));
    check(fingerprint(output) === digest);
  }
  return digest;
}

function guard({ roots, query }, proof) {
  check(fingerprint(roots.data) === proof.data && fingerprint(roots.scenes) === proof.scenes, "Settings changed");
  check(slotLocks(roots.data) === proof.locks, "Slot changed");
  check(fingerprint(join(roots.pin, pin)) === proof.pin, "Pin changed");
  check(query() === "idle", "Busy or unknown");
}

// The four paths, not the last successful journal write, determine whether
// recovery is safe following an interruption between filesystem operations.
function paths(dir, live) {
  return { live, next: join(dir, "next"), held: join(dir, "held"), retired: join(dir, "retired") };
}

function state(unit, proof) {
  const [live, next, held, retired] = [unit.live, unit.next, unit.held, unit.retired].map(fingerprint);
  if (live === proof.old && !held) {
    if (next === proof.fresh && !retired) return "prepared";
    if (!next && retired === proof.fresh) return "restored";
  }
  if (held === proof.old) {
    if (live === proof.fresh && !next && !retired) return "installed";
    if (!live && ((next === proof.fresh && !retired) || (!next && retired === proof.fresh))) return "gap";
  }
  throw new Error("Unknown directory state");
}

// Windows does not replace an existing directory on a directory rename.
// All destinations are fixed, exclusive and on the same volume as the source.
function moveDirectory(from, to, expected) {
  check(process.platform === "win32");
  check(fingerprint(from) === expected, "Source changed before move");
  check(directory(from).dev === directory(dirname(to)).dev && !exists(to), "Occupied or cross-device");
  renameSync(from, to);
}

function swap(unit, proof, checkIdle, afterMove) {
  check(state(unit, proof) === "prepared");
  checkIdle();
  moveDirectory(unit.live, unit.held, proof.old);
  afterMove("hold");
  checkIdle();
  check(!exists(unit.retired) && fingerprint(unit.held) === proof.old, "Held release changed");
  moveDirectory(unit.next, unit.live, proof.fresh);
  afterMove("install");
  check(state(unit, proof) === "installed");
}

function undo(unit, proof, checkIdle, hook = () => {}) {
  // A damaged, unused next is not a reason to leave the installation empty.
  // Restore only the known original. Never promote or remove the suspect tree.
  const interrupted = !exists(unit.live) && exists(unit.next) && !exists(unit.retired);
  const current = interrupted ? "gap" : state(unit, proof);
  if (current === "prepared" || current === "restored") return;
  if (current === "installed") {
    checkIdle();
    moveDirectory(unit.live, unit.retired, proof.fresh);
    hook("retire");
  }
  checkIdle();
  if (!interrupted) check(!exists(unit.next) && fingerprint(unit.retired) === proof.fresh);
  moveDirectory(unit.held, unit.live, proof.old);
  check(fingerprint(unit.live) === proof.old && !exists(unit.held));
}

async function compareSnapshot(options, proof, unit) {
  const { run, roots, query } = options;
  // Keep the latest settings, OBS scenes and taskbar link byte-identical.
  // During or after a switch, the original application is in held.
  const old = exists(unit.held) ? unit.held : unit.live;
  await verify(join(run, "snapshot"), proof.snapshot, { ...roots, [app]: old }, query);
  guard(options, proof);
}

export async function prepare(options) {
  const { run, roots, candidate, pins, query } = options;
  check(query() === "idle", "Busy or unknown");
  check(directory(dirname(roots[app])).dev === directory(dirname(run)).dev);
  fresh(run);
  const snapshot = join(run, "snapshot");
  const { digest, summary } = await capture(snapshot, roots, query);
  const original = join(snapshot, "restore");
  const trial = join(run, "rehearsal");
  fresh(trial);
  const unit = paths(trial, join(trial, app));
  const proof = { version: 1, pins, snapshot: digest, old: summary[app].sha256,
    data: summary.data.sha256, scenes: summary.scenes.sha256,
    locks: slotLocks(join(original, "data")), pin: fingerprint(join(original, "pin", pin)),
    fresh: candidateTree(candidate, pins, unit.next) };
  check(proof.old !== proof.fresh, "Already installed");
  // Do not consume either copy made by capture, including the alternate restore.
  const previous = join(original, app);
  check(fingerprint(previous) === proof.old);
  cpSync(previous, unit.live, { recursive: true, errorOnExist: true, force: false,
    filter(source, destination) {
      check(!exists(destination) && realpathSync.native(source) === source);
      directory(dirname(destination));
      return true;
    }
  });
  const checkIdle = () => guard(options, proof);
  swap(unit, proof, checkIdle, action => record(trial, action + ".json", { action }));
  undo(unit, proof, checkIdle);
  check(state(unit, proof) === "restored");
  // Stage exactly the candidate tree that passed the physical round trip.
  const live = paths(run, roots[app]);
  moveDirectory(unit.retired, live.next, proof.fresh);
  check(state(live, proof) === "prepared");
  await compareSnapshot(options, proof, live);
  return record(run, "ready.json", proof);
}

export async function execute(options, action, digest, hook = () => {}) {
  const { run, roots, candidate, pins } = options;
  check(commands.includes(action));
  directory(run);
  const proof = pinned(join(run, "ready.json"), digest);
  check(proof.version === 1 && proof.pins.manifest === pins.manifest && proof.pins.name === pins.name);
  const unit = paths(run, roots[app]);
  if (action === "--recover-gap") {
    // For a stopped, interrupted rename only. A launch with an installed
    // app and modified settings must never be reverted via this command.
    const { summary } = await verify(join(run, "snapshot"), proof.snapshot);
    check(proof.old === summary[app].sha256 && !exists(unit.live));
    check(exists(unit.next) !== exists(unit.retired) && exists(join(run, "started.json")));
    check(fingerprint(unit.held) === proof.old);
    check(fingerprint(join(roots.pin, pin)) === proof.pin, "Pin changed");
    slotLocks(roots.data);
    check(options.query() === "idle", "Busy or unknown");
    moveDirectory(unit.held, unit.live, proof.old);
    check(fingerprint(unit.live) === proof.old);
    record(run, "gap-recovered.json", { digest });
    return;
  }
  const checkIdle = () => guard(options, proof);
  checkIdle();
  await compareSnapshot(options, proof, unit);
  if (action === "--verify") {
    check(state(unit, proof) === "installed");
    checkIdle();
    return;
  }
  if (action === "--restore") {
    undo(unit, proof, checkIdle, hook);
    await compareSnapshot(options, proof, unit);
    if (!exists(join(run, "restored.json"))) record(run, "restored.json", { digest });
    return;
  }
  check(candidateTree(candidate, pins) === proof.fresh);
  check(!exists(join(run, "restored.json")) && !exists(join(run, "started.json")));
  // A single attempt per run, even following a power loss.
  record(run, "started.json", { digest });
  try {
    swap(unit, proof, checkIdle, step => {
      record(run, step + ".json", { digest, step });
      hook(step);
    });
    await compareSnapshot(options, proof, unit);
    record(run, "verified.json", { digest });
  } catch (error) {
    // Never roll back over an external edit or a running instance.
    await compareSnapshot(options, proof, unit);
    undo(unit, proof, checkIdle);
    await compareSnapshot(options, proof, unit);
    record(run, "restored.json", { digest });
    throw error;
  }
}

function probe() {
  return execFileSync("pwsh.exe", ["-NoProfile", "-NonInteractive", "-File",
    resolve(import.meta.dirname, "../../player-stage-phase4/deploy/backup.ps1")],
  { windowsHide: true, timeout: 30000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

if (import.meta.main) {
  const [action, id, digest, ...rest] = process.argv.slice(2);
  const initial = action === "--prepare";
  const runId = initial ? randomUUID() : id;
  try {
    check(process.platform === "win32" && !rest.length && uuid.test(runId));
    check(initial ? id === undefined && digest === undefined : commands.includes(action) && /^[a-f0-9]{64}$/.test(digest));
    const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
    const base = join(player, "local/Phase5/release");
    if (initial && !exists(base)) fresh(base);
    directory(base);
    const roaming = process.env.APPDATA;
    const roots = { [app]: join(player, "dist", app), data: join(roaming, "@private-2d-rigging-lab/runtime-player"),
      scenes: join(roaming, "obs-studio/basic/scenes"), pin: join(roaming, "Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar") };
    const options = { roots, run: join(base, runId), query: probe, pins: reviewed,
      candidate: resolve(import.meta.dirname, "../../player-stage-phase3/stage/local", reviewed.name) };
    const ready = initial ? await prepare(options) : digest;
    if (!initial) await execute(options, action, ready);
    console.log(JSON.stringify({ action, id: runId, ready, verified: true }));
  } catch (error) {
    // Never print paths, arguments, shortcut contents or untrusted exception text.
    console.error(JSON.stringify({ ok: false, id: uuid.test(runId) ? runId : null, code: error.code ?? "check-failed" }));
    process.exitCode = 1;
  }
}
