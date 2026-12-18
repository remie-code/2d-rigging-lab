// Wave 2. --create | --verify <deploy UUID> <inspection manifest SHA-256>
// Wave 2 build-isolated.mjs --production-helper produced candidate-2vGd1K.
// Its whole manifest matches device-switch-fix. Only the two subtrees below
// may come from W1's isolated build player-wL4h9S. Never start any executable.
import { createHash, randomUUID } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  realpathSync, writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { checkSpout2Resources } from "../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";

const stage = resolve(import.meta.dirname, "../../player-stage-phase3/stage/local");
const deploy = resolve(import.meta.dirname, "../../../apps/runtime-player/local/Phase4/deploy");
const production = join(stage, "candidate-2vGd1K");
const isolated = join(stage, "player-wL4h9S");
const productionManifestSha256 = "ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d";
const isolatedManifestSha256 = "d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65";
const parts = ["spout2", "stage3d"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function check(ok) {
  if (!ok) throw Error("Inspection mismatch");
}

function regular(path, directory = false) {
  const stat = lstatSync(path);
  check(realpathSync.native(path) === path &&
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1));
  return path;
}

function fresh(path) {
  regular(dirname(path), true);
  mkdirSync(path);
  return regular(path, true);
}

function pinned(base, digest) {
  const bytes = readFileSync(regular(join(base, "manifest.json")));
  check(sha(bytes) === digest);
  return JSON.parse(bytes);
}

// Only traverse actual entries. Exclude the two production subtrees when
// copying, then visit exactly those two trees in the isolated build.
function survey(root, output, skipResources = false) {
  const entries = [];
  function visit(relative) {
    const dir = regular(join(root, relative), true);
    if (output) fresh(join(output, relative));
    for (const name of readdirSync(dir).sort()) {
      const rel = relative ? relative + "/" + name : name;
      if (skipResources && parts.some(key => rel === "resources/" + key)) continue;
      const path = join(root, rel);
      if (lstatSync(path).isDirectory()) visit(rel);
      else {
        regular(path);
        if (output) copyFileSync(path, join(output, rel), constants.COPYFILE_EXCL);
        else entries.push([rel, sha(readFileSync(path))]);
      }
    }
  }
  visit("");
  return Object.fromEntries(entries);
}

export function validateFiles(manifest, files) {
  check(["exe", "asar", "main"].every(key => /^[a-f0-9]{64}$/.test(manifest.sha256[key])));
  check(same(manifest.files, files) && files["Runtime Player.exe"] === manifest.sha256.exe &&
    files["resources/app.asar"] === manifest.sha256.asar &&
    manifest.bundles["main/main.js"] === manifest.sha256.main);
  for (const key of parts) {
    const prefix = "resources/" + key + "/";
    const actual = Object.entries(files).filter(([name]) => name.startsWith(prefix))
      .map(([name, hash]) => [name.slice(prefix.length), hash]);
    check(actual.length > 0 && same(Object.fromEntries(actual), manifest[key]));
  }
}

export function expectedInspection(candidate, source) {
  check(candidate.registry === "production" && source.registry === "isolated");
  const files = Object.entries(candidate.files)
    .filter(([name]) => !parts.some(key => name.startsWith("resources/" + key + "/")));
  for (const key of parts) {
    for (const [name, hash] of Object.entries(source[key])) files.push(["resources/" + key + "/" + name, hash]);
  }
  return { ...candidate, registry: "isolated", spout2: source.spout2, stage3d: source.stage3d,
    files: Object.fromEntries(files), productionManifestSha256, isolatedManifestSha256 };
}

async function resources(root, isIsolated) {
  await checkSpout2Resources(join(root, "resources/spout2"), isIsolated);
  await checkStage3dResources(join(root, "resources/stage3d"), isIsolated);
}

async function run(args) {
  const create = args.length === 1 && args[0] === "--create";
  check(create || (args.length === 3 && args[0] === "--verify" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(args[1]) &&
    /^[a-f0-9]{64}$/.test(args[2])));
  const candidate = pinned(production, productionManifestSha256);
  const source = pinned(isolated, isolatedManifestSha256);
  const expected = expectedInspection(candidate, source);
  const normal = join(production, "win-unpacked");
  const alternate = join(isolated, "win-unpacked");
  validateFiles(candidate, survey(normal));
  await resources(normal, false);
  for (const key of parts) check(same(survey(join(alternate, "resources", key)), source[key]));
  await resources(alternate, true);

  const id = create ? randomUUID() : args[1];
  const base = join(deploy, id, "inspection");
  const app = join(base, "win-unpacked");
  if (create) {
    fresh(join(deploy, id));
    fresh(base);
    survey(normal, app, true);
    for (const key of parts) survey(join(alternate, "resources", key), join(app, "resources", key));
  }
  validateFiles(expected, survey(app));
  await resources(app, true);
  const bytes = Buffer.from(JSON.stringify(expected, null, 2) + "\n");
  if (create) writeFileSync(join(base, "manifest.json"), bytes, { flag: "wx" });
  const digest = create ? sha(bytes) : args[2];
  check(same(pinned(base, digest), expected));
  return { id, digest, files: Object.keys(expected.files).length, sha256: expected.sha256 };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await run(process.argv.slice(2))));
  } catch {
    console.error("Inspection failed. Check the pinned builds, inputs and destination before proceeding.");
    process.exitCode = 1;
  }
}
