import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

export type RegisteredCharacter = {
  readonly characterId: string;
  readonly name: string;
};

export type RegisteredModel = {
  readonly kind: "2d" | "3d";
  readonly modelId: string;
  readonly characterId: string;
  readonly name: string;
  readonly directoryPath: string;
  readonly packageId: string;
};

export type CharacterRegistrySnapshot = {
  readonly revision: number;
  readonly characters: readonly RegisteredCharacter[];
  readonly models: readonly RegisteredModel[];
};

type Registration = {
  readonly kind?: RegisteredModel["kind"];
  readonly directoryPath: string;
  readonly packageId: string;
  readonly modelName: string;
  readonly characterId?: string;
  readonly characterName?: string;
};

type Rename = {
  readonly characterId: string;
  readonly name: string;
  readonly expectedRevision: number;
};

type Registry = CharacterRegistrySnapshot & {
  readonly version: 1 | 2;
  readonly lastEdited: ReadonlyMap<string, number>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
}

function parseCharacter(value: unknown): RegisteredCharacter {
  if (!isRecord(value) || !isText(value.characterId) || !isText(value.name)) {
    throw new Error("Invalid registered character.");
  }
  return { characterId: value.characterId, name: value.name };
}

export function isStage3dPackageId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

function parseModel(value: unknown, version: 1 | 2): RegisteredModel {
  if (
    !isRecord(value) || !isText(value.modelId) || !isText(value.characterId) ||
    !isText(value.name) || !isText(value.directoryPath) || !path.isAbsolute(value.directoryPath) ||
    !isText(value.packageId)
  ) {
    throw new Error("Invalid registered model.");
  }
  const { modelId, characterId, name, directoryPath, packageId } = value;
  if (version === 1 && "kind" in value) throw new Error("Unexpected model kind in v1 registry.");
  const kind = version === 1 ? "2d" : value.kind;
  if (kind !== "2d" && kind !== "3d") throw new Error("Invalid registered model kind.");
  if (kind === "3d" && !isStage3dPackageId(packageId)) throw new Error("Invalid 3D package ID.");
  return { kind, modelId, characterId, name, directoryPath, packageId };
}

function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function parseRegistry(value: unknown): Registry {
  if (
    !isRecord(value) || (value.version !== 1 && value.version !== 2) || !isRevision(value.revision) ||
    !Array.isArray(value.characters) || !Array.isArray(value.models) ||
    !value.models.length || value.revision < value.models.length
  ) {
    throw new Error("Unsupported or invalid character registry.");
  }
  const { version, revision } = value;
  const lastEdited = new Map<string, number>();
  const characters = value.characters.map((entry: unknown) => {
    const character = parseCharacter(entry);
    if (
      !isRecord(entry) || !isRevision(entry.editedAt) || entry.editedAt > revision ||
      lastEdited.has(character.characterId)
    ) {
      throw new Error("Invalid character registration.");
    }
    lastEdited.set(character.characterId, entry.editedAt);
    return character;
  });
  const modelIds = new Set<string>();
  const locations = new Set<string>();
  const models = value.models.map((entry: unknown) => {
    const model = parseModel(entry, version);
    const key = JSON.stringify([model.kind, model.directoryPath, model.packageId]);
    if (!lastEdited.has(model.characterId) || modelIds.has(model.modelId) || locations.has(key)) {
      throw new Error("Duplicate model or unknown character.");
    }
    modelIds.add(model.modelId);
    locations.add(key);
    return model;
  });
  return { version, revision, characters, models, lastEdited };
}

async function loadRegistry(file: string): Promise<Registry & { v1Bytes?: Buffer }> {
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return { version: 1, revision: 0, characters: [], models: [], lastEdited: new Map() };
    }
    throw error;
  }
  const state = parseRegistry(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  return state.version === 1 ? { ...state, v1Bytes: bytes } : state;
}

// A failed publication can leave the backup behind. Reuse it only if it
// contains the exact same snapshot, never overwrite or follow a link.
async function preserveV1(file: string, bytes: Buffer) {
  const backup = file + ".v1.bak";
  try {
    await writeFile(backup, bytes, { flag: "wx", flush: true });
  } catch (error) {
    if (!isRecord(error) || error.code !== "EEXIST") throw error;
    if (!(await lstat(backup)).isFile() || !(await readFile(backup)).equals(bytes)) {
      throw new Error("The existing character registry backup does not match the current v1 file.");
    }
  }
}

// SQLite owns the OS file lock. A writer never tries to infer ownership from
// timestamps or a PID. Closing the connection (including on crash) releases it.
// The lock database contains no user data. Readers open only the committed JSON.
async function acquireWriter(file: string) {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  for (let attempt = 0; attempt < 100; attempt++) {
    const db = new DatabaseSync(file);
    try {
      db.exec("BEGIN IMMEDIATE");
      return db;
    } catch (error) {
      db.close();
      if (!isRecord(error) || error.errcode !== 5) throw error; // SQLITE_BUSY
      await delay(20);
    }
  }
  throw new Error("Character registry is busy. Reload and retry.");
}

async function saveRegistry(file: string, state: Registry) {
  const contents = JSON.stringify({
    version: state.version,
    revision: state.revision,
    characters: state.characters.map((character) => ({
      ...character,
      editedAt: state.lastEdited.get(character.characterId)
    })),
    models: state.version === 1 ? state.models.map(({ kind: _, ...model }) => model) : state.models
  });
  // Only the lock holder touches this fixed staging path, including cleanup
  // after a crash. Never follow a leftover link when opening it for writing.
  const temporary = file + ".tmp";
  await unlink(temporary).catch((error: unknown) => {
    if (!isRecord(error) || error.code !== "ENOENT") throw error;
  });
  try {
    await writeFile(temporary, contents, { flag: "wx", flush: true });
    // Windows may deny replacement while an earlier read handle is open.
    // Keep the writer lock and the old file intact until replacement succeeds.
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(temporary, file);
        return;
      } catch (error) {
        if (attempt >= 20 || !isRecord(error) ||
            (error.code !== "EPERM" && error.code !== "EBUSY" && error.code !== "EACCES")) {
          throw error;
        }
        await delay(20);
      }
    }
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export function createCharacterRegistry(defaultUserDataPath: string) {
  const file = path.join(defaultUserDataPath, "character-registry.json");

  async function read(): Promise<CharacterRegistrySnapshot> {
    const { revision, characters, models } = await loadRegistry(file);
    return { revision, characters, models };
  }

  async function update<T>(
    prepare: (state: Registry) => { result: T; next?: Registry }
  ): Promise<T> {
    await mkdir(defaultUserDataPath, { recursive: true });
    const writer = await acquireWriter(file + ".lock");
    try {
      const current = await loadRegistry(file);
      const { result, next } = prepare(current);
      if (next) {
        if (!isRevision(next.revision)) throw new Error("Character registry revision overflow.");
        if (current.v1Bytes && next.version === 2) await preserveV1(file, current.v1Bytes);
        await saveRegistry(file, next);
      }
      return result;
    } finally {
      writer.close();
    }
  }

  async function register(input: Registration): Promise<RegisteredModel> {
    const { kind = "2d", packageId, modelName, characterId, characterName } = input;
    const directoryPath = await realpath(input.directoryPath);
    if (!(await stat(directoryPath)).isDirectory()) throw new Error("Expected a model directory.");
    return update((state) => {
      const existing = state.models.find((model) =>
        model.kind === kind && model.directoryPath === directoryPath && model.packageId === packageId
      );
      if (existing) {
        if (characterId !== undefined && existing.characterId !== characterId) {
          throw new Error("This model is already registered to another character.");
        }
        return { result: existing };
      }
      if (characterId !== undefined && !state.lastEdited.has(characterId)) {
        throw new Error("Unknown character. Reload the registry.");
      }
      const id = characterId ?? randomUUID();
      const character = characterId === undefined
        ? parseCharacter({ characterId: id, name: characterName ?? modelName })
        : null;
      const model = parseModel({
        kind, modelId: randomUUID(), characterId: id, name: modelName, directoryPath, packageId
      }, 2);
      const revision = state.revision + 1;
      return {
        result: model,
        next: {
          version: kind === "3d" ? 2 : state.version,
          revision,
          characters: character ? [...state.characters, character] : state.characters,
          models: [...state.models, model],
          lastEdited: character ? new Map(state.lastEdited).set(id, revision) : state.lastEdited
        }
      };
    });
  }

  async function renameCharacter({ characterId, name, expectedRevision }: Rename): Promise<RegisteredCharacter> {
    return update((state) => {
      const edited = state.lastEdited.get(characterId);
      if (edited === undefined || !Number.isSafeInteger(expectedRevision) ||
          expectedRevision < edited || expectedRevision > state.revision) {
        throw new Error("Character changed. Reload the registry.");
      }
      const character = parseCharacter({ characterId, name });
      const revision = state.revision + 1;
      return {
        result: character,
        next: {
          version: state.version,
          revision,
          characters: state.characters.map((entry) => entry.characterId === characterId ? character : entry),
          models: state.models,
          lastEdited: new Map(state.lastEdited).set(characterId, revision)
        }
      };
    });
  }

  return { read, register, renameCharacter };
}

export type CharacterRegistry = ReturnType<typeof createCharacterRegistry>;
