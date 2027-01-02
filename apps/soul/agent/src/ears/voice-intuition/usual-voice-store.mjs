// @ts-check
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * 「いつもの声」を人ごとのファイルに持つ。中身は大きさと高さの分布だけ。
 * 書き込みは非同期で、書き終わる前に読み直しても最後に渡した分を返す（耳を作り直すときは同じ store を使う）。
 * @param {{ dir: string }} options
 */
export function createUsualVoiceStore({ dir }) {
  /**
   * まだファイルに入っていない最新の分。
   * @type {Map<string, unknown>}
   */
  const unwritten = new Map();
  /** @type {Map<string, Promise<void>>} */
  const writing = new Map();
  // 人の番号に使われる記号や、大文字と小文字を区別しないファイル名で、別の人と混ざらないようにする。
  const fileFor = (/** @type {string} */ speakerId) =>
    join(dir, `${createHash("sha256").update(speakerId).digest("hex").slice(0, 32)}.json`);

  /** @param {string} file */
  async function write(file) {
    const data = unwritten.get(file);
    if (data === undefined) return; // 先の書き込みが最新の分まで済ませた。
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
    if (unwritten.get(file) === data) unwritten.delete(file);
  }

  return {
    /**
     * 無い・読めない・壊れているなら null（覚え直す）。
     * @param {string} speakerId @returns {unknown}
     */
    load(speakerId) {
      const file = fileFor(speakerId);
      if (unwritten.has(file)) return unwritten.get(file);
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return null;
      }
    },
    /** @param {string} speakerId @param {unknown} data @returns {Promise<void>} */
    save(speakerId, data) {
      const file = fileFor(speakerId);
      unwritten.set(file, data);
      const done = (writing.get(file) ?? Promise.resolve()).catch(() => {}).then(() => write(file));
      writing.set(file, done);
      return done;
    }
  };
}
