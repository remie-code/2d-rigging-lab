import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import type { RuntimePlayerStageViewTransform } from "../../../preload/runtime-player-bridge-contract";
import { parseRuntimePlayerStageViewTransform } from "../../window-state/window-state-document";

const schemaVersion = "runtime-player-stage-selection-v1";

export type LegacyMigration =
  | { readonly state: "unread" | "complete" }
  | {
      readonly state: "pending";
      readonly directoryPath: string;
      readonly transform: RuntimePlayerStageViewTransform;
      readonly packageId: string | null;
    };

export type RecentModel = { characterId: string; kind: "2d" | "3d"; modelId: string };

export type StageFramingDocument = {
  readonly recent?: readonly RecentModel[];
  readonly selectedModelId: string | null;
  readonly framing: ReadonlyMap<string, RuntimePlayerStageViewTransform>;
  readonly migration: LegacyMigration;
};

// One instance per locked slot. Keep the last read bytes to detect damage or
// external edits before replacing the whole document, including the migration.
export function createStageFramingStore(slotUserDataPath: string) {
  const directory = path.join(slotUserDataPath, "stage-selection");
  const file = path.join(directory, "runtime-player.json");
  let previous: string | null | undefined;

  async function readText(): Promise<string | null> {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  return {
    async read(): Promise<StageFramingDocument> {
      const text = await readText();
      const document: StageFramingDocument = text === null
        ? { selectedModelId: null, framing: new Map(), migration: { state: "unread" } }
        : parseDocument(JSON.parse(text));
      previous = text;
      return document;
    },
    async save(document: StageFramingDocument): Promise<void> {
      // A manual selection may precede a successful read of the old view.
      // Mark that omission explicitly so damaged documents still fail closed.
      const provisional = document.selectedModelId !== null && !document.framing.has(document.selectedModelId);
      const text = JSON.stringify({
        schemaVersion: document.recent ? "runtime-player-stage-selection-v2" : schemaVersion,
        ...document,
        ...(provisional ? { provisionalView: true } : {}),
        framing: Object.fromEntries(document.framing)
      }, null, 2) + "\n";
      await mkdir(directory, { recursive: true });
      const temporary = path.join(directory, `${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, text, { flag: "wx" });
        if (previous !== await readText()) {
          throw new Error("Stage selection changed on disk. Check the file and retry.");
        }
        await rename(temporary, file);
        previous = text;
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseDocument(value: unknown): StageFramingDocument {
  if (!isRecord(value) || (value.schemaVersion !== schemaVersion && value.schemaVersion !== "runtime-player-stage-selection-v2") ||
      !isRecord(value.framing) || !isRecord(value.migration)) {
    throw new Error("Invalid or unsupported Stage selection document.");
  }
  const extra: { recent?: RecentModel[] } = {};
  if (value.schemaVersion !== schemaVersion) {
    const keys = new Set<string>();
    if (!Array.isArray(value.recent)) throw new Error("Invalid recent Stage models.");
    extra.recent = value.recent.map(entry => {
      if (!isRecord(entry) || !nonEmpty(entry.characterId) || !nonEmpty(entry.modelId) ||
          (entry.kind !== "2d" && entry.kind !== "3d")) throw new Error("Invalid recent Stage model.");
      const key = JSON.stringify([entry.characterId, entry.kind]);
      if (keys.has(key)) throw new Error("Duplicate recent Stage model.");
      keys.add(key);
      return { characterId: entry.characterId, modelId: entry.modelId, kind: entry.kind };
    });
  } else if ("recent" in value) throw new Error("Unexpected recent Stage models.");
  const framing = new Map<string, RuntimePlayerStageViewTransform>();
  for (const [modelId, raw] of Object.entries(value.framing)) {
    const transform = parseRuntimePlayerStageViewTransform(raw);
    if (!nonEmpty(modelId) || !transform) throw new Error("Invalid saved model framing.");
    framing.set(modelId, transform);
  }
  const { selectedModelId, migration } = value;
  if (selectedModelId !== null && !nonEmpty(selectedModelId)) {
    throw new Error("Invalid saved model selection.");
  }
  const provisional = selectedModelId !== null && !framing.has(selectedModelId);
  if (provisional && (value.provisionalView !== true || migration.state === "complete") ||
      !provisional && value.provisionalView !== undefined) {
    throw new Error("Invalid provisional model view.");
  }
  if (migration.state === "complete" || migration.state === "unread") {
    return { ...extra, selectedModelId, framing, migration: { state: migration.state } };
  }
  const { directoryPath, packageId } = migration;
  const transform = parseRuntimePlayerStageViewTransform(migration.transform);
  if (migration.state !== "pending" || !nonEmpty(directoryPath) ||
      !path.isAbsolute(directoryPath) || !transform ||
      (packageId !== null && !nonEmpty(packageId))) {
    throw new Error("Invalid pending Stage migration.");
  }
  return {
    ...extra, selectedModelId, framing,
    migration: { state: "pending", directoryPath, packageId, transform }
  };
}
