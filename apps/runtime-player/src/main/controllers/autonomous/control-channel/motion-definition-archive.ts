import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { record } from "./motion-asset-files";

export type DefinitionArchiveEntry = {
  readonly sha256: string;
  status: "pending" | "saved" | "failed";
};

async function publishDefinition(directory: string, sha256: string, content: string): Promise<void> {
  const path = join(directory, sha256 + ".json");
  const verify = async () => {
    if (await readFile(path, "utf8") !== content) throw new Error("existing archive bytes differ");
  };
  try {
    await verify();
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const staging = join(directory, randomUUID() + ".tmp");
  await mkdir(directory, { recursive: true });
  await writeFile(staging, content, { encoding: "utf8", flag: "wx", mode: 0o600 }).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") await unlink(staging).catch(() => {});
    throw error;
  });
  try {
    try {
      await link(staging, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await verify();
    }
  } finally {
    await unlink(staging).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

export function createMotionDefinitionArchive(userData: string, report: (message: string) => void) {
  const directory = resolve(userData, "speech-motion-archive");
  const writes: Promise<void>[] = [];
  function save(id: string, definition: unknown): DefinitionArchiveEntry {
    const content = JSON.stringify(definition, (_key, value: unknown) =>
      record(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value,
    2) + "\n";
    const sha256 = createHash("sha256").update(content).digest("hex");
    const entry: DefinitionArchiveEntry = { sha256, status: "pending" };
    writes.push(publishDefinition(directory, sha256, content).then(() => {
      entry.status = "saved";
    }, (error: unknown) => {
      entry.status = "failed";
      report(`Speech motion archive: ${id} ${join(directory, sha256 + ".json")}: ${error instanceof Error ? error.message : String(error)}`);
    }));
    return entry;
  }
  return { directory, save, settle: () => Promise.all(writes).then(() => {}) };
}
