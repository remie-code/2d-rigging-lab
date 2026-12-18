import { watchFile, unwatchFile } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

export type RegisteredCharacter = {
  readonly characterId: string;
  readonly name: string;
  readonly thumbnail?: string;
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
  readonly retired?: readonly Retired[];
  readonly characters: readonly RegisteredCharacter[];
  readonly models: readonly RegisteredModel[];
};

type Retired = Pick<RegisteredModel, "modelId" | "directoryPath" | "packageId" | "kind">;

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
  readonly version: 1 | 2 | 3;
  readonly modelEdits: ReadonlyMap<string, number>;
  readonly lastEdited: ReadonlyMap<string, number>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
}

function validThumbnail(value: unknown): value is string {
  return typeof value === "string" && value.length < 512 * 1024 &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value);
}

function parseCharacter(value: unknown): RegisteredCharacter {
  if (!isRecord(value) || !isText(value.characterId) || !isText(value.name)) {
    throw new Error("Invalid registered character.");
  }
  return { characterId: value.characterId, name: value.name,
    ...(validThumbnail(value.thumbnail) && { thumbnail: value.thumbnail }) };
}

export function isStage3dPackageId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
}

function parseModel(value: unknown, version: 1 | 2 | 3): RegisteredModel {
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
    !isRecord(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3) || !isRevision(value.revision) ||
    !Array.isArray(value.characters) || !Array.isArray(value.models) ||
    (value.version !== 3 && !value.models.length) || value.revision < value.models.length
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
  const modelEdits = new Map<string, number>();
  const locations = new Set<string>();
  const models = value.models.map((entry: unknown) => {
    const model = parseModel(entry, version);
    const key = JSON.stringify([model.kind, model.directoryPath, model.packageId]);
    if (!lastEdited.has(model.characterId) || modelEdits.has(model.modelId) || locations.has(key)) {
      throw new Error("Duplicate model or unknown character.");
    }
    const edited = version === 3 && isRecord(entry) ? entry.editedAt : 1;
    if (!isRevision(edited) || edited > revision) throw new Error("Invalid model revision.");
    modelEdits.set(model.modelId, edited);
    locations.add(key);
    return model;
  });
  if (version !== 3 && "retired" in value) throw new Error("Invalid registry version.");
  const retired = version === 3 ? value.retired : [];
  if (!Array.isArray(retired) || retired.some(entry => !isRecord(entry) ||
      !isText(entry.modelId) || !isText(entry.directoryPath) || !path.isAbsolute(entry.directoryPath) ||
      !isText(entry.packageId) || (entry.kind !== "2d" && entry.kind !== "3d"))) {
    throw new Error("Invalid retired registrations.");
  }
  return { version, revision, characters, models, lastEdited, modelEdits, retired };
}

async function loadRegistry(file: string): Promise<Registry & { originalBytes?: Buffer }> {
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") {
      return { version: 1, revision: 0, characters: [], models: [], lastEdited: new Map(), modelEdits: new Map() };
    }
    throw error;
  }
  const state = parseRegistry(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  return state.version !== 3 ? { ...state, originalBytes: bytes } : state;
}

// A failed publication can leave the backup behind. Reuse it only if it
// contains the exact same snapshot, never overwrite or follow a link.
async function preserveOriginal(file: string, version: number, bytes: Buffer) {
  const backup = file + ".v" + version + ".bak";
  try {
    await writeFile(backup, bytes, { flag: "wx", flush: true });
  } catch (error) {
    if (!isRecord(error) || error.code !== "EEXIST") throw error;
    if (!(await lstat(backup)).isFile() || !(await readFile(backup)).equals(bytes)) {
      throw new Error("The existing character registry backup does not match the current registry.");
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
    ...(state.version === 3 && { retired: state.retired ?? [] }),
    models: state.version === 3
      ? state.models.map(model => ({ ...model, editedAt: state.modelEdits.get(model.modelId) }))
      : state.version === 1 ? state.models.map(({ kind: _, ...model }) => model) : state.models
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

export type RegistryEdit =
  | { action: "addCharacter"; name: string }
  | ({ expectedRevision: number } & (
    | { action: "renameCharacter"; characterId: string; name: string }
    | { action: "setThumbnail"; characterId: string; thumbnail: string | null }
    | { action: "renameModel"; modelId: string; name: string }
    | { action: "relocate"; modelId: string; kind: RegisteredModel["kind"]; directoryPath: string; packageId: string }
    | { action: "removeCharacter"; characterId: string }
    | { action: "removeModel"; modelId: string }
  ));

export type ModelUse = { release(): void };
type Stop = { use: ModelUse; modelId: string; stop(): Promise<void> };

export class RegistryConflict extends Error {
  readonly reload: boolean;
  constructor(message: string, reload = false) {
    super(message);
    this.reload = reload;
  }
}

export function createCharacterRegistry(defaultUserDataPath: string) {
  const file = path.join(defaultUserDataPath, "character-registry.json");

  async function read(): Promise<CharacterRegistrySnapshot> {
    const { revision, characters, models, retired } = await loadRegistry(file);
    return { revision, characters, models, ...(retired?.length && { retired }) };
  }

  async function update<T>(
    prepare: (state: Registry) => { result: T; next?: Registry; beforeSave?: () => Promise<void> }
  ): Promise<T> {
    await mkdir(defaultUserDataPath, { recursive: true });
    const writer = await acquireWriter(file + ".lock");
    try {
      const current = await loadRegistry(file);
      const { result, next, beforeSave } = prepare(current);
      if (next) {
        if (!isRevision(next.revision)) throw new Error("Character registry revision overflow.");
        if (current.originalBytes && next.version !== current.version) {
          await preserveOriginal(file, current.version, current.originalBytes);
        }
        await beforeSave?.();
        await saveRegistry(file, next);
      }
      return result;
    } finally {
      writer.close();
    }
  }

  async function register(input: Registration): Promise<RegisteredModel> {
    return (await registerModel(input))!;
  }

  async function registerModel(input: Registration, legacyPackageId?: string | null): Promise<RegisteredModel | null> {
    const { kind = "2d", packageId, modelName, characterId, characterName } = input;
    const directoryPath = await realpath(input.directoryPath);
    if (!(await stat(directoryPath)).isDirectory()) throw new Error("Expected a model directory.");
    return update<RegisteredModel | null>((state) => {
      if (legacyPackageId !== undefined && state.retired?.some(entry => entry.kind === kind &&
          entry.directoryPath === directoryPath && (legacyPackageId === null || entry.packageId === legacyPackageId))) {
        return { result: null };
      }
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
          ...state,
          version: kind === "3d" && state.version === 1 ? 2 : state.version,
          modelEdits: new Map(state.modelEdits).set(model.modelId, revision),
          revision,
          characters: character ? [...state.characters, character] : state.characters,
          models: [...state.models, model],
          lastEdited: new Map(state.lastEdited).set(id, revision)
        }
      };
    });
  }

  async function renameCharacter({ characterId, name, expectedRevision }: Rename): Promise<RegisteredCharacter> {
    return update((state) => {
      const edited = state.lastEdited.get(characterId);
      if (edited === undefined || !Number.isSafeInteger(expectedRevision) ||
          expectedRevision < edited || expectedRevision > state.revision) {
        throw new RegistryConflict("Character changed. Reload the registry.", true);
      }
      const character = parseCharacter({ ...state.characters.find(c => c.characterId === characterId), characterId, name });
      const revision = state.revision + 1;
      return {
        result: character,
        next: {
          ...state,
          revision,
          characters: state.characters.map((entry) => entry.characterId === characterId ? character : entry),
          models: state.models,
          lastEdited: new Map(state.lastEdited).set(characterId, revision)
        }
      };
    });
  }

  // Lifetime of a read transaction = lifetime of one load or displayed model.
  // Every new reader passes through the writer gate. Under that gate we can
  // test for peers even when we are about to detach our own last reader.
  function lockFile(kind: RegisteredModel["kind"], directory: string) {
    const key = createHash("sha256").update(JSON.stringify([kind, directory])).digest("hex");
    return file + "." + key + ".use";
  }

  function openUse(location: string, exclusive: boolean) {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(location);
    try {
      db.exec(exclusive ? "BEGIN EXCLUSIVE" : "BEGIN; SELECT * FROM sqlite_schema");
      return db;
    } catch (error) {
      db.close();
      if (isRecord(error) && error.errcode === 5) {
        throw new RegistryConflict("ほかのステージで使用中または読み込み中です。切り替えてから再試行してください。");
      }
      throw error;
    }
  }

  const readers = new Map<ModelUse, { location: string; db: ReturnType<typeof openUse> }>();
  async function acquireUse(kind: RegisteredModel["kind"], directory: string): Promise<ModelUse> {
    const location = lockFile(kind, await realpath(directory).catch(() => directory));
    await mkdir(defaultUserDataPath, { recursive: true });
    const gate = await acquireWriter(file + ".lock");
    try {
      const use = {
        release() {
          readers.get(use)?.db.close();
          readers.delete(use);
        }
      };
      readers.set(use, { location, db: openUse(location, false) });
      return use;
    } finally {
      gate.close();
    }
  }

  function checkUnused(models: readonly RegisteredModel[], own?: Stop) {
    const owned = own && models.find(model => model.modelId === own.modelId);
    const reader = owned && own && readers.get(own.use);
    if (owned && reader?.location !== lockFile(owned.kind, owned.directoryPath)) {
      throw new RegistryConflict("表示中のモデルが変わりました。");
    }
    for (const location of new Set(models.map(model => lockFile(model.kind, model.directoryPath)))) {
      const self = reader?.location === location ? reader : undefined;
      self?.db.close();
      try {
        openUse(location, true).close();
      } finally {
        if (self) self.db = openUse(location, false);
      }
    }
  }

  async function edit(request: RegistryEdit, own?: Stop): Promise<string> {
    if (request.action === "renameCharacter") return (await renameCharacter(request)).characterId;
    if (request.action === "relocate") {
      const directoryPath = await realpath(request.directoryPath);
      if (!(await stat(directoryPath)).isDirectory()) throw new Error("Expected a model directory.");
      request = { ...request, directoryPath };
    }
    const edit = request;
    return update<string>(state => {
      const revision = state.revision + 1;
      const modelEdits = new Map(state.modelEdits);
      const lastEdited = new Map(state.lastEdited);
      const next = { ...state, version: 3 as const, revision, modelEdits, lastEdited };
      if (edit.action === "addCharacter") {
        const character = parseCharacter({ characterId: randomUUID(), name: edit.name });
        lastEdited.set(character.characterId, revision);
        return { result: character.characterId, next: { ...next, characters: [...state.characters, character] } };
      }
      const check = (edited?: number) => {
        if (!edited || !isRevision(edit.expectedRevision) || edit.expectedRevision < edited ||
            edit.expectedRevision > state.revision) {
          throw new RegistryConflict("登録内容が変わりました。一覧を更新してください。", true);
        }
      };
      const locations: RegisteredModel[] = [];
      if ("characterId" in edit) {
        check(lastEdited.get(edit.characterId));
        if (edit.action === "setThumbnail") {
          if (edit.thumbnail !== null && !validThumbnail(edit.thumbnail)) throw new Error("Invalid image.");
          lastEdited.set(edit.characterId, revision);
          const characters = state.characters.map(c => c.characterId === edit.characterId
            ? parseCharacter({ ...c, thumbnail: edit.thumbnail }) : c);
          return { result: edit.characterId, next: { ...next, characters } };
        }
        for (const model of state.models.filter(m => m.characterId === edit.characterId)) {
          check(modelEdits.get(model.modelId));
          locations.push(model);
        }
        lastEdited.delete(edit.characterId);
      } else {
        check(modelEdits.get(edit.modelId));
        const model = state.models.find(m => m.modelId === edit.modelId)!;
        const replace = (replacement: RegisteredModel) => {
          modelEdits.set(model.modelId, revision);
          return state.models.map(m => m === model ? parseModel(replacement, 3) : m);
        };
        if (edit.action === "renameModel") {
          return { result: model.modelId, next: { ...next, models: replace({ ...model, name: edit.name }) } };
        }
        if (edit.action === "relocate") {
          if (model.kind !== edit.kind || model.packageId !== edit.packageId) {
            throw new RegistryConflict("別のモデルです。「モデルを追加」から登録してください。");
          }
          if (model.directoryPath === edit.directoryPath) return { result: model.modelId };
          if (state.models.some(m => m.kind === edit.kind && m.directoryPath === edit.directoryPath &&
              m.packageId === edit.packageId)) throw new RegistryConflict("すでに登録済みの参照先です。");
        }
        locations.push(model);
      }
      const removed = new Set(locations.map(m => m.modelId));
      const stopping = own && removed.has(own.modelId) && edit.action !== "relocate" ? own : undefined;
      checkUnused(locations, stopping);
      const retired = [...state.retired ?? [], ...locations.map(({ kind, directoryPath, packageId, modelId }) =>
        ({ kind, directoryPath, packageId, modelId }))];
      if (edit.action !== "relocate") for (const id of removed) modelEdits.delete(id);
      else modelEdits.set(edit.modelId, revision);
      const models = edit.action === "relocate"
        ? state.models.map(m => m.modelId === edit.modelId ? { ...m, directoryPath: edit.directoryPath } : m)
        : state.models.filter(m => !removed.has(m.modelId));
      return {
        result: "characterId" in edit ? edit.characterId : edit.modelId,
        next: { ...next, characters: state.characters.filter(c => lastEdited.has(c.characterId)), models, retired },
        ...(stopping && { beforeSave: stopping.stop })
      };
    });
  }

  function subscribe(listener: () => void) {
    watchFile(file, { interval: 750, persistent: false }, listener);
    return () => unwatchFile(file, listener);
  }

  return { read, register, renameCharacter, edit, acquireUse, subscribe,
    registerLegacy: (input: Registration, knownPackage: string | null = input.packageId) => registerModel(input, knownPackage) };
}

export type CharacterRegistry = ReturnType<typeof createCharacterRegistry>;
