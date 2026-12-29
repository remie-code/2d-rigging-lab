import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCharacterRegistry } from "../../characters/character-registry";
import { readStage3dManifest, registerStage3dModel, resolveStage3dModel } from "./stage3d-manifest";

// Simulate file symlinks without requiring Windows Developer Mode. Directory
// aliases in the positive case below use an actual junction.
const redirects = new Map<string, string>();
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return {
    ...fs,
    realpath: (file: string) => fs.realpath(redirects.get(file) ?? file)
  };
});

const fixture = new URL("../../../../../../packages/stage3d-format/Tests~/valid.stage3d.json", import.meta.url);
const valid = JSON.parse(await readFile(fixture, "utf8"));
let root: string;
let directory: string;
let manifest: string;
let bundle: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "stage3d-manifest-")));
  directory = path.join(root, "モデル A");
  manifest = path.join(directory, "model.stage3d.json");
  bundle = path.join(directory, "avatar.bundle");
  await mkdir(directory);
  await writeFile(manifest, JSON.stringify(valid));
  await writeFile(bundle, "");
});

afterEach(async () => {
  redirects.clear();
  await rm(root, { recursive: true, force: true });
});

it("reads the shared C# format fixture and registers a canonical path and independent Stage UUID", async () => {
  expect(valid).toMatchObject({ schemaVersion: 1, motion: { version: 1 } });
  const registry = createCharacterRegistry(path.join(root, "data"));
  const alias = path.join(root, "alias");
  await symlink(directory, alias, "junction");
  const chosen = path.join(alias, path.basename(manifest));
  const expected = {
    directoryPath: directory, manifestPath: manifest, packageId: valid.modelId,
    modelName: valid.displayName, sha256: valid.sha256
  };
  expect(await readStage3dManifest(chosen)).toEqual(expected);
  const model = await registerStage3dModel(registry, chosen, { characterName: "Actor" });
  expect(model).toMatchObject({ kind: "3d", directoryPath: directory, packageId: valid.modelId });
  expect(model.modelId).not.toBe(valid.modelId);
  expect(await resolveStage3dModel(model)).toEqual(expected);
  expect((await registry.read()).characters).toEqual([{ name: "Actor", characterId: model.characterId }]);
});

const fingers = ["L", "R"].flatMap(side =>
  ["Thumb", "Index", "Middle", "Ring", "Little"].flatMap(name =>
    [1, 2, 3].map(index => ({ role: name + index + "." + side, path: side + "/" + name + index }))
  )
);

const sleeves = ["L", "R"].flatMap(side =>
  ["Sleeve", "SleeveEnd"].map(role => ({ role: role + "." + side, path: side + "/" + role }))
);

it("accepts optional sleeve bindings independently of finger bindings", async () => {
  const original = await readStage3dManifest(manifest);
  for (const bindings of [{ sleeves }, { fingers, sleeves }]) {
    await writeFile(manifest, JSON.stringify({ ...valid, ...bindings }));
    expect(await readStage3dManifest(manifest)).toEqual(original);
  }
});

it("accepts legacy packages and optional finger bindings without changing registration data", async () => {
  expect(valid).not.toHaveProperty("fingers");
  const original = await readStage3dManifest(manifest);
  await writeFile(manifest, JSON.stringify({ ...valid, fingers }));
  expect(await readStage3dManifest(manifest)).toEqual(original);
});

it("uses the secondary joint count and face + ink shapes for motion v2", async () => {
  const swing = { role: "Bob", parent: "Head" };
  const v2 = {
    ...valid,
    motion: { version: 2, body: valid.motion.body, face: valid.motion.face, swings: [swing] },
    bones: valid.bones.slice(0, 16),
    renderers: [...valid.renderers, { role: "Ink", path: "Ink" }],
    shapes: Array.from({ length: 19 }, (_, i) => ({ role: "test" + i, renderer: "Portrait", name: "s" + i }))
  };
  await writeFile(manifest, JSON.stringify(v2));
  expect((await readStage3dManifest(manifest)).packageId).toBe(valid.modelId);
  await writeFile(manifest, JSON.stringify({ ...v2, bones: valid.bones }));
  await expect(readStage3dManifest(manifest)).rejects.toThrow(/bindings/i);
  await writeFile(manifest, JSON.stringify({ ...v2, motion: { ...v2.motion, swings: [null] } }));
  await expect(readStage3dManifest(manifest)).rejects.toThrow(/motion/i);
});

it.each([
  ["missing motion (Wave 1)", undefined],
  ["null motion", null],
  ["scalar motion", 1],
  ["array motion", [valid.motion]],
  ["missing version", { ...valid.motion, version: undefined }],
  ["string version", { ...valid.motion, version: "1" }],
  ["unsupported version", { ...valid.motion, version: 2 }]
] as const)("rejects %s before registration even with schemaVersion 1 and a valid bundle", async (_, motion) => {
  const registry = createCharacterRegistry(path.join(root, "data"));
  await writeFile(manifest, JSON.stringify({ ...valid, motion }));
  await expect(registerStage3dModel(registry, manifest)).rejects.toThrow(/motion/i);
  expect(await registry.read()).toEqual({ revision: 0, characters: [], models: [] });
});

it("rechecks motion on selection even when the model ID and bundle hash are unchanged", async () => {
  const registry = createCharacterRegistry(path.join(root, "data"));
  const registered = await registerStage3dModel(registry, manifest);
  const original = await resolveStage3dModel(registered);
  await writeFile(manifest, JSON.stringify({ ...valid, motion: { ...valid.motion, version: 2 } }));
  await expect(resolveStage3dModel(registered)).rejects.toThrow(/motion/i);
  await expect(registerStage3dModel(registry, manifest)).rejects.toThrow(/motion/i);
  await writeFile(manifest, JSON.stringify(valid));
  expect(await resolveStage3dModel(registered)).toEqual(original);
  expect(await registerStage3dModel(registry, manifest)).toEqual(registered);
  expect(await registry.read()).toMatchObject({ revision: 1, models: [registered] });
});

it("checks every load, reuses a re-export and requires an explicit new registration for a changed ID", async () => {
  const registry = createCharacterRegistry(path.join(root, "data"));
  const first = await registerStage3dModel(registry, manifest);
  const bytes = Buffer.from([0, 255, 42]);
  await writeFile(bundle, bytes);
  await expect(resolveStage3dModel(first)).rejects.toThrow(/hash|sha/i);
  await expect(registerStage3dModel(registry, manifest)).rejects.toThrow(/hash|sha/i);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await writeFile(manifest, JSON.stringify({ ...valid, sha256 }));
  expect(await registerStage3dModel(registry, manifest)).toEqual(first);
  expect(await resolveStage3dModel(first)).toMatchObject({ sha256 });
  expect((await registry.read()).revision).toBe(1);
  await writeFile(manifest, JSON.stringify({ ...valid, sha256, modelId: "different" }));
  await expect(resolveStage3dModel(first)).rejects.toThrow();
  const replacement = await registerStage3dModel(registry, manifest);
  expect(replacement.modelId).not.toBe(first.modelId);
  expect(replacement.packageId).toBe("different");
  expect((await registry.read()).models).toEqual([first, replacement]);
  await expect(resolveStage3dModel(first)).rejects.toThrow();
});

it.each([
  ["old proof format", { camera: undefined, bones: undefined, renderers: undefined, shapes: undefined }],
  ["schema", { schemaVersion: "1" }], ["empty ID", { modelId: " " }], ["name", { displayName: null }],
  ["ID punctuation", { modelId: "name/asset" }], ["long ID", { modelId: "a".repeat(129) }],
  ["control character", { displayName: "A\nB" }], ["padded name", { displayName: "A " }],
  ["Unity", { unityVersion: "2022.3.1f1" }], ["platform", { target: "Android" }],
  ["path traversal", { bundle: "../avatar.bundle" }], ["asset", { asset: "other" }],
  ["hash case", { sha256: valid.sha256.toUpperCase() }], ["short hash", { sha256: "0" }],
  ["camera height", { camera: { ...valid.camera, heightM: null } }],
  ["distance", { camera: { ...valid.camera, distanceM: 0 } }],
  ["projection", { camera: { ...valid.camera, verticalFovDeg: 180 } }],
  ["float overflow", { camera: { ...valid.camera, heightM: 1e40 } }],
  ["float underflow", { camera: { ...valid.camera, distanceM: 1e-50 } }],
  ["float precision", { camera: { ...valid.camera, verticalFovDeg: 179.999999 } }],
  ["null sleeves", { sleeves: null }],
  ["missing sleeve end", { sleeves: sleeves.slice(1) }],
  ["extra sleeve", { sleeves: [...sleeves, sleeves[0]] }],
  ["sleeve role", { sleeves: [{ path: "x" }, ...sleeves.slice(1)] }],
  ["sleeve path", { sleeves: [{ role: "Sleeve.L", path: " " }, ...sleeves.slice(1)] }],
  ["null fingers", { fingers: null }],
  ["missing finger", { fingers: fingers.slice(1) }],
  ["extra finger", { fingers: [...fingers, fingers[0]] }],
  ["finger role", { fingers: [{ path: "x" }, ...fingers.slice(1)] }],
  ["finger path", { fingers: [{ role: "Thumb1.L", path: " " }, ...fingers.slice(1)] }],
  ["missing bone", { bones: valid.bones.slice(1) }],
  ["extra renderer", { renderers: [...valid.renderers, valid.renderers[0]] }],
  ["missing shape", { shapes: valid.shapes.slice(1) }],
  ["bone path", { bones: [{ ...valid.bones[0], path: "" }, ...valid.bones.slice(1)] }],
  ["renderer role", { renderers: [{ path: "face" }, ...valid.renderers.slice(1)] }],
  ["shape binding", { shapes: [{ role: "Blink", name: "blink" }, ...valid.shapes.slice(1)] }]
] as const)("refuses invalid %s before updating the registry", async (_, change) => {
  const registry = createCharacterRegistry(path.join(root, "data"));
  await writeFile(manifest, JSON.stringify({ ...valid, ...change }));
  await expect(registerStage3dModel(registry, manifest)).rejects.toThrow();
  expect((await registry.read()).revision).toBe(0);
});

it("refuses malformed JSON, a BOM and invalid UTF-8 inside an otherwise valid name", async () => {
  await writeFile(manifest, "{");
  await expect(readStage3dManifest(manifest)).rejects.toThrow();
  await writeFile(manifest, "\uFEFF" + JSON.stringify(valid));
  await expect(readStage3dManifest(manifest)).rejects.toThrow();
  const bytes = Buffer.from(JSON.stringify({ ...valid, displayName: "bad-byte" }));
  bytes[bytes.indexOf("bad-byte")] = 255;
  await writeFile(manifest, bytes);
  await expect(readStage3dManifest(manifest)).rejects.toThrow();
});

it("rejects a previously registered directory redirected to another valid package with the same ID", async () => {
  const registry = createCharacterRegistry(path.join(root, "data"));
  const registered = await registerStage3dModel(registry, manifest);
  await expect(resolveStage3dModel({ ...registered, kind: "2d" })).rejects.toThrow();
  const replacement = path.join(root, "second");
  await mkdir(replacement);
  await writeFile(path.join(replacement, "model.stage3d.json"), JSON.stringify(valid));
  await writeFile(path.join(replacement, "avatar.bundle"), "");
  await rm(directory, { recursive: true });
  await symlink(replacement, directory, "junction");
  await expect(resolveStage3dModel(registered)).rejects.toThrow();
});

it("requires the exact manifest path and an adjacent regular bundle file", async () => {
  const other = path.join(directory, "other.json");
  await writeFile(other, JSON.stringify(valid));
  await expect(readStage3dManifest(other)).rejects.toThrow();
  await expect(readStage3dManifest(path.relative(process.cwd(), manifest))).rejects.toThrow();
  await rm(bundle);
  await expect(readStage3dManifest(manifest)).rejects.toThrow();
  await mkdir(bundle);
  await expect(readStage3dManifest(manifest)).rejects.toThrow();
});

it.each(["model.stage3d.json", "avatar.bundle"])("rejects %s resolving outside the package", async (name) => {
  const file = path.join(directory, name);
  const external = path.join(root, name);
  await writeFile(external, await readFile(file));
  redirects.set(file, external);
  await expect(readStage3dManifest(manifest)).rejects.toThrow();
});
