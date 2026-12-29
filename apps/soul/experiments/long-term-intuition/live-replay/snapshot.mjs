import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDiaryIndex } from "../../../agent/src/long-term-intuition/diary-index.mjs";
import { longTermIntuitionDiagnostic } from "../../../agent/src/long-term-intuition/diagnostics.mjs";
import { listMemoryTreeFiles } from "../../../agent/src/memory/memory-store.mjs";
import { isRoleId } from "../../../agent/src/mind/model-identity.mjs";

const workspace = fileURLToPath(new URL("../tmp/live-replay", import.meta.url));
const cutoff = "2026-12-26";
const cutoffAt = Date.parse(cutoff + "T00:00:00+09:00");

export function priorDiaryFiles(files) {
  return files.filter(({ path }) => {
    const day = /^(\d{4}-\d\d-\d\d)(?:-\d+|T\d\d-\d\d-\d\d)?\.md$/.exec(basename(path))?.[1];
    return day && day < cutoff && !path.startsWith("_photos/");
  });
}

function git(dir, ...args) {
  return execFileSync("git", ["--no-optional-locks", "-C", dir, ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true }).trim();
}

// Work only on a local, separate checkout of the pre-session revision.
function snapshot(source) {
  const root = realpathSync(source);
  const roleId = basename(root);
  if (!isRoleId(roleId) || !lstatSync(join(root, ".git")).isDirectory()) throw new Error("invalid source");
  const [revision, seconds] = git(root, "log", "-1", "--first-parent", "--format=%H %ct",
    "--before=" + (cutoffAt / 1000 - 1)).split(" ");
  if (!/^[a-f0-9]{40}$/.test(revision) || !(Number(seconds) * 1000 < cutoffAt)) throw new Error("invalid revision");
  mkdirSync(workspace, { recursive: true });
  if (realpathSync(workspace) !== resolve(workspace)) throw new Error("invalid workspace");
  const dir = join(workspace, roleId);
  if (!existsSync(dir)) {
    git(workspace, "clone", "--quiet", "--no-tags", "--depth=1", "--revision=" + revision,
      "-c", "core.autocrlf=false", "--", pathToFileURL(root).href, dir);
  }
  if (!lstatSync(join(dir, ".git")).isDirectory() || git(dir, "rev-parse", "HEAD") !== revision) {
    throw new Error("wrong snapshot");
  }
  return { dir, roleId, ready: Promise.resolve(), revision, committedAt: new Date(Number(seconds) * 1000).toISOString() };
}

export async function withIndex(run) {
  const place = snapshot(process.env.SOUL_REPLAY_MEMORY);
  const index = createDiaryIndex({
    cacheDir: join(workspace, "..", "live-replay-cache"), device: "cuda",
    onStatus(event) { console.log(JSON.stringify(longTermIntuitionDiagnostic(event))); },
    async listFiles(input) {
      if (input.commit !== place.revision) return { ok: false };
      const tree = await listMemoryTreeFiles(input);
      if (!tree.ok) return tree;
      const files = priorDiaryFiles(tree.files);
      console.log(JSON.stringify({ committedAt: place.committedAt, diaryFiles: files.length }));
      return { ok: files.length > 0, files };
    }
  });
  try {
    const result = await index.refresh(place);
    if (!result.ok || !result.experiences) throw new Error("index unavailable");
    await run(index, place);
  } finally {
    index.close();
  }
}

if (import.meta.main) {
  withIndex(() => {}).catch(error => {
    // Git errors can contain paths. Report only the failing stage.
    console.error("Snapshot preparation failed", error.status ?? error.code ?? "check local inputs");
    process.exitCode = 1;
  });
}
