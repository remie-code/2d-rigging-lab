// @ts-check
/**
 * 場をまたぐ短期記憶。日記・日記の Git・Codex の rollout から独立した、ロールごとの最新 1 件。
 * payload の中身は Codex 境界だけが扱う。本文や例外をログ・失敗理由・保存結果に流さない。
 * [合意](../../../../../discussion/ai-cohost/cognition/conversation-continuity.md)
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateShortTermMemoryPayload } from "../mind/codex-short-term-memory.mjs";
import { isRoleId } from "../mind/model-identity.mjs";

export const DEFAULT_SHORT_TERM_MEMORY_DIR = fileURLToPath(new URL("../../short-term-memory", import.meta.url));

/**
 * @typedef {"checkpoint" | "final"} SaveTrigger
 * @typedef {{version: 1, roleId: string, savedAtMs: number, coveredThroughMs: number, trigger: SaveTrigger, payload: string}} MemoryRecord
 * @typedef {{ok: true, record: MemoryRecord | null, saveFailed: boolean} | {ok: false, error: "invalid-role" | "read" | "corrupt"}} ReadResult
 * @typedef {{ok: true, savedAtMs: number, coveredThroughMs: number, trigger: SaveTrigger} |
 *   {ok: false, error: "invalid-role" | "stale" | "invalid-record" | "write" | "capture"}} SaveResult
 */

/** @param {number} ms */
function validTime(ms) {
  return Number.isSafeInteger(ms) && ms >= 0 && ms <= 8_640_000_000_000_000;
}

/** @param {any} record @param {string} roleId @returns {record is MemoryRecord} */
function validRecord(record, roleId) {
  return record?.version === 1 && record.roleId === roleId && Object.keys(record).length === 6 &&
    validTime(record.savedAtMs) && validTime(record.coveredThroughMs) && record.coveredThroughMs <= record.savedAtMs &&
    (record.trigger === "checkpoint" || record.trigger === "final") &&
    typeof record.payload === "string" && validateShortTermMemoryPayload(record.payload) === true;
}

/** JSON としては読める文字化け・破損も検出する。@param {MemoryRecord} record */
function encodeRecord(record) {
  const checksum = createHash("sha256").update(JSON.stringify(record)).digest("hex");
  return JSON.stringify({ ...record, checksum });
}

// プロセス内で同じ保存先の遅れて返ってきた抽出を無効にする。同じロールの並行運用・統合は対象外。
/** @type {Map<string, symbol>} */
const reservations = new Map();

/**
 * @param {{root: string}} options 本番は DEFAULT_SHORT_TERM_MEMORY_DIR。テストは専用の一時フォルダ。
 */
export function createShortTermMemoryStore({ root }) {
  if (typeof root !== "string" || !root) throw new TypeError("short-term memory root is required");
  const dir = resolve(root);
  /** @param {string} roleId */
  const fileFor = (roleId) => join(dir, `${roleId}.json`);

  /**
   * 操縦席の頻繁な状態更新では本文を読まない。別の Cockpit（リモート Discord 等）が
   * 前回の読出し後に置換・削除した場合も分かるよう、本体と失敗の印の両方を見る。
   * @param {string} roleId
   */
  function revision(roleId) {
    if (!isRoleId(roleId)) return null;
    const file = fileFor(roleId);
    try {
      return [file, `${file}.tmp`].map(path => {
        const stat = fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
        return stat ? [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":") : "-";
      }).join("/");
    } catch {
      return null;
    }
  }

  /**
   * .tmp は書き込みが中断した印も兼ねる。復元に使うのは置換が済んだ本体だけ。
   * @param {string} roleId
   * @returns {ReadResult}
   */
  function read(roleId) {
    if (!isRoleId(roleId)) return { ok: false, error: "invalid-role" };
    const file = fileFor(roleId);
    let saveFailed, bytes;
    try {
      saveFailed = !!fs.lstatSync(`${file}.tmp`, { throwIfNoEntry: false });
      const info = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!info) return { ok: true, record: null, saveFailed };
      if (!info.isFile()) return { ok: false, error: "read" };
      bytes = fs.readFileSync(file);
    } catch {
      return { ok: false, error: "read" };
    }
    try {
      const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const { checksum, ...record } = JSON.parse(json);
      if (validRecord(record, roleId) && encodeRecord(record) === json) return { ok: true, record, saveFailed };
    } catch {
      // JSON のエラーには本文が含まれうる。
    }
    return { ok: false, error: "corrupt" };
  }

  /** 部分書き込みを捨て、空の印だけ残す。次の正常な置換・リセットで印も消える。@param {string} tmp */
  function markFailure(tmp) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.rmSync(tmp, { force: true });
      fs.closeSync(fs.openSync(tmp, "wx", 0o600));
    } catch {
      // 保存先そのものが使えない場合も、呼び出し元には失敗を返す。
    }
  }

  /**
   * 抽出を始める前に予約する。後の予約・リセットで古い save / fail はどちらも無効。
   * @param {string} roleId
   * @param {SaveTrigger} trigger
   */
  function beginSave(roleId, trigger) {
    const file = isRoleId(roleId) ? fileFor(roleId) : null;
    const ticket = Symbol();
    if (file) reservations.set(file, ticket);

    /**
     * @param {string | null} payload null は抽出の失敗
     * @param {number} [coveredThroughMs] 会話が残る時点が分かる場合に指定する。
     * @returns {SaveResult}
     */
    function finish(payload, coveredThroughMs) {
      if (!file) return { ok: false, error: "invalid-role" };
      if (reservations.get(file) !== ticket) return { ok: false, error: "stale" };
      reservations.delete(file);
      const tmp = `${file}.tmp`;
      const savedAtMs = Date.now();
      const record = { version: 1, roleId, savedAtMs, coveredThroughMs: coveredThroughMs ?? savedAtMs, trigger, payload };
      /** @type {"capture" | "invalid-record" | "write"} */
      let error = payload === null ? "capture" : "invalid-record";
      try {
        if (validRecord(record, roleId)) {
          error = "write";
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
          fs.rmSync(tmp, { force: true });
          fs.writeFileSync(tmp, encodeRecord(record), { flag: "wx", mode: 0o600, flush: true });
          fs.renameSync(tmp, file);
          return { ok: true, savedAtMs, coveredThroughMs: record.coveredThroughMs, trigger };
        }
      } catch {
        // 本体は直接開かない。置換に失敗しても、前回の正常な保存をそのまま残す。
      }
      markFailure(tmp);
      return { ok: false, error };
    }
    return {
      /** @param {string} payload @param {number} [coveredThroughMs] */
      save: (payload, coveredThroughMs) => finish(payload, coveredThroughMs),
      fail: () => finish(null)
    };
  }

  /**
   * 場の確認と本人の確認は呼び出し側。ここでは対象ロールの保存と失敗の印だけを消す。
   * @param {string} roleId
   * @returns {{ok: true} | {ok: false, error: "invalid-role" | "reset"}}
   */
  function reset(roleId) {
    if (!isRoleId(roleId)) return { ok: false, error: "invalid-role" };
    const file = fileFor(roleId);
    reservations.delete(file);
    const tmp = `${file}.tmp`;
    let removedFailure = false;
    try {
      if (fs.lstatSync(tmp, { throwIfNoEntry: false })) {
        fs.unlinkSync(tmp);
        removedFailure = true;
      }
      fs.rmSync(file, { force: true });
      return { ok: true };
    } catch {
      if (removedFailure) markFailure(tmp);
      return { ok: false, error: "reset" };
    }
  }

  return { read, beginSave, reset, revision };
}
