import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { readers } from "./audit.mjs";
import { checkDirectory, initialSource, installInitial, verifyRemie } from "./remie.mjs";

const api = await readers();
const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const revision = join(dirname(initialSource), "tests/2a550b55ec90411bb0f7a424b62e263d");
const manifest = "model.stage3d.json";
const bundle = "avatar.bundle";
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const skip = process.platform !== "win32" || !existsSync(initialSource) ? "requires Phase 3 W2 B local export" : false;

function sandbox(t) {
  execFileSync("git", ["check-ignore", "--quiet", "--", "local/Phase4/migration/probe"],
    { cwd: player, stdio: "ignore" });
  let root = player;
  checkDirectory(root);
  for (const name of ["local", "Phase4", "migration"]) {
    root = join(root, name);
    if (!existsSync(root)) mkdirSync(root);
    checkDirectory(root);
  }
  const run = mkdtempSync(join(root, "remie-"));
  checkDirectory(run);
  t.after(() => {
    checkDirectory(run);
    assert.equal(dirname(run), root);
    rmSync(run, { recursive: true });
  });
  return run;
}

test("initial installation is repeatable and refuses unrelated files and changed data", { skip }, async t => {
  const root = sandbox(t);
  const target = join(root, "output/remie");
  const install = () => installInitial(api, target);
  assert.equal(await install(), "installed");
  assert.equal(await install(), "unchanged");
  assert.deepEqual(readdirSync(dirname(target)), ["remie"]);
  const extra = join(target, "extra");
  writeFileSync(extra, "preserve");
  await assert.rejects(install);
  assert.equal(readFileSync(extra, "utf8"), "preserve");
  unlinkSync(extra);
  await t.test("refuse a hard-linked manifest", async subtest => {
    const link = join(root, "other");
    try {
      linkSync(join(target, manifest), link);
    } catch (error) {
      if (error.code === "EPERM") return subtest.skip("hard link creation denied");
      throw error;
    }
    await assert.rejects(install);
    unlinkSync(link);
  });
  appendFileSync(join(target, manifest), "\n");
  const changed = hash(join(target, manifest));
  await verifyRemie(api, target, false);
  await assert.rejects(install);
  assert.equal(hash(join(target, manifest)), changed);
});

test("same-directory update keeps the registered owner, UUID and view, but rejects another ID or bad Bundle",
  { skip: skip || (!existsSync(revision + "-revision.json") && "requires Phase 3 W2 B revision") }, async t => {
    const root = sandbox(t);
    const target = join(root, "remie");
    const file = join(target, manifest);
    const registry = () => api.createCharacterRegistry(join(root, "registry"));
    const views = () => api.createStageFramingStore(join(root, "slot"));
    await installInitial(api, target);
    const original = await api.registerStage3dModel(registry(), file);
    const owner = { characterId: original.characterId };
    const snapshot = await registry().read();
    const document = {
      selectedModelId: original.modelId, migration: { state: "complete" },
      framing: new Map([[original.modelId, { zoomScale: 1.75, pan: { x: -24, y: 50 },
        coordinateSpace: "stage-frame-center-v2" }]])
    };
    const slot = views();
    await slot.read();
    await slot.save(document);

    // W2 B saved the revision JSON separately. Only the matching Bundle is
    // taken from -corrupt, never that directory's intentionally damaged JSON.
    const next = join(root, "next");
    mkdirSync(next);
    copyFileSync(revision + "-revision.json", join(next, manifest));
    copyFileSync(revision + "-corrupt/avatar.bundle", join(next, bundle));
    const updated = await verifyRemie(api, next, false);
    assert.equal(hash(updated.manifestPath), "ad08e4c84187f3718f84f4166fef3976103059fad62017c7a4af883f58aecd07");
    assert.equal(updated.sha256, "be45b4887a49b9f44728bc11e4532bff5c2da568b8da0a514f0847e36106e512");
    assert.notEqual(updated.sha256, (await api.resolveStage3dModel(original)).sha256);
    renameSync(target, join(root, "previous"));
    renameSync(next, target);
    await assert.rejects(installInitial(api, target));
    assert.equal((await api.resolveStage3dModel(original)).sha256, updated.sha256);
    assert.deepEqual(await api.registerStage3dModel(registry(), file, owner), original);
    assert.deepEqual(await registry().read(), snapshot);
    assert.deepEqual(await views().read(), document);

    const revisionBytes = readFileSync(file);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(revisionBytes), modelId: "other-model" }));
    await assert.rejects(api.resolveStage3dModel(original), /no longer matches/);
    const other = await api.registerStage3dModel(registry(), file, owner);
    assert.notEqual(other.modelId, original.modelId);
    assert.equal((await views().read()).framing.has(other.modelId), false);
    writeFileSync(file, revisionBytes);
    appendFileSync(join(target, bundle), "damage");
    const beforeFailure = await registry().read();
    await assert.rejects(api.resolveStage3dModel(original), /SHA-256 mismatch/);
    await assert.rejects(api.registerStage3dModel(registry(), file, owner), /SHA-256 mismatch/);
    assert.deepEqual(await registry().read(), beforeFailure);
    assert.deepEqual(await views().read(), document);
  });
