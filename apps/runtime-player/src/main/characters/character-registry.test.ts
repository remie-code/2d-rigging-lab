import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, open, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCharacterRegistry, type CharacterRegistry } from "./character-registry";

let root: string;
let userData: string;
let filePath: string;
let registry: CharacterRegistry;
const children: ChildProcess[] = [];

function model(name: string) {
  return { directoryPath: path.join(root, name), modelName: name, packageId: "package" };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "character-registry-"));
  userData = path.join(root, "data");
  filePath = path.join(userData, "character-registry.json");
  registry = createCharacterRegistry(userData);
  await mkdir(model("A").directoryPath);
  await mkdir(model("B").directoryPath);
});

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
  await rm(root, { recursive: true, force: true });
});

it("reuses an export across stages, links and re-exports without committing a new revision", async () => {
  const other = createCharacterRegistry(userData);
  expect(await other.read()).toEqual({ revision: 0, characters: [], models: [] });
  const original = await registry.register(model("A"));
  const alias = path.join(root, "alias");
  await symlink(model("A").directoryPath, alias, "junction");
  await writeFile(path.join(alias, "fake-export.json"), "new revision");
  expect(await other.register({
    ...model("A"), directoryPath: alias, modelName: "Re-export", characterName: "New name"
  })).toEqual(original);
  expect(original.directoryPath).toBe(await realpath(model("A").directoryPath));
  expect(await other.read()).toEqual({
    revision: 1, characters: [{ characterId: original.characterId, name: "A" }], models: [original]
  });
  expect((await readdir(userData)).sort()).toEqual(["character-registry.json", "character-registry.json.lock"]);
});

it("separates folders and package IDs and never silently changes a model's character", async () => {
  const first = await registry.register({ ...model("A"), characterName: "Actor" });
  const second = await registry.register({ ...model("B"), characterId: first.characterId });
  const replacement = await registry.register({ ...model("A"), packageId: "different" });
  expect(new Set([first.modelId, second.modelId, replacement.modelId]).size).toBe(3);
  expect(second.characterId).toBe(first.characterId);
  expect(replacement.characterId).not.toBe(first.characterId);
  await expect(registry.register({ ...model("A"), characterId: replacement.characterId }))
    .rejects.toThrow(/another character/);
  await expect(registry.register({ ...model("B"), packageId: "other", characterId: "unknown" }))
    .rejects.toThrow(/Unknown/);
  expect(await registry.read()).toEqual({
    revision: 3,
    characters: [{ characterId: first.characterId, name: "Actor" }, { characterId: replacement.characterId, name: "A" }],
    models: [first, second, replacement]
  });
});

it("merges an unrelated registration and detects stale edits even after a name returns to its old value", async () => {
  const { characterId } = await registry.register(model("A"));
  const other = createCharacterRegistry(userData);
  await other.register(model("B"));
  await registry.renameCharacter({ characterId, expectedRevision: 1, name: "changed" });
  await registry.renameCharacter({ characterId, expectedRevision: 3, name: "A" });
  await expect(other.renameCharacter({ characterId, expectedRevision: 2, name: "stale" }))
    .rejects.toThrow(/Reload/);
  expect(await other.read()).toMatchObject({ revision: 4, characters: [{ name: "A" }, { name: "B" }] });
});

it.each([
  ["broken JSON", "{"],
  ["truncated file", ""],
  ["unknown version", '{"version":3,"revision":2}'],
  ["invalid document", '{"version":1,"revision":3}'],
  ["invalid UTF-8", Buffer.from([0xff])]
] as const)("refuses to overwrite a registry containing %s", async (_, contents) => {
  await registry.register(model("A"));
  await writeFile(filePath, contents);
  await expect(registry.read()).rejects.toThrow();
  await expect(registry.register(model("B"))).rejects.toThrow();
  expect(await readFile(filePath)).toEqual(Buffer.from(contents));
});

it("refuses to restore duplicate models and broken character references", async () => {
  await registry.register(model("A"));
  const saved = JSON.parse(await readFile(filePath, "utf-8"));
  await writeFile(filePath, JSON.stringify({ ...saved, revision: 2, models: [...saved.models, ...saved.models] }));
  await expect(registry.read()).rejects.toThrow(/Duplicate/);
  await writeFile(filePath, JSON.stringify({ ...saved, characters: [] }));
  await expect(registry.register(model("B"))).rejects.toThrow(/unknown character/);
});

it("lets an earlier reader finish before replacing its snapshot on Windows", async () => {
  const { characterId } = await registry.register(model("A"));
  const old = await open(filePath, "r");
  const pending = registry.renameCharacter({ characterId, name: "new", expectedRevision: 1 });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(JSON.parse(await old.readFile("utf8"))).toMatchObject({ revision: 1, characters: [{ name: "A" }] });
  } finally {
    await old.close();
  }
  await pending;
  expect(await registry.read()).toMatchObject({ revision: 2, characters: [{ name: "new" }] });
});

it("keeps a bounded file set after many updates", async () => {
  const { characterId } = await registry.register(model("A"));
  for (let expectedRevision = 1; expectedRevision <= 50; expectedRevision++) {
    await registry.renameCharacter({ characterId, name: String(expectedRevision), expectedRevision });
  }
  expect((await readdir(userData)).sort()).toEqual(["character-registry.json", "character-registry.json.lock"]);
  expect(await registry.read()).toMatchObject({ revision: 51, characters: [{ name: "50" }] });
});

function startWriter(input: object, phase: "before" | "after" | "failure" | "reading") {
  const child = fork(
    new URL("./registry-writer.fixture.mjs", import.meta.url),
    [userData, JSON.stringify(input), phase],
    { execArgv: ["--experimental-strip-types"] }
  );
  children.push(child);
  return child;
}

async function pausedWriter(input: object, phase: "before" | "after" = "before") {
  const child = startWriter(input, phase);
  const [message] = await once(child, "message");
  expect(message).toMatchObject({ paused: phase });
  return {
    source: message.source as string,
    async resume() {
      const reply = once(child, "message");
      child.send("resume");
      return (await reply)[0];
    },
    async crash() {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
  };
}

describe("first 3D registration", () => {
  const threeD = () => ({ ...model("A"), kind: "3d" as const });
  const backup = () => filePath + ".v1.bak";

  it("keeps v1 until migration and preserves the exact pre-migration bytes across later writes", async () => {
    const old = await registry.register(model("A"));
    await registry.renameCharacter({ characterId: old.characterId, name: "役者", expectedRevision: 1 });
    const saved = JSON.parse(await readFile(filePath, "utf8"));
    expect(saved.version).toBe(1);
    expect(saved.models[0]).not.toHaveProperty("kind");
    const original = Buffer.from(JSON.stringify(saved, null, 2) + "\r\n");
    await writeFile(filePath, original);
    expect((await registry.read()).models).toEqual([{ ...old, kind: "2d" }]);
    await expect(registry.register({ ...threeD(), characterId: "missing" })).rejects.toThrow(/Unknown/);
    expect(await readFile(filePath)).toEqual(original);
    await expect(readFile(backup())).rejects.toMatchObject({ code: "ENOENT" });

    const added = await registry.register({ ...threeD(), characterId: old.characterId });
    expect(added.modelId).not.toBe(old.modelId);
    expect(added.kind).toBe("3d");
    expect(await readFile(backup())).toEqual(original);
    const restarted = createCharacterRegistry(userData);
    await expect(restarted.renameCharacter({ characterId: old.characterId, name: "stale", expectedRevision: 1 }))
      .rejects.toThrow(/Reload/);
    const next = await restarted.register(model("B"));
    expect(JSON.parse(await readFile(filePath, "utf8"))).toMatchObject({
      version: 2, revision: 4, models: [{ ...old, kind: "2d" }, added, { ...next, kind: "2d" }]
    });
    expect(await readFile(backup())).toEqual(original);
  });

  it("resumes a migration only with an identical backup", async () => {
    await registry.register(model("A"));
    const original = await readFile(filePath);
    await writeFile(backup(), "other data");
    await expect(registry.register(threeD())).rejects.toThrow();
    expect(await readFile(filePath)).toEqual(original);
    expect(await readFile(backup(), "utf8")).toBe("other data");
    await writeFile(backup(), original);
    await registry.register(threeD());
    expect(await readFile(backup())).toEqual(original);
    expect((await registry.read()).revision).toBe(2);
  });

  it("rejects a downgraded v2 registry instead of treating a 3D model as 2D", async () => {
    await registry.register(threeD());
    const saved = JSON.parse(await readFile(filePath, "utf8"));
    const downgraded = JSON.stringify({ ...saved, version: 1 });
    await writeFile(filePath, downgraded);
    await expect(registry.read()).rejects.toThrow();
    await expect(registry.register(model("B"))).rejects.toThrow();
    expect(await readFile(filePath, "utf8")).toBe(downgraded);
  });

  it("keeps the original and its backup on failed migration and retries without losing 2D IDs", async () => {
    const old = await registry.register(model("A"));
    const original = await readFile(filePath);
    const child = startWriter(threeD(), "failure");
    const [message] = await once(child, "message");
    expect(message.error).toMatch(/Failed to replace/);
    expect(await readFile(filePath)).toEqual(original);
    expect(await readFile(backup())).toEqual(original);
    const added = await registry.register(threeD());
    expect(await registry.read()).toMatchObject({ revision: 2, models: [old, added] });
    expect(await readFile(backup())).toEqual(original);
  });

  it("rejects missing and unknown v2 kinds and duplicate locations even under a distinct UUID", async () => {
    await registry.register(threeD());
    const saved = JSON.parse(await readFile(filePath, "utf8"));
    expect(saved.version).toBe(2);
    await expect(readFile(backup())).rejects.toMatchObject({ code: "ENOENT" });
    const [entry] = saved.models;
    for (const models of [
      [{ ...entry, kind: undefined }], [{ ...entry, kind: "other" }], [entry, { ...entry, modelId: "another" }]
    ]) {
      const broken = JSON.stringify({ ...saved, revision: 2, models });
      await writeFile(filePath, broken);
      await expect(registry.read()).rejects.toThrow();
      await expect(registry.register(model("B"))).rejects.toThrow();
      expect(await readFile(filePath, "utf8")).toBe(broken);
    }
  });

  it("serializes migration across processes, reuses the winner and refuses another character", async () => {
    const first = await registry.register(model("A"));
    const other = await registry.register(model("B"));
    const original = await readFile(filePath);
    const input = { ...threeD(), characterId: first.characterId };
    const pending = await pausedWriter(input);
    const alias = path.join(root, "alias");
    await symlink(input.directoryPath, alias, "junction");
    const same = registry.register({ ...input, directoryPath: alias });
    const conflict = expect(registry.register({ ...input, characterId: other.characterId }))
      .rejects.toThrow(/another character/);
    expect(await readFile(filePath)).toEqual(original);
    const { result } = await pending.resume();
    expect(await same).toEqual(result);
    await conflict;
    expect(await readFile(backup())).toEqual(original);
    expect(await registry.read()).toMatchObject({ revision: 3, models: [first, other, result] });
    const differentFolder = await registry.register({ ...input, directoryPath: other.directoryPath });
    expect(differentFolder.modelId).not.toBe(result.modelId);
  });
});

describe("independent Player processes", () => {
  it("persists a thumbnail across a restart and rename, and allows the next owner to clear it", async () => {
    const characterId = await registry.edit({ action: "addCharacter", name: "Alice" });
    const thumbnail = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    await registry.edit({ action: "setThumbnail", characterId, expectedRevision: 1, thumbnail });
    const next = createCharacterRegistry(userData);
    expect((await next.read()).characters).toEqual([{ characterId, name: "Alice", thumbnail }]);
    await next.renameCharacter({ characterId, name: "Bob", expectedRevision: 2 });
    expect((await registry.read()).characters).toEqual([{ characterId, name: "Bob", thumbnail }]);
    await next.edit({ action: "setThumbnail", characterId, expectedRevision: 3, thumbnail: null });
    expect((await createCharacterRegistry(userData).read()).characters).toEqual([{ characterId, name: "Bob" }]);
  });
  it.each(["2d", "3d"] as const)("rejects stale character removal after a peer adds another %s model", async kind => {
    const { characterId } = await registry.register({ ...model("A"), kind });
    await createCharacterRegistry(userData).register({ ...model("B"), kind, characterId });
    await expect(registry.edit({ action: "removeCharacter", characterId, expectedRevision: 1 })).rejects.toThrow("更新");
    expect((await registry.read()).models).toHaveLength(2);
  });

  it("checks one location only once when removing multiple package IDs owned by this Stage", async () => {
    const { characterId, modelId } = await registry.register(model("A"));
    await registry.register({ ...model("A"), characterId, packageId: "other" });
    const use = await registry.acquireUse("2d", model("A").directoryPath);
    try {
      await registry.edit({ action: "removeCharacter", characterId, expectedRevision: 2 },
        { use, modelId, async stop() { use.release(); } });
      expect((await registry.read()).models).toHaveLength(0);
    } finally {
      use.release();
    }
  });

  it("suppresses a retired package and an unverified path but permits a previously verified other package", async () => {
    const { modelId } = await registry.register(model("A"));
    await registry.edit({ action: "removeModel", modelId, expectedRevision: 1 });
    const other = { ...model("A"), packageId: "separate" };
    expect(await registry.registerLegacy(model("A"))).toBeNull();
    expect(await registry.registerLegacy(other, null)).toBeNull();
    expect(await registry.registerLegacy(other, other.packageId)).toMatchObject({ packageId: other.packageId });
  });
  it("blocks relocation and removal across processes until even a crashed reader is gone", async () => {
    const { modelId } = await registry.register(model("A"));
    const child = startWriter(model("A"), "reading");
    expect((await once(child, "message"))[0]).toEqual({ paused: "reading" });
    const move = { action: "relocate" as const, kind: "2d" as const, modelId,
      directoryPath: model("B").directoryPath, packageId: "package", expectedRevision: 1 };
    await expect(registry.edit(move)).rejects.toThrow("使用中");
    await expect(registry.edit({ action: "removeModel", modelId, expectedRevision: 1 })).rejects.toThrow("使用中");
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
    await registry.edit(move);
    expect((await registry.read()).models[0]).toMatchObject({ modelId, directoryPath: await realpath(move.directoryPath) });
    expect(await registry.registerLegacy(model("A"))).toBeNull();
  });

  it("supports empty registries and backs up v2 exactly before the first v3 edit", async () => {
    const first = await registry.register({ ...model("A"), kind: "3d" });
    const original = await readFile(filePath);
    const backup = filePath + ".v2.bak";
    await writeFile(backup, "different");
    const operation = { action: "renameModel" as const, modelId: first.modelId, expectedRevision: 1, name: "衣装" };
    await expect(registry.edit(operation)).rejects.toThrow("backup");
    expect(await readFile(filePath)).toEqual(original);
    await writeFile(backup, original);
    await registry.edit(operation);
    await expect(registry.edit(operation)).rejects.toThrow("更新");
    await registry.edit({ action: "removeCharacter", characterId: first.characterId, expectedRevision: 2 });
    expect(await registry.read()).toMatchObject({ characters: [], models: [] });
    const id = await registry.edit({ action: "addCharacter", name: "人物" });
    expect(await registry.read()).toMatchObject({ characters: [{ characterId: id, name: "人物" }], models: [] });
    expect(await readFile(backup)).toEqual(original);
  });
  it("keeps readers on the committed snapshot while another writer waits for the owner", async () => {
    const first = await registry.register(model("A"));
    const pending = await pausedWriter(model("B"));
    const staged = await readFile(pending.source);
    const waiting = registry.register({ ...model("A"), packageId: "second" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await registry.read()).toMatchObject({ revision: 1, models: [first] });
    expect(await readFile(pending.source)).toEqual(staged);
    const { result } = await pending.resume();
    expect(result).toMatchObject({ name: "B" });
    const added = await waiting;
    expect(await registry.read()).toMatchObject({ revision: 3, models: [first, result, added] });
  });

  it("uses the winner's IDs when two writers register the same export", async () => {
    const pending = await pausedWriter(model("A"));
    const waiting = registry.register(model("A"));
    expect(await registry.read()).toMatchObject({ revision: 0, models: [] });
    const { result } = await pending.resume();
    expect(await waiting).toEqual(result);
    expect(await registry.read()).toMatchObject({ revision: 1, models: [result] });
  });

  it("rejects a racing rename after the owner commits", async () => {
    const { characterId } = await registry.register(model("A"));
    const pending = await pausedWriter({ characterId, name: "new", expectedRevision: 1 });
    const waiting = expect(registry.renameCharacter({ characterId, name: "stale", expectedRevision: 1 }))
      .rejects.toThrow(/Reload/);
    const { result } = await pending.resume();
    await waiting;
    expect(await registry.read()).toMatchObject({ revision: 2, characters: [result] });
  });

  it.each(["before", "after"] as const)("recovers following a crash %s publication", async (phase) => {
    const pending = await pausedWriter(model("A"), phase);
    await pending.crash();
    const restarted = createCharacterRegistry(userData);
    expect((await restarted.read()).revision).toBe(phase === "before" ? 0 : 1);
    await restarted.register(model("B"));
    await restarted.register(model("A"));
    const snapshot = await restarted.read();
    expect(snapshot.revision).toBe(2);
    expect(snapshot.models.map((entry) => entry.name).sort()).toEqual(["A", "B"]);
    expect((await readdir(userData)).sort()).toEqual(["character-registry.json", "character-registry.json.lock"]);
  });

  it("times out without stealing a live lock or altering the committed snapshot", async () => {
    const first = await registry.register(model("A"));
    const pending = await pausedWriter(model("B"));
    await expect(registry.register(model("B"))).rejects.toThrow(/busy/);
    expect(await registry.read()).toMatchObject({ revision: 1, models: [first] });
    const { result } = await pending.resume();
    expect(await registry.read()).toMatchObject({ revision: 2, models: [first, result] });
  }, 10000);

  it("leaves the old snapshot intact on failed replacement and releases the lock for retry", async () => {
    const first = await registry.register(model("A"));
    const child = startWriter(model("B"), "failure");
    const [message] = await once(child, "message");
    expect(message.error).toMatch(/Failed to replace/);
    expect((await readdir(userData)).sort()).toEqual(["character-registry.json", "character-registry.json.lock"]);
    expect(await registry.read()).toMatchObject({ revision: 1, models: [first] });
    await registry.register(model("B"));
    expect((await registry.read()).revision).toBe(2);
  });
});
