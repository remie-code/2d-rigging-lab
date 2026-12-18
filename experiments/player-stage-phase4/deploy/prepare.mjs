// Read-only preparation. Never log private filenames, settings or parser errors.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkSpout2Resources } from "../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";
import { selection } from "../verify/saved.mjs";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const backup = join(player, "local/Phase4/deploy/69635e8c-d29c-4169-bec0-e364ec7793db/backup");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const decode = bytes => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
function check(ok) {
  if (!ok) throw new Error("Unexpected or ambiguous preparation input");
}

function file(path) {
  check(lstatSync(path).isFile() && realpathSync.native(path) === path);
  return readFileSync(path);
}

// Paths come from enumeration, never from changes.json.
function tree(root) {
  const files = new Map(), dirs = new Set();
  function walk(relative) {
    const dir = join(root, relative);
    check(lstatSync(dir).isDirectory() && realpathSync.native(dir) === dir);
    for (const name of readdirSync(dir)) {
      const rel = relative ? relative + "/" + name : name;
      const path = join(root, rel);
      if (lstatSync(path).isDirectory()) {
        dirs.add(rel);
        walk(rel);
      } else files.set(rel, sha(file(path)));
    }
  }
  walk("");
  return { files, dirs };
}

async function resources(isolated) {
  const base = isolated ? resolve(import.meta.dirname, "../../player-stage-phase3/stage/local/player-wL4h9S")
    : join(player, "local/Phase3/versions/device-switch-fix");
  const bytes = file(join(base, "manifest.json"));
  check(sha(bytes) === (isolated ? "d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65"
    : "ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d"));
  const manifest = JSON.parse(decode(bytes));
  check(manifest.registry === (isolated ? "isolated" : "production"));
  const spout2 = join(base, "win-unpacked/resources/spout2");
  const stage3d = isolated ? join(base, "win-unpacked/resources/stage3d") : resolve(player, "../player-3d/local/build");
  const counts = {};
  for (const [name, path] of Object.entries({ spout2, stage3d })) {
    const { files } = tree(path);
    check(isDeepStrictEqual(Object.fromEntries(files), manifest[name]));
    counts[name] = files.size;
  }
  await checkSpout2Resources(spout2, isolated);
  await checkStage3dResources(stage3d, isolated);
  return counts;
}

const registry = "character-registry.json";
const replace = [registry, "slots/tracking-default/stage-selection/runtime-player.json"];
const create = [registry + ".v1.bak", "slots/tracking-default/outputs/frame.json",
  "slots/autonomous-default/stage-selection/runtime-player.json",
  "slots/autonomous-default/outputs/browser.json", "slots/autonomous-default/outputs/spout2.json"];

// B owns semantic validation. Check the exact changed set, original v1 backup
// and both byte digests, regardless of manifest order.
export function validatePlan(bytes, before, after) {
  const plan = JSON.parse(decode(bytes));
  const paths = new Set([...replace, ...create]);
  check(plan.version === 1 && Array.isArray(plan.files) && plan.files.length === paths.size);
  for (const entry of plan.files) {
    const path = entry.path;
    check(paths.delete(path) && before.files.has(path) === replace.includes(path));
    check(entry.before === (before.files.get(path) ?? null) && entry.after !== entry.before &&
      after.files.has(path) && entry.after === after.files.get(path));
  }
  check(after.files.get(registry + ".v1.bak") === before.files.get(registry));
  check(after.files.size === before.files.size + create.length);
  for (const [path, hash] of before.files) {
    if (!replace.includes(path)) check(after.files.get(path) === hash);
  }
  for (const dir of before.dirs) check(after.dirs.has(dir));
  for (const dir of after.dirs) check(before.dirs.has(dir) || create.some(path => path.startsWith(dir + "/")));
  return { changed: plan.files.length, created: create.length, digest: sha(bytes) };
}

export function inspectChanges(original, apply) {
  return validatePlan(file(join(apply, "changes.json")), tree(original), tree(join(apply, "data")));
}

const trial = "RiggingLab-Stage-remie-phase3";
const normal = "RiggingLab-Stage-tracking-default";

// Require byte equality with the reviewed collection before locating a single
// literal. Reparse and compare to a semantic single-field edit. Keep BOM/CRLF.
export function patchScene(selected, name, original, reviewed) {
  check(selected.file === name && !selected.studio && original.equals(reviewed));
  const scene = JSON.parse(decode(original));
  check(selected.matches(scene.name) && scene.scene_order.length === 7 &&
    scene.current_scene === scene.scene_order[1].name && scene.current_program_scene === scene.current_scene);
  const sources = scene.sources.filter(s => s.id === "spout_capture");
  check(sources.length === 1 && !(scene.groups ?? []).some(s => s.id === "spout_capture"));
  const source = sources[0];
  check(source.enabled === true && (source.filters === undefined || Array.isArray(source.filters) && !source.filters.length)
    && source.settings.compositemode === 4 && source.settings.spoutsenders === trial);
  const token = Buffer.from(JSON.stringify(trial));
  const position = original.indexOf(token);
  check(position >= 0 && position === original.lastIndexOf(token));
  const patched = Buffer.concat([original.subarray(0, position), Buffer.from(JSON.stringify(normal)),
    original.subarray(position + token.length)]);
  source.settings.spoutsenders = normal;
  check(isDeepStrictEqual(JSON.parse(decode(patched)), scene));
  return patched;
}

function inspectScene() {
  const obs = join(process.env.APPDATA, "obs-studio");
  const selected = selection(...["user.ini", "global.ini"].map(name => decode(file(join(obs, name)))));
  const original = file(join(obs, "basic/scenes", selected.file));
  const reviewed = file(join(backup, "scenes", selected.file));
  const patched = patchScene(selected, selected.file, original, reviewed);
  return { fields: 1, byteDelta: patched.length - original.length };
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "--preflight") {
      console.log(JSON.stringify({ production: await resources(false), isolated: await resources(true),
        scene: inspectScene() }));
    } else {
      check(args.length === 2 && args[0] === "--changes");
      console.log(JSON.stringify(inspectChanges(join(backup, "data"), resolve(args[1]))));
    }
  } catch {
    console.error("Preparation check failed. Recheck reviewed inputs before proceeding.");
    process.exitCode = 1;
  }
}
