import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { defaultStageFrame, parseStageFrame, type StageFrame } from "../../shared/stage-frame";

export class OutputFrameConflict extends Error {}

// Each Stage owns a locked slot. Compare the document again at replacement
// time in case it was edited externally while the sender was restarting.
export function createOutputFrameSettings(slotUserDataPath: string) {
  const directory = path.join(slotUserDataPath, "outputs");
  const file = path.join(directory, "frame.json");
  let previous: string | null | undefined;

  async function readText() {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async function assertUnchanged() {
    if (previous !== await readText()) {
      throw new OutputFrameConflict("配信枠の設定が外部で変更されました。");
    }
  }

  return {
    assertUnchanged,
    async load(): Promise<StageFrame> {
      const text = await readText();
      const value = text === null ? null : JSON.parse(text);
      const frame = text === null ? defaultStageFrame
        : value?.version === 1 ? parseStageFrame(value.frame) : null;
      if (!frame) throw new Error("配信枠の設定形式が正しくありません。");
      previous = text;
      return frame;
    },
    async save(frame: StageFrame) {
      const text = JSON.stringify({ version: 1, frame }) + "\n";
      await mkdir(directory, { recursive: true });
      const temporary = path.join(directory, randomUUID() + ".tmp");
      try {
        await writeFile(temporary, text, { flag: "wx" });
        await assertUnchanged();
        await rename(temporary, file);
        previous = text;
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    }
  };
}
