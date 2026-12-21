// @ts-check
import { createCodexShortTermMemory } from "./codex-short-term-memory.mjs";

/**
 * @typedef {ReturnType<typeof import("../memory/short-term-memory-store.mjs").createShortTermMemoryStore>} Store
 * @typedef {{read: () => ReturnType<Store["read"]>, beginSave?: (trigger: "checkpoint" | "final") => ReturnType<Store["beginSave"]>,
 *   onEvent?: (event: {type: "saved" | "restored" | "failed" | "skipped", phase: "restore" | "checkpoint" | "final",
 *     reason?: string, savedAtMs?: number, coveredThroughMs?: number}) => void,
 *   notice?: (read: ReturnType<Store["read"]>) => string | null}} SessionShortTermMemory
 */

/**
 * 役を固定したストアと、接続を作り直すごとに変わるスレッドの橋渡し。
 * 注入に成功しても最初の turn が失敗し得る。復元できなかった場では旧版を上書きしない。
 * @param {SessionShortTermMemory} store
 * @param {string} sessionsDir
 * @param {boolean} ephemeral
 */
export function createSessionMemory(store, sessionsDir, ephemeral) {
  let blocked = false;
  let state = null;
  let pending = null;
  let notice = null;

  function emit(event) {
    try { store.onEvent?.(event); } catch {}
  }

  function restoreFailure(reason) {
    if (!state?.temporary && !pending) reserve("final");
    notice = null;
    blocked = true;
    state = null;
    try { notice = store.notice?.({ ok: false, error: "read" }); } catch {}
    emit({ type: "failed", phase: "restore", reason });
  }

  // 予約は圧縮要求より先に取る。後から reset / 別の保存が先行したら結果も通知も捨てる。
  function reserve(phase) {
    let ticket;
    if (pending?.phase === phase) ticket = pending.ticket;
    else { try { ticket = store.beginSave?.(phase); } catch {} }
    const operation = { phase, ticket, owner: state, revision: state?.revision, coveredThroughMs: state?.coveredThroughMs };
    pending = operation;
    return operation;
  }

  function finish(operation, payload, reason) {
    if (!operation || operation !== pending) return;
    pending = null;
    const { owner, phase, ticket, revision, coveredThroughMs } = operation;
    let result;
    try { result = payload ? ticket.save(payload, coveredThroughMs) : ticket.fail(); } catch {}
    if (result?.ok) {
      owner.saved = revision;
      emit({ type: "saved", phase, savedAtMs: result.savedAtMs, coveredThroughMs: result.coveredThroughMs });
    } else if (result?.error === "stale") {
      blocked = true;
    } else {
      emit({ type: "failed", phase, reason: reason ?? "write" });
    }
  }

  async function capture(operation, turnId) {
    if (!operation || operation !== pending) return;
    const { owner, revision } = operation;
    if (turnId) {
      owner.lastCompact = { turnId, revision };
      try {
        const payload = await owner.memory.extract(turnId);
        finish(operation, payload);
        return;
      } catch {}
    }
    finish(operation, null, turnId ? "capture" : "compact");
  }

  return {
    // false は中途半端に注入された可能性があるので、別の空スレッドで開始する。
    async start(thread, request) {
      if (blocked) return true;
      const current = {
        id: thread.id, memory: createCodexShortTermMemory({ thread, sessionsDir }),
        temporary: ephemeral || thread.ephemeral === true,
        revision: 0, saved: 0, coveredThroughMs: 0, lastCompact: null, restoring: null
      };
      state = current;
      let read;
      try { read = store.read(); } catch {}
      if (read?.ok !== true) {
        restoreFailure(read?.ok === false ? read.error : "read");
        return true;
      }
      notice = null;
      try { notice = store.notice?.(read); } catch {}
      if (read.record) {
        // 復元失敗後の会話が失われる場合の印も、注入待ち中のリセットより後には残さない。
        if (!current.temporary && !pending) reserve("final");
        current.restoring = read.record;
        try {
          await current.memory.restore(read.record.payload, request);
        } catch {
          if (current === state) restoreFailure("inject");
          return false;
        }
      }
      return true;
    },
    restoring(id) { return state?.id === id && !!state?.restoring; },
    firstPrompt(persona) {
      return typeof notice === "string" && notice ? persona + "\n\n" + notice : persona;
    },
    accepted(id, input, prompt) {
      if (blocked && pending) {
        // 復元失敗を通知済み。新しい会話が実際に成立したときだけ次の場に欠落を知らせる。
        const { ticket } = pending;
        pending = null;
        try { ticket?.fail(); } catch {}
        return;
      }
      if (!state || state.id !== id || blocked) return;
      const restored = state.restoring;
      state.restoring = null;
      state.revision++;
      state.coveredThroughMs = Date.now();
      if (!state.temporary) state.memory.rememberInput(input, prompt);
      if (restored) emit({ type: "restored", phase: "restore", savedAtMs: restored.savedAtMs, coveredThroughMs: restored.coveredThroughMs });
    },
    lost(id) {
      if (!state || state.id !== id || blocked) return;
      if (state.restoring) return restoreFailure("first-turn");
      if (!state.temporary && state.saved !== state.revision) {
        finish(pending ?? reserve("checkpoint"), null, "thread-lost");
      }
      state = null;
    },
    begin(id, phase) {
      if (blocked || !state || state.id !== id || state.temporary || state.saved === state.revision) return null;
      return reserve(phase);
    },
    capture,
    // 終了を受け付けた時点で予約。応答を待つ間に行われたリセットも優先する。
    prepareClose(asking) {
      if (!blocked && !pending && !ephemeral && !state?.temporary && (asking || state?.saved !== state?.revision)) {
        reserve("final");
      }
    },
    async finalize(compact) {
      if (blocked) return;
      const reason = state?.temporary || ephemeral ? "temporary" : !state?.revision ? "empty" :
        state.saved === state.revision ? "up-to-date" : null;
      if (reason) {
        emit({ type: "skipped", phase: "final", reason });
      } else if (state.lastCompact?.revision === state.revision) {
        // 圧縮は成功し、抽出または書き込みだけ失敗した場合。再推論せずに再試行する。
        await capture(reserve("final"), state.lastCompact.turnId);
      } else {
        await compact();
      }
    },
    timeout() {
      if (!blocked && !ephemeral && !state?.temporary) finish(pending ?? reserve("final"), null, "timeout");
      blocked = true;
      state = null;
    }
  };
}
