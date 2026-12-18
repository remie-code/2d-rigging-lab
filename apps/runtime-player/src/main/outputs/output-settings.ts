import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { OutputKind } from "../../preload/output-bridge-contract";

export interface OutputSettings {
  load(kind: OutputKind): Promise<boolean>;
  save(kind: OutputKind, enabled: boolean): Promise<void>;
}

// One file per route, so changing one cannot overwrite the other after a read error.
export function createOutputSettings(slotUserDataPath: string): OutputSettings {
  const directory = path.join(slotUserDataPath, "outputs");
  const file = (kind: OutputKind) => path.join(directory, kind + ".json");
  return {
    async load(kind) {
      let text;
      try {
        text = await readFile(file(kind), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return kind === "browser";
        throw error;
      }
      const value = JSON.parse(text);
      if (value?.version !== 1 || typeof value.enabled !== "boolean") {
        throw new Error("出力設定の形式が正しくありません。");
      }
      return value.enabled;
    },
    async save(kind, enabled) {
      await mkdir(directory, { recursive: true });
      const target = file(kind);
      const temporary = target + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, enabled }) + "\n", "utf8");
        await rename(temporary, target);
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    }
  };
}
