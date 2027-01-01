import { readdir, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function fields(value: unknown, allowed: string): value is Record<string, unknown> {
  return record(value) && Object.keys(value).every((key) => allowed.split(" ").includes(key));
}

export function id(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value);
}

export function numberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

export function description(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 1000;
}

type Source = "speech" | "neutral" | "performances" | "performance-bindings/2d" | "performance-bindings/3d"
  | "stage3d-motions/speech" | "stage3d-motions/neutral";

/** Scan only the active profile. Never install, repair or supplement its contents on startup. */
export async function loadMotionAssetFiles<T>(
  userData: string, kind: Source, parseAsset: (value: unknown, bytes: Buffer) => T, report: (message: string) => void
): Promise<ReadonlyMap<string, T>> {
  const legacy = kind === "speech" || kind === "neutral";
  const directory = resolve(userData, legacy ? `${kind}-motions` : kind);
  const label = kind === "speech" ? "Speech motion assets" : kind === "neutral" ? "Neutral motion assets" : kind;
  if (legacy) report(`${label}: ${directory}`);
  let files;
  try {
    // The selected profile may itself be a junction. New directories beneath it must stay inside it.
    if (!legacy && await realpath(directory) !== resolve(await realpath(userData), kind)) {
      throw new Error("asset directory is redirected");
    }
    files = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (legacy || code !== "ENOENT") report(`${label}: ${directory}: ${code ?? String(error)}`);
    return new Map();
  }
  const sources = new Map<string, { filename: string; asset?: T }[]>();
  for (const file of files.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!file.isFile() || !file.name.toLowerCase().endsWith(".json")) continue;
    const filename = join(directory, file.name);
    try {
      const bytes = await readFile(filename);
      const value: unknown = JSON.parse(legacy ? bytes.toString("utf8")
        : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
      const source: { filename: string; asset?: T } = { filename };
      // A malformed file that still declares a valid ID must not silently lose a collision.
      if (record(value) && id(value.id) && value.id !== "none") {
        const entries = sources.get(value.id) ?? [];
        entries.push(source);
        sources.set(value.id, entries);
      }
      if (!legacy && (!record(value) || !id(value.id) || value.id === "none" || file.name !== value.id + ".json")) {
        throw new Error("invalid id or filename");
      }
      source.asset = parseAsset(value, bytes);
    } catch (error) {
      report(`${filename}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const uniqueSources = new Map<string, T>();
  for (const [assetId, entries] of sources) {
    if (entries.length > 1) {
      report(`Duplicate ${kind} motion id ${assetId}: ${entries.map(({ filename }) => filename).join(", ")}`);
    } else if (entries[0]?.asset) {
      uniqueSources.set(assetId, entries[0].asset);
    }
  }
  return uniqueSources;
}
