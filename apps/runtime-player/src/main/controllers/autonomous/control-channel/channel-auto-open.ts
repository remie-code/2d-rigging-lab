import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// Changing the next launch must never rewrite channel-config.json or its token.
export function createChannelAutoOpenStore(userDataPath: string) {
  const directory = path.join(userDataPath, "channel");
  const file = path.join(directory, "auto-open.json");
  async function load(): Promise<boolean> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return true;
      throw error;
    }
    const data = JSON.parse(text);
    if (data?.version !== 1 || typeof data.enabled !== "boolean") {
      throw new Error("Channel の起動設定を確認してください。");
    }
    return data.enabled;
  }

  async function save(enabled: boolean): Promise<void> {
    await mkdir(directory, { recursive: true });
    const temporary = file + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, enabled }) + "\n", "utf8");
      await load(); // Reject replacement if the file is damaged or unreadable.
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  return { load, save };
}
