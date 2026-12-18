// Node 24 / Windows. Build a fresh offline W2 candidate. Never target the live Player.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { activeProfile, audit, binding, outputs, readers } from "./audit.mjs";
import { checkDirectory, initialSource, remieDirectory, verifyRemie } from "./remie.mjs";
import { inspectChanges, validatePlan } from "../deploy/prepare.mjs";
import { approvedSource, digest, permitted, readPlan } from "../verify/runtime/guard.mjs";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const phase4 = join(player, "local/Phase4");
const original = join(phase4, "deploy/69635e8c-d29c-4169-bec0-e364ec7793db");
const backup = join(original, "backup/data");
const trial = join(player, "local/Phase3/data");
const tracking = "slots/tracking-default";
const autonomous = "slots/autonomous-default";
const registry = "character-registry.json";
const selection = "stage-selection/runtime-player.json";
const input = "input-profiles/ifacialmocap/profiles.json";
const json = (...parts) => JSON.parse(readFileSync(join(...parts), "utf8"));
function check(ok) {
  if (!ok) throw Error("Unexpected migration input or result");
}

function regular(file) {
  const stat = lstatSync(file);
  check(stat.isFile() && stat.nlink === 1 && realpathSync.native(file) === file);
  return file;
}

// Match A's W0 survey, including empty directories. Do not follow links or read paths from a manifest.
export function inventory(root) {
  checkDirectory(root);
  const dirs = new Set(), files = new Map(), entries = [];
  function walk(prefix) {
    for (const name of readdirSync(join(root, prefix)).sort()) {
      const rel = prefix + name, path = join(root, rel);
      if (lstatSync(path).isDirectory()) {
        check(realpathSync.native(path) === path);
        dirs.add(rel);
        entries.push([rel]);
        walk(rel + "/");
      } else {
        const bytes = readFileSync(regular(path));
        files.set(rel, digest(bytes));
        entries.push([rel, bytes.length, files.get(rel)]);
      }
    }
  }
  walk("");
  return { dirs, files, sha256: digest(JSON.stringify(entries)) };
}

function fresh(dir) {
  checkDirectory(dirname(dir));
  mkdirSync(dir);
  checkDirectory(dir);
  return dir;
}

export function newRun() {
  const parent = join(phase4, "migration");
  checkDirectory(phase4);
  execFileSync("git", ["check-ignore", "--quiet", "--", "local/Phase4/migration/probe"],
    { cwd: player, stdio: "ignore" });
  if (!lstatSync(parent, { throwIfNoEntry: false })) fresh(parent);
  return fresh(join(parent, randomUUID()));
}

export function validateAudit(report) {
  check(report.ok && report.registry.adoptionMarker && !report.registry.rootStartupMatchesTracking &&
    report.views.trackingLegacy && report.views.autonomousLegacy && report.views.trialSelected2d &&
    !report.views.normalized2dEqual && report.input.parsedProfiles === 5 &&
    report.input.readySections === 4 && !report.input.active3dSaved && !report.input.trialProfilesPresent &&
    report.input.mappingSlots === 16 && !report.input.dynamicsLinked && !report.input.physiologyLinked);
  for (const [role, explicit, frame] of [["tracking", true, false], ["autonomous", false, false], ["trial", true, true]]) {
    const route = report[role];
    check(route.matchesRole && route.explicitBrowser === explicit && route.explicitSpout === explicit &&
      route.explicitFrame === frame && route.matchesTrialBaseline === frame);
  }
}

async function prepare(api) {
  const preview = api.resolveRuntimePlayerSlotLaunch({
    defaultUserDataPath: trial, argv: ["--role=trackingHost", "--profile=remie-phase3"]
  }).slotUserDataPath;
  const before = await api.createCharacterRegistry(backup).read();
  const [host] = binding(before, await api.createStageFramingStore(join(backup, tracking)).read(), ["2d"]);
  const views = await api.createStageFramingStore(preview).read();
  const [copy, three] = binding(await api.createCharacterRegistry(trial).read(), views, ["2d", "3d"]);
  const legacy = join(backup, autonomous);
  const startup = api.parseRuntimePlayerStartupStateDocument(json(legacy, "startup-state/runtime-player-startup.json"));
  const window = api.parseRuntimePlayerWindowStateDocument(json(legacy, "window-state/runtime-player.json"));
  check(startup.ok && !startup.warningMessages.length && window.ok && !window.warningMessages.length);
  const partner = startup.document.lastRuntimeExportDirectory;
  check(new Set([host.directoryPath, copy.directoryPath, partner]).size === 3);
  for (const dir of [host.directoryPath, copy.directoryPath, partner]) {
    checkDirectory(dir);
    for (const name of ["runtime-export.json", "runtime/model.json", "runtime/atlas.json",
      "assets/textures/atlas_page_0.raw-rgba"]) regular(join(dir, name));
  }
  for (const dir of [initialSource, three.directoryPath, remieDirectory]) await verifyRemie(api, dir, true);
  check(three.directoryPath !== remieDirectory);
  validateAudit(await audit(backup));
  const source = json(partner, "runtime-export.json").sourcePackage;
  return {
    before, host, three, copy, partner, source, views, partnerView: window.document.stageView.transform,
    frame: await api.createOutputFrameSettings(preview).load()
  };
}

export function stageViews(plan, body, other) {
  const { host, copy, three, views, partnerView } = plan;
  return [
    [tracking, { selectedModelId: host.modelId, migration: { state: "complete" },
      framing: new Map([[host.modelId, views.framing.get(copy.modelId)], [body.modelId, views.framing.get(three.modelId)]]) }],
    [autonomous, { selectedModelId: other.modelId, migration: { state: "complete" },
      framing: new Map([[other.modelId, partnerView]]) }]
  ];
}

export function verifyRegistry(plan, current) {
  const { host, source, partner, three, before } = plan;
  const [first, second] = current.characters;
  const [kept, body, other] = current.models;
  check(current.characters.length === 2 && current.models.length === 3 &&
    current.revision === before.revision + 3 && same(kept, host) &&
    first.characterId === host.characterId && first.name === "Remie" &&
    first.characterId !== second.characterId && second.name === "チャッピー" &&
    body.characterId === first.characterId && body.kind === "3d" && body.directoryPath === remieDirectory &&
    body.packageId === three.packageId && other.characterId === second.characterId &&
    other.kind === "2d" && other.directoryPath === partner && other.packageId === source.packageId &&
    other.packageId === host.packageId && other.directoryPath !== host.directoryPath &&
    other.name === source.packageDisplayName && new Set(current.models.map(m => m.modelId)).size === 3 &&
    current.models.every(m => !plan.views.framing.has(m.modelId)));
  return { body, other };
}

// A successful second pass validates persisted data without issuing even a rename or a new UUID.
async function migrate(api, root, plan) {
  const store = api.createCharacterRegistry(root);
  const initial = json(root, registry).version === 1;
  if (initial) {
    check(same(await store.read(), plan.before));
    const characterId = plan.host.characterId;
    await api.registerStage3dModel(store, join(remieDirectory, "model.stage3d.json"), { characterId });
    await store.renameCharacter({ characterId, name: "Remie", expectedRevision: (await store.read()).revision });
    await store.register({ kind: "2d", characterName: "チャッピー", directoryPath: plan.partner,
      packageId: plan.source.packageId, modelName: plan.source.packageDisplayName });
  }
  check(json(root, registry).version === 2 &&
    readFileSync(join(root, registry + ".v1.bak")).equals(readFileSync(join(backup, registry))));
  const { body, other } = verifyRegistry(plan, await store.read());
  check((await api.resolveStage3dModel(body)).modelName === body.name);
  for (const [slot, view] of stageViews(plan, body, other)) {
    const path = join(root, slot);
    if (initial) {
      const stage = api.createStageFramingStore(path);
      await stage.read();
      await stage.save(view);
      if (slot === tracking) {
        const output = api.createOutputFrameSettings(path);
        await output.load();
        await output.save(plan.frame);
      } else {
        const output = api.createOutputSettings(path);
        await output.save("browser", true);
        await output.save("spout2", false);
      }
    }
    check(same(await api.createStageFramingStore(path).read(), view) &&
      same(json(path, selection).framing, Object.fromEntries(view.framing)));
    const routes = await outputs(api, path, slot === tracking);
    check(routes.matchesRole && routes.explicitBrowser && routes.explicitSpout &&
      routes.explicitFrame === (slot === tracking) && routes.matchesTrialBaseline === (slot === tracking));
  }
  const slot = join(root, tracking);
  const active = activeProfile(api.parseInputProfileDocument(json(slot, input)));
  check(await new api.CalibrationStore(slot, active.profileId).read() === null);
}

export function changes(before, after) {
  const files = [];
  for (const [path, hash] of after.files) {
    const old = before.files.get(path) ?? null;
    if (old !== hash) files.push({ path, before: old, after: hash });
  }
  const bytes = Buffer.from(JSON.stringify({ version: 1, files }, null, 2) + "\n");
  validatePlan(bytes, before, after);
  return bytes;
}

function probe(run, candidate, after) {
  const names = [...after.files.keys()].filter(permitted).sort();
  const entries = new Map(names.map(name => [name, readFileSync(regular(join(candidate, name)))]));
  check(names.length === 108);
  readPlan(entries);
  for (const bytes of entries.values()) {
    check(!/https?:|wss?:|token|secret|endpoint/i.test(JSON.stringify(JSON.parse(bytes))));
  }
  const data = digest(JSON.stringify(names.map(name => [name, after.files.get(name)])));
  const source = fresh(join(fresh(join(run, "probe")), "data"));
  for (const [name, bytes] of entries) {
    const dest = join(source, name);
    mkdirSync(dirname(dest), { recursive: true });
    checkDirectory(dirname(dest));
    writeFileSync(dest, bytes, { flag: "wx" });
  }
  readPlan(approvedSource({ source, data }));
  return { data, count: names.length };
}

let phase = "inputs";
async function build() {
  check(process.argv.length === 3 && process.argv[2] === "--build");
  checkDirectory(original);
  const summary = readFileSync(regular(join(original, "summary.json")));
  check(digest(summary) === "e6e2fcb4740d4fb2abffeff5acacbc5cbe89b233460bf8737d2893be78f356b4");
  const before = inventory(backup), preview = inventory(trial);
  check(before.sha256 === JSON.parse(summary).data.sha256);
  phase = "audit";
  const api = await readers();
  const plan = await prepare(api);
  phase = "copy";
  const run = newRun();
  const apply = fresh(join(run, "apply"));
  const root = fresh(join(apply, "data"));
  for (const name of before.dirs) fresh(join(root, name));
  for (const name of before.files.keys()) {
    copyFileSync(regular(join(backup, name)), join(root, name), constants.COPYFILE_EXCL);
  }
  check(same(inventory(root), before));
  phase = "migration";
  await migrate(api, root, plan);
  const after = inventory(root);
  const bytes = changes(before, after);
  phase = "reapply";
  await migrate(api, root, plan);
  check(same(after, inventory(root)) && same(before, inventory(backup)) && same(preview, inventory(trial)));
  writeFileSync(join(apply, "changes.json"), bytes, { flag: "wx" });
  const checked = inspectChanges(backup, apply);
  phase = "probe";
  return { id: run.slice(-36), ...checked, ...probe(run, root, after) };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await build()));
  } catch {
    console.error(JSON.stringify({ ok: false, phase }));
    process.exitCode = 1;
  }
}
