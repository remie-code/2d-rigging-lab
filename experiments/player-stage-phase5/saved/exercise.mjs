// Offline storage probe. This never launches Player or opens a registered model.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { approvedSource, check, digest, files, inputs, readPlan, regular, roles }
  from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { baselinePins, checkIsolation, createRun, network, prepare } from "../runtime/guard.mjs";
import { playerApis } from "./player.mjs";
import { verifySaved } from "./verify.mjs";

const approved = () => {
  const entries = approvedSource(inputs(["--run", ...baselinePins]));
  check(entries.size === 108);
  return entries;
};

export async function fixture() {
  const entries = approved();
  const plan = readPlan(entries);
  const api = await playerApis();
  // Generate independent synthetic settings but never listen, probe or connect.
  const ctx = prepare(createRun(), entries, network([17308, 17309, 17310, 49983, 13127, 13128]));
  checkIsolation(ctx);
  return { ...ctx, plan, api };
}

export async function cycle(ctx, restart) {
  const { data, slots, plan, api } = ctx;
  for (const role of roles) {
    const slotName = slots[role];
    const slotUserDataPath = join(data, "slots", slotName);
    const registry = api.createCharacterRegistry(data);
    const state = api.createStageSelection({ registry, slotName, slotUserDataPath, defaultUserDataPath: data });
    const { model, framing } = plan[role];
    const window = new api.RuntimePlayerWindowStateStore({ userDataPath: slotUserDataPath });
    const snapshot = await window.getSnapshot();
    check(!snapshot.warningMessages.length);
    const initialized = await state.initialize();
    check(!initialized.warningMessage && initialized.selectedModelId === model.modelId);
    const sequence = role === "trackingHost" && !restart ? [model, plan.three, model] : [model];
    for (const expected of sequence) {
      // The selection has a complete migration. Resolve IDs against the copied
      // registry only. The runtime test separately verifies the actual display.
      const selected = await state.resolve(expected.modelId);
      check(selected.kind === expected.kind && same(selected.transform, framing[expected.modelId]));
      await state.commitSelection(selected);
      const raw = JSON.parse(readFileSync(regular(join(slotUserDataPath, "stage-selection/runtime-player.json"))));
      check(raw.selectedModelId === expected.modelId && same(raw.framing, framing));
      await window.saveDocument({ ...snapshot.document, updatedAtIso: new Date().toISOString(),
        stageView: { transform: selected.transform } });
    }
    await state.flush();
  }
  checkIsolation(ctx);
  return verifySaved({ ...ctx, restart });
}

const registryFile = "character-registry.json";
const hashSlot = data => files(data).filter(name => name.startsWith("slots/"))
  .map(name => [name, digest(readFileSync(regular(join(data, name))))]);
async function rejects(run, reason) {
  let rejected = false;
  try { await run(); } catch (error) { rejected = reason.test(error.message); }
  check(rejected);
}

export async function registryTrial({ api, run, data, initial, plan }) {
  const slotBytes = hashSlot(data);
  const a = api.createCharacterRegistry(data), b = api.createCharacterRegistry(data);
  const before = await a.read();
  const original = initial.get(registryFile);
  const readRegistry = () => readFileSync(regular(join(data, registryFile)));
  check(readRegistry().equals(original));
  const dir = join(run, "dummy"), moved = join(run, "moved");
  for (const path of [dir, moved]) {
    mkdirSync(path);
    writeFileSync(join(regular(path, true), "fixture"), "test", { flag: "wx" });
  }
  const edit = async (target, action) => target.edit({ expectedRevision: (await target.read()).revision, ...action });
  const characterId = await a.edit({ action: "addCharacter", name: "Test" });
  const backup = join(data, registryFile + ".v2.bak");
  check(readFileSync(regular(backup)).equals(original));
  const registered = { characterId, directoryPath: dir, packageId: "test", modelName: "One" };
  const first = await a.register(registered);
  const second = await b.register({ ...registered, kind: "3d" });
  check(first.modelId !== second.modelId && (await a.register(registered)).modelId === first.modelId);
  const stale = (await a.read()).revision;
  await edit(b, { action: "renameCharacter", characterId, name: "New" });
  await rejects(() => a.edit({ action: "renameCharacter", characterId, expectedRevision: stale, name: "Stale" }), /Reload/);
  const modelId = first.modelId;
  await edit(a, { action: "renameModel", modelId, name: "Two" });
  const move = { action: "relocate", modelId, kind: "2d", directoryPath: moved, packageId: "test" };
  const remove = { action: "removeCharacter", characterId };
  const lease = await b.acquireUse("2d", dir);
  const locked = readRegistry();
  try {
    await rejects(() => edit(a, move), /使用中/);
    await rejects(() => edit(a, remove), /使用中/);
    check(readRegistry().equals(locked));
  } finally { lease.release(); }
  await rejects(() => edit(a, { ...move, packageId: "different" }), /別のモデル/);
  check(readRegistry().equals(locked));
  await edit(a, move);
  const repaired = await b.read();
  check(repaired.characters.find(c => c.characterId === characterId)?.name === "New" &&
    same(repaired.models.find(m => m.modelId === modelId), { ...first, name: "Two", directoryPath: moved }));
  await edit(b, remove);
  const reopened = api.createCharacterRegistry(data);
  check(await reopened.registerLegacy({ ...registered, directoryPath: moved }) === null);
  const after = await reopened.read();
  check(same(before.characters, after.characters) && same(before.models, after.models) &&
    after.retired.length === 3 && readFileSync(regular(backup)).equals(original));
  const expected = JSON.parse(original);
  const actual = JSON.parse(readRegistry());
  check(same(actual, { ...expected, version: 3, revision: expected.revision + 7,
    models: expected.models.map(model => ({ ...model, editedAt: 1 })),
    retired: [first, { ...first, directoryPath: moved }, second].map(({ kind, modelId, directoryPath, packageId }) =>
      ({ kind, modelId, directoryPath, packageId })) }));
  for (const path of [dir, moved]) check(readFileSync(regular(join(path, "fixture")), "utf8") === "test");
  check(same(slotBytes, hashSlot(data)) && same(readPlan(approved()), plan));
  return { revisions: after.revision - before.revision, preserved: slotBytes.length, retired: after.retired.length };
}

// Use an independent dummy v1 registry so no pre-existing model path is touched.
async function legacyTrial({ api, run }) {
  const data = join(run, "legacy");
  mkdirSync(data);
  const registry = api.createCharacterRegistry(data);
  const input = { directoryPath: join(run, "dummy"), packageId: "legacy", modelName: "Test" };
  const { characterId, modelId } = await registry.register(input);
  const file = regular(join(data, registryFile));
  const backup = file + ".v1.bak";
  const original = readFileSync(file);
  check(JSON.parse(original).version === 1);
  const remove = { action: "removeCharacter", characterId, expectedRevision: 1 };
  writeFileSync(backup, "damaged", { flag: "wx" });
  await rejects(() => registry.edit(remove), /backup/);
  check(readFileSync(file).equals(original) && readFileSync(backup, "utf8") === "damaged");
  writeFileSync(regular(backup), original);
  const corrupt = Buffer.from(JSON.stringify({ version: 1, characters: [], models: [], revision: 1 }));
  writeFileSync(file, corrupt);
  await rejects(() => registry.edit(remove), /invalid|unsupported/i);
  check(readFileSync(file).equals(corrupt));
  writeFileSync(file, original);
  const use = await registry.acquireUse("2d", input.directoryPath);
  let stopped = 0;
  try {
    await rejects(() => registry.edit(remove), /使用中/);
    await registry.edit(remove, { use, modelId, async stop() { stopped++; use.release(); } });
  } finally { if (!stopped) use.release(); }
  const reopened = api.createCharacterRegistry(data);
  check(stopped === 1 && await reopened.registerLegacy(input) === null);
  const empty = await reopened.read();
  check(!empty.characters.length && !empty.models.length && readFileSync(regular(backup)).equals(original));
  const next = await reopened.register(input);
  check(next.modelId !== modelId && next.characterId !== characterId && (await registry.read()).models.length === 1);
  return { stopped, retired: empty.retired.length, registered: 1 };
}

export function savedMappings({ initial, api, plan }) {
  const documents = [...initial].filter(([name]) => name.includes("/model-mapping-profiles/")).map(([, bytes]) => {
    const result = api.parseModelMappingProfileDocument(JSON.parse(bytes));
    check(result.ok && !result.warningMessages.length && result.profile.exportIdentity.packageId === plan.trackingHost.model.packageId);
    return result.profile;
  });
  const summarize = docs => {
    const slots = docs.flatMap(d => d.slots);
    return { documents: docs.length, slots: slots.length, assigned: slots.filter(s => s.target).length,
      enabled: slots.filter(s => s.enabled).length };
  };
  return { all: summarize(documents), tracking: summarize(documents.filter(d => d.exportIdentity.packageRevision === 2242)),
    partner: summarize(documents.filter(d => d.exportIdentity.packageRevision === 844)) };
}

if (import.meta.main) {
  let phase = "fixture";
  try {
    const ctx = await fixture();
    phase = "mappings";
    const mappings = savedMappings(ctx);
    phase = "initial";
    const initial = await cycle(ctx, false);
    phase = "restart";
    const restart = await cycle(ctx, true);
    phase = "registry";
    const changes = await registryTrial(ctx);
    phase = "legacy";
    const legacy = await legacyTrial(ctx);
    console.log(JSON.stringify({ initial, restart, changes, mappings, legacy }));
  } catch {
    console.error("Isolated storage exercise failed (" + phase + ")");
    process.exitCode = 1;
  }
}
