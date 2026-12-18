// --create candidate-XXXXXX <candidate manifest SHA-256> | --verify <UUID> <inspection SHA-256>
// Read only pinned build products. Never start the player or inspect user profiles.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { validateFiles } from "../../player-stage-phase4/deploy/inspection.mjs";
import { checkSpout2Resources } from "../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";

const stage = resolve(import.meta.dirname, "../../player-stage-phase3/stage/local");
const deploy = resolve(import.meta.dirname, "../../../apps/runtime-player/local/Phase5/deploy");
const isolatedUnity = resolve(import.meta.dirname, "../../../apps/player-3d/local/build-isolated");
const helpers = {
  production: ["candidate-2vGd1K", "ef14d4387da7e61b6e5b5e4e95d1feeb38c981a2a43a02838ffc75da0574df8d"],
  isolated: ["player-wL4h9S", "d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65"]
};
// SHA-256 of JSON.stringify(survey(unityRoot)) in sorted traversal order.
// W1 C's production candidate-d948a455f739496689e9f228e4999831.sha256 was checked file by file.
const unity = {
  production: "e40d031394bf20af825b19ecd89bf9e921937d67a2d8ab245ae4798e96ae432d",
  isolated: "e47f71877d1933e50bfe08fceb5770f4023aca5f1618f345d994f4ad095c4195"
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

function check(ok) {
  if (!ok) throw Error("Inspection mismatch");
}

function regular(path, directory = false) {
  const stat = lstatSync(path);
  check(realpathSync.native(path) === path && !stat.isSymbolicLink() &&
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1));
  return path;
}

function fresh(path) {
  regular(dirname(path), true);
  mkdirSync(path);
  return regular(path, true);
}

export function pinned(file, digest) {
  check(typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest));
  const raw = readFileSync(regular(file));
  check(sha(raw) === digest);
  return JSON.parse(raw);
}

// All paths come from directory enumeration. No app or resource tree contains
// an empty directory, so the file map also fixes its complete directory set.
export function survey(root, output, skipNative = false) {
  const files = [];
  function visit(rel) {
    const path = regular(join(root, rel), true);
    const names = readdirSync(path).sort();
    check(names.length > 0);
    if (output) fresh(join(output, rel));
    for (const name of names) {
      const key = rel ? rel + "/" + name : name;
      if (skipNative && ["resources/spout2", "resources/stage3d"].includes(key)) continue;
      const file = join(path, name);
      if (lstatSync(file).isDirectory()) visit(key);
      else {
        regular(file);
        if (output) copyFileSync(file, join(output, key), constants.COPYFILE_EXCL);
        else files.push([key, sha(readFileSync(file))]);
      }
    }
  }
  visit("");
  return Object.fromEntries(files);
}

function helper(role) {
  const [name, hash] = helpers[role];
  const root = join(stage, name);
  const manifest = pinned(join(root, "manifest.json"), hash);
  const dir = join(root, "win-unpacked/resources/spout2");
  check(manifest.registry === role && Object.keys(manifest.spout2).length === 2);
  assert.deepEqual(survey(dir), manifest.spout2);
  return { dir, files: manifest.spout2 };
}

function checkUnity(files, role) {
  check(Object.keys(files).length === 130 && sha(JSON.stringify(files)) === unity[role]);
}

export function combine(candidate, resources, pins) {
  check(candidate.registry === "production" && resources.registry === "isolated");
  const files = Object.entries(candidate.files)
    .filter(([name]) => !/^resources\/(?:spout2|stage3d)\//.test(name));
  for (const key of ["spout2", "stage3d"]) {
    for (const [name, hash] of Object.entries(resources[key])) files.push(["resources/" + key + "/" + name, hash]);
  }
  return { ...candidate, ...pins, registry: "isolated", spout2: resources.spout2,
    stage3d: resources.stage3d, files: Object.fromEntries(files) };
}

async function checkApp(app, manifest, isolated) {
  validateFiles(manifest, survey(app));
  await checkSpout2Resources(join(app, "resources/spout2"), isolated);
  await checkStage3dResources(join(app, "resources/stage3d"), isolated);
}

async function production(name, digest) {
  check(typeof name === "string" && /^candidate-[A-Za-z0-9]{6}$/.test(name));
  const dir = join(stage, name);
  const app = join(dir, "win-unpacked");
  const candidate = pinned(join(dir, "manifest.json"), digest);
  check(candidate.registry === "production");
  assert.deepEqual(candidate.spout2, helper("production").files);
  assert.deepEqual(candidate.bundles, survey(join(dir, "out")));
  await checkApp(app, candidate, false);
  checkUnity(survey(join(app, "resources/stage3d")), "production");
  return { app, candidate };
}

async function create(candidateName, productionManifestSha256) {
  const { app, candidate } = await production(candidateName, productionManifestSha256);
  const isolated = helper("isolated");
  const stage3d = survey(isolatedUnity);
  checkUnity(stage3d, "isolated");
  await checkStage3dResources(isolatedUnity, true);
  await checkSpout2Resources(isolated.dir, true);
  const resources = { registry: "isolated", helperManifestSha256: helpers.isolated[1],
    spout2: isolated.files, stage3d };
  const isolatedManifestSha256 = sha(encode(resources));
  const expected = combine(candidate, resources, { candidateName, productionManifestSha256, isolatedManifestSha256 });
  const inspection = randomUUID();
  if (!lstatSync(deploy, { throwIfNoEntry: false })) fresh(deploy);
  const root = fresh(join(deploy, inspection));
  const base = fresh(join(root, "inspection"));
  const output = join(base, "win-unpacked");
  survey(app, output, true);
  survey(isolated.dir, join(output, "resources/spout2"));
  survey(isolatedUnity, join(output, "resources/stage3d"));
  await checkApp(output, expected, true);
  writeFileSync(join(root, "isolated-resources.json"), encode(resources), { flag: "wx" });
  writeFileSync(join(base, "manifest.json"), encode(expected), { flag: "wx" });
  return { inspection, manifest: sha(encode(expected)) };
}

export async function verifiedApp({ inspection, manifest }) {
  check(typeof inspection === "string" && uuid.test(inspection));
  const root = regular(join(deploy, inspection), true);
  const base = regular(join(root, "inspection"), true);
  assert.deepEqual(readdirSync(base).sort(), ["manifest.json", "win-unpacked"]);
  const record = pinned(join(base, "manifest.json"), manifest);
  const { candidateName, productionManifestSha256, isolatedManifestSha256 } = record;
  const { candidate } = await production(candidateName, productionManifestSha256);
  const resources = pinned(join(root, "isolated-resources.json"), isolatedManifestSha256);
  check(resources.helperManifestSha256 === helpers.isolated[1]);
  assert.deepEqual(resources.spout2, helper("isolated").files);
  checkUnity(resources.stage3d, "isolated");
  assert.deepEqual(record, combine(candidate, resources, { candidateName, productionManifestSha256, isolatedManifestSha256 }));
  const app = join(base, "win-unpacked");
  await checkApp(app, record, true);
  return app;
}

if (import.meta.main) {
  const [action, first, second, ...rest] = process.argv.slice(2);
  check(!rest.length && (action === "--create" || action === "--verify"));
  const pins = action === "--create" ? await create(first, second) : { inspection: first, manifest: second };
  const app = await verifiedApp(pins);
  const data = pinned(join(dirname(app), "manifest.json"), pins.manifest);
  console.log(JSON.stringify({ ...pins, candidate: data.candidateName, productionManifestSha256: data.productionManifestSha256,
    isolatedManifestSha256: data.isolatedManifestSha256, nativeFiles: Object.keys(data.spout2).length + Object.keys(data.stage3d).length,
    files: Object.keys(data.files).length, sha256: data.sha256 }));
}
