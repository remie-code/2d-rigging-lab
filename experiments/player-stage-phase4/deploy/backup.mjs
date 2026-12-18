// Wave 0. All writes are exclusive and confined to a new ignored run.
// --capture | --verify <id> <digest> | --check-backup <id> <digest>
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  constants, copyFileSync, createReadStream, lstatSync, mkdirSync, readFileSync,
  readdirSync, realpathSync, writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const local = join(player, "local");
const output = join(local, "Phase4/deploy");
const groups = ["win-unpacked", "data", "scenes", "pin"];
const shortcut = "Runtime Player.lnk";

class CheckFailed extends Error {}
function requireCheck(ok, reason) {
  if (!ok) throw new CheckFailed(reason);
}

function inspect(path, directory) {
  const stat = lstatSync(path);
  requireCheck((directory ? stat.isDirectory() : stat.isFile()) && realpathSync.native(path) === path,
    "Unexpected file type or redirected path");
  return stat;
}

function fresh(path) {
  inspect(dirname(path), true);
  mkdirSync(path);
  inspect(path, true);
}

function liveRoots() {
  const appData = process.env.APPDATA;
  return {
    "win-unpacked": join(player, "dist/win-unpacked"),
    data: join(appData, "@private-2d-rigging-lab/runtime-player"),
    scenes: join(appData, "obs-studio/basic/scenes"),
    pin: join(appData, "Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar")
  };
}

function probe() {
  return execFileSync("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "backup.ps1")
  ], { windowsHide: true, encoding: "utf8", timeout: 30000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function checkLive(roots, query) {
  inspect(join(roots.pin, shortcut), false);
  inspect(join(roots["win-unpacked"], "Runtime Player.exe"), false);
  inspect(join(roots["win-unpacked"], "resources/app.asar"), false);
  const status = query();
  requireCheck(status !== "busy", "Player, Electron, sender or OBS running");
  requireCheck(status !== "pin-mismatch", "Unexpected taskbar launch settings");
  requireCheck(status === "idle", "Activity unknown");
}

// Signal zero checks existence only. Reject unreadable owners and PID reuse.
function checkStale(path) {
  const owner = JSON.parse(readFileSync(path, "utf8"));
  requireCheck(Number.isSafeInteger(owner?.pid) && owner.pid > 0, "Unknown lock owner");
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") return;
    throw new CheckFailed("Cannot verify lock owner");
  }
  throw new CheckFailed("Lock PID still present");
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function fileHash(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// Depth-first, names sorted per directory. Hash JSON of [relativePath] for
// directories (including empty ones), [relativePath, size, sha256] for files.
// Always walk actual files, never accept a list of paths from a manifest.
async function survey(roots, { live = false, copyTo } = {}) {
  const result = {};
  if (copyTo) fresh(copyTo);
  for (const group of groups) {
    const root = roots[group];
    const entries = [];
    let files = 0, bytes = 0, locks = 0;
    function target(relative) { return join(copyTo, group, relative); }
    async function walk(relative) {
      const dir = join(root, relative);
      inspect(dir, true);
      if (copyTo) fresh(target(relative));
      const names = live && group === "pin" ? [shortcut] : readdirSync(dir).sort();
      for (const name of names) {
        const rel = relative ? relative + "/" + name : name;
        const path = join(root, rel);
        if (lstatSync(path).isDirectory()) {
          entries.push([rel]);
          await walk(rel);
          continue;
        }
        const stat = inspect(path, false);
        if (group === "data" && name.toLowerCase() === "slot.lock") {
          if (live) checkStale(path);
          locks++;
        }
        entries.push([rel, stat.size, await fileHash(path)]);
        files++;
        bytes += stat.size;
        if (copyTo) {
          inspect(path, false);
          inspect(target(relative), true);
          copyFileSync(path, target(rel), constants.COPYFILE_EXCL);
        }
      }
    }
    await walk("");
    requireCheck(files > 0, "Empty protection scope");
    result[group] = { files, dirs: entries.length - files, bytes, locks, sha256: digest(JSON.stringify(entries)) };
  }
  return result;
}

function savedRoots(path) {
  inspect(path, true);
  requireCheck(readdirSync(path).length === groups.length, "Unexpected backup layout");
  return Object.fromEntries(groups.map(group => [group, join(path, group)]));
}

function compare(actual, expected) {
  requireCheck(JSON.stringify(actual) === JSON.stringify(expected), "Tree drift or incomplete copy");
}

export async function capture(run, roots, query) {
  checkLive(roots, query);
  fresh(run);
  const backup = join(run, "backup");
  const restore = join(run, "restore");
  const summary = await survey(roots, { live: true });
  compare(await survey(roots, { live: true, copyTo: backup }), summary);
  checkLive(roots, query);
  compare(await survey(savedRoots(backup), { copyTo: restore }), summary);
  compare(await survey(savedRoots(restore)), summary);
  compare(await survey(roots, { live: true }), summary);
  checkLive(roots, query);
  const manifest = JSON.stringify(summary);
  writeFileSync(join(run, "summary.json"), manifest, { flag: "wx" });
  return { digest: digest(manifest), summary };
}

// Offline verification remains usable if the live installation is unavailable.
export async function verify(run, expectedDigest, roots, query) {
  inspect(run, true);
  const path = join(run, "summary.json");
  inspect(path, false);
  const manifest = readFileSync(path);
  requireCheck(digest(manifest) === expectedDigest, "Unexpected snapshot digest");
  const summary = JSON.parse(manifest);
  for (const name of ["backup", "restore"]) {
    compare(await survey(savedRoots(join(run, name))), summary);
  }
  if (roots) {
    checkLive(roots, query);
    compare(await survey(roots, { live: true }), summary);
    checkLive(roots, query);
  }
  return { digest: expectedDigest, summary };
}

async function main(args) {
  const [action, id, expected] = args;
  if (action === "--capture" && args.length === 1) {
    execFileSync("git", ["check-ignore", "--quiet", "--", "local/Phase4/deploy/probe"], { cwd: player });
    for (const path of [local, join(local, "Phase4"), output]) {
      if (!lstatSync(path, { throwIfNoEntry: false })) fresh(path);
      inspect(path, true);
    }
    const runId = randomUUID();
    return { id: runId, ...await capture(join(output, runId), liveRoots(), probe) };
  }
  requireCheck(args.length === 3 && ["--verify", "--check-backup"].includes(action) &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) && /^[0-9a-f]{64}$/.test(expected),
    "Invalid action, run id or digest");
  return { id, ...await verify(join(output, id), expected, action === "--verify" ? liveRoots() : null, probe) };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2))));
  } catch (error) {
    // Filesystem and subprocess errors can include private paths or content.
    console.error(error instanceof CheckFailed ? error.message : "Backup check failed (" + (error.code ?? "unknown") + ")");
    process.exitCode = 1;
  }
}
