// @ts-check
import { isRoleId } from "../../mind/model-identity.mjs";

/**
 * @typedef {ReturnType<typeof import("../../memory/short-term-memory-store.mjs").createShortTermMemoryStore>} Store
 * @typedef {ReturnType<Store["read"]>} ReadResult
 * @typedef {"restore" | "checkpoint" | "final" | "reset"} Phase
 * @typedef {{ roleId: string, status: "empty" | "saved" | "restored" | "failed", failure: Phase | "save" | "read" | "corrupt" | null,
 *   trigger: "checkpoint" | "final" | null, savedAtMs: number | null, coveredThroughMs: number | null }} Status
 * @typedef {{ type: "shortTermMemory", kind: "restored" | "saved" | "failed" | "reset", roleId: string,
 *   phase: Phase, savedAtMs: number | null, coveredThroughMs: number | null }} Diagnostic
 */

/** 本人に届くのは引き継げた範囲だけ。日記を読むかどうかは本人に委ねる。@param {ReadResult} read */
export function shortTermMemoryNotice(read) {
  if (read.ok && !read.saveFailed && read.record?.trigger !== "checkpoint") return null;
  const until = read.ok && read.record
    ? new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo", dateStyle: "long", timeStyle: "medium"
      }).format(read.record.coveredThroughMs)
    : null;
  const coverage = until
    ? `前回の会話から短期記憶を引き継げたのは ${until}（日本時間）までです。それ以降の会話が抜けている可能性があります。`
    : "前回の短期記憶を引き継げず、会話が抜けている可能性があります。引き継げた時点は分かりません。";
  return coverage + "日記を読み返すかどうかは、必要に応じて自分で判断してください。";
}

/**
 * 短期記憶の本文はセッションとストアの間だけを通す。状態・通知のために保持するのは
 * ロール別の時刻と結果だけ。保存に失敗しても前回分は復元できるので、両方を区別する。
 * @param {{store: Store, onDiagnostic?: (event: Diagnostic) => void}} deps
 */
export function createCockpitShortTermMemory({ store, onDiagnostic }) {
  /** @type {Map<string, { revision: string | null, value: Status }>} */
  const cache = new Map();

  /** @param {string} roleId @param {boolean} [refresh] @returns {Status} */
  function status(roleId, refresh = false) {
    const revision = store.revision(roleId);
    const cached = cache.get(roleId);
    if (!refresh && cached && revision !== null && cached.revision === revision) return cached.value;
    const read = store.read(roleId);
    const record = read.ok ? read.record : null;
    const failure = read.ok === false ? (read.error === "corrupt" ? "corrupt" : "read") : read.saveFailed ? "save" : null;
    /** @type {Status} */
    const value = {
      roleId, status: failure ? "failed" : record ? "saved" : "empty", failure,
      trigger: record?.trigger ?? null, savedAtMs: record?.savedAtMs ?? null, coveredThroughMs: record?.coveredThroughMs ?? null
    };
    cache.set(roleId, { revision, value });
    return value;
  }

  /** @param {string} roleId @param {Diagnostic["kind"]} kind @param {Phase} phase */
  function report(roleId, kind, phase) {
    if (!isRoleId(roleId)) return;
    const value = status(roleId, true);
    if (kind === "failed") {
      value.status = "failed";
      if (value.failure !== "read" && value.failure !== "corrupt") value.failure = phase;
    } else if (kind === "restored" && !value.failure) {
      value.status = "restored";
    }
    // 元のイベント（エラーの理由など）は公開しない。
    try {
      onDiagnostic?.({
        type: "shortTermMemory", kind, phase, roleId,
        savedAtMs: value.savedAtMs, coveredThroughMs: value.coveredThroughMs
      });
    } catch {
      // 通知先の障害で会話・保存・リセットを止めない。
    }
  }

  return {
    status,
    /** @param {string} roleId */
    reset(roleId) {
      const result = store.reset(roleId);
      report(roleId, result.ok ? "reset" : "failed", "reset");
      return result;
    },
    /** @param {string} roleId @param {boolean} ephemeral @returns {import("../../mind/codex-session-memory.mjs").SessionShortTermMemory} */
    forSession(roleId, ephemeral) {
      return {
        read: () => store.read(roleId),
        ...(ephemeral ? {} : { beginSave: (trigger) => store.beginSave(roleId, trigger) }),
        notice: shortTermMemoryNotice,
        onEvent({ type, phase }) {
          if ((type === "saved" || type === "restored" || type === "failed") &&
              (phase === "restore" || phase === "checkpoint" || phase === "final")) report(roleId, type, phase);
        }
      };
    }
  };
}
