// @ts-check
import { longTermIntuitionDiagnostic } from "../long-term-intuition/diagnostics.mjs";

/**
 * @typedef {{
 *   venue: string; roleId: string; generation: number;
 *   isCurrent: () => boolean; canSpeak: () => boolean;
 *   onDiagnostic?: (event: object) => void
 * }} RecallScope
 * @typedef {ReturnType<typeof createRecallContext>} RecallContext
 * @typedef {{ silent?: boolean; failed?: boolean }} RecallFlags
 */

let nextRequestId = 0;

/** @param {{ fired?: boolean; reason?: string; interrupted?: boolean }} result */
export function speechPhase(result) {
  if (result?.interrupted || ["turn-interrupted", "barge-in", "killed", "killed-inflight", "disposed", "intuition-stale"].includes(result?.reason ?? "")) {
    return "interrupted";
  }
  if (result?.fired) return "spoken";
  if (result?.reason === "intentional-silence") return "silent";
  if (result?.reason === "intuition-muted") return "muted";
  if (result?.reason === "empty-reply") return "empty-reply";
  return "failed";
}

/**
 * 依頼ごとに場と自発発話の許可を引き継ぐ。前置きの受領先は通常会話の発話条件を使う。
 * @param {{ scope: RecallScope; fireId: number; occurrenceId?: number; muted: boolean; nowImpl?: () => number }} options
 */
export function createRecallContext({ scope, fireId, occurrenceId, muted, nowImpl = Date.now }) {
  const requestId = ++nextRequestId;
  const { venue, generation } = scope;
  let valid = true;
  let allowed = !muted;
  let finished = false;
  let awaitingAcceptance = false;
  /** @type {number | undefined} */
  let receivedBy;

  /** @param {"recall" | "speech"} kind @param {string} phase @param {RecallFlags} [flags] */
  function emit(kind, phase, flags) {
    try {
      const event = longTermIntuitionDiagnostic({
        kind, phase, atMs: nowImpl(), venue, generation, requestId, occurrenceId,
        fireId: receivedBy ?? fireId, silent: flags?.silent, failed: flags?.failed
      });
      if (event) Promise.resolve(scope.onDiagnostic?.(event)).catch(() => {});
    } catch { /* 診断の失敗を会話に返さない。 */ }
  }
  function discard() {
    if (finished || receivedBy !== undefined) return;
    valid = false;
    // 既に送信した入力は受理の成否が分かるまで診断だけを保留する。発話権は即座に失う。
    if (awaitingAcceptance) return;
    finished = true;
    emit("recall", "discarded");
  }
  function isCurrent() {
    try { valid &&= scope.isCurrent() === true; }
    catch { valid = false; }
    if (!valid) discard();
    return valid;
  }
  function canSpeak() {
    if (!isCurrent()) return false;
    try { allowed &&= scope.canSpeak() === true; }
    catch { allowed = false; }
    return allowed;
  }

  emit("recall", "requested");
  canSpeak();
  return {
    requestId, isCurrent, canSpeak, discard,
    isReceived: () => receivedBy !== undefined,
    dispatched() {
      if (!finished && receivedBy === undefined) awaitingAcceptance = true;
    },
    rejected() {
      if (!awaitingAcceptance) return;
      awaitingAcceptance = false;
      isCurrent(); // 失効済みなら破棄。有効な場では次の送信を再試行できる。
    },
    /** @param {"queued" | "started" | "dropped" | "found" | "not-found" | "failed" | "avoided" | "deferred"} phase @param {RecallFlags} [flags] */
    report(phase, flags) {
      if (finished || receivedBy !== undefined) return;
      if (phase === "dropped") {
        valid = false;
        finished = true;
      }
      emit("recall", phase, flags);
    },
    /** @param {number} receivingFireId */
    received(receivingFireId) {
      if (receivedBy !== undefined || finished || (!isCurrent() && !awaitingAcceptance)) return;
      awaitingAcceptance = false;
      receivedBy = receivingFireId;
      emit("recall", "received");
    },
    /** @param {Parameters<typeof speechPhase>[0]} result */
    settled(result) {
      if (finished || receivedBy === undefined) return;
      finished = true;
      emit("speech", speechPhase(result));
    }
  };
}
