import { longTermIntuitionDiagnostic } from "../long-term-intuition/diagnostics.mjs";

const LIFETIME_MS = 30_000;

function speechPhase(result) {
  if (result?.interrupted || ["turn-interrupted", "killed", "killed-inflight", "disposed", "barge-in"].includes(result?.reason)) {
    return "interrupted";
  }
  if (result?.fired) return "spoken";
  if (result?.reason === "intentional-silence") return "silent";
  if (result?.reason === "intuition-muted") return "muted";
  if (result?.reason === "empty-reply") return "empty-reply";
  return "failed";
}

// 場・ロール・接続世代に一つ。確認中も通常応答を待たせず、確認を終えた先頭の一節だけを合流させる。
export function createLongTermThinking({
  venue, roleId, generation, isActive, isCurrent, busy, judging, canSpeak, fire, nowImpl = Date.now, onDiagnostic,
  yieldToSpeech = () => true
}) {
  const queue = [];
  let lastId = -1;
  let closed = null;
  let active = null;
  let waiting = null;

  function emit(item, kind, fields) {
    const event = longTermIntuitionDiagnostic({
      kind, atMs: nowImpl(), venue, generation, occurrenceId: item.occurrenceId, seq: item.seq, ...fields
    });
    try { if (event) Promise.resolve(onDiagnostic?.(event)).catch(() => {}); } catch { /* 診断は会話を止めない */ }
  }

  function invalid(turn) {
    const { item } = turn;
    if (turn.revoked) return turn.revoked;
    if (closed) return closed;
    if (item.venue !== venue || item.generation !== generation) return "venue-changed";
    if (item.roleId !== roleId) return "role-changed";
    if (!turn.received && nowImpl() >= item.observedAtMs + LIFETIME_MS) return "expired";
    if (!isActive()) return "disabled";
    // 索引側は発行したオブジェクトを識別し、更新・停止後の古い版を即時に無効化する。
    if (!isActive(item)) return "stale-source";
    return null;
  }

  function clear(turn) {
    clearTimeout(turn.timer);
    clearImmediate(turn.scheduled);
    turn.scheduled = null;
  }

  function discard(turn, reason) {
    if (turn.received || turn.discarded) return;
    // 送信後の失効では権限だけを止める。受理されたかはプロバイダーの返答で決まる。
    if (turn.sent) {
      turn.revoked ??= reason;
      return;
    }
    turn.discarded = true;
    clear(turn);
    const position = queue.indexOf(turn);
    if (position >= 0) queue.splice(position, 1);
    emit(turn.item, "discarded", { reason });
  }

  function valid(turn) {
    if (turn.done || turn.discarded) return false;
    const reason = invalid(turn);
    if (reason) discard(turn, reason);
    return !reason;
  }

  function hold(turn) {
    clearImmediate(turn.scheduled);
    turn.scheduled = null;
    if (turn.pending) return;
    turn.pending = true;
    emit(turn.item, "pending", { reason: "busy" });
  }

  function armDeadline(turn) {
    turn.timer = setTimeout(() => {
      discard(turn, "expired");
      wake();
    }, turn.item.observedAtMs + LIFETIME_MS - nowImpl());
    turn.timer.unref?.();
  }

  function offer(item) {
    const turn = { item };
    if (!Number.isSafeInteger(item.occurrenceId) || item.occurrenceId < 0 ||
        !Number.isSafeInteger(item.observedAtMs) || item.observedAtMs < 0) return discard(turn, "failed");
    if (!valid(turn)) return;
    // 発生元は直列で処理し、正本の seq + 1 を ID にする。受領後の再送も再び予約しない。
    if (item.occurrenceId <= lastId) return emit(item, "skipped", { reason: "duplicate" });
    lastId = item.occurrenceId;
    turn.muted = !canSpeak();
    queue.push(turn);
    armDeadline(turn);
    if (queue.length > 1) hold(turn);
    wake();
  }

  function wake() {
    if (closed) return;
    const turn = queue[0];
    if (!turn) return;
    if (!valid(turn)) return wake();
    if (active || busy()) return hold(turn);
    if (!turn.checking && !turn.scheduled) void prepare(turn);
  }

  async function prepare(turn) {
    turn.checking = true;
    let reason;
    try { if (!await isCurrent(turn.item)) reason = "stale-source"; }
    catch { reason = "failed"; }
    turn.checking = false;
    if (queue[0] !== turn) return;
    if (!valid(turn)) return wake();
    if (reason) {
      discard(turn, reason);
      return wake();
    }
    if (active || busy()) return hold(turn);
    // 同じ機会に走る通常応答・視覚直観に先に渡す。忙しくなれば、次の wake で版から確認し直す。
    turn.scheduled = setImmediate(() => {
      turn.scheduled = null;
      if (!valid(turn)) return wake();
      if (active || busy() || judging()) return hold(turn);
      const longTerm = claim(turn, "standalone");
      const options = {
        cause: { type: "long-term-intuition" }, intuitionOnly: true, longTerm,
        canSpeakForIntuition() {
          if (active !== turn || turn.muted) return false;
          if (!valid(turn) || !canSpeak()) turn.muted = true;
          return !turn.muted;
        }
      };
      // 場の finally と同じ決着口。起動自体の失敗でも予約を残さない。
      try { Promise.resolve(fire(options)).then(longTerm.settled, () => longTerm.settled()); }
      catch { longTerm.settled(); }
    });
  }

  function merge(options) {
    const turn = queue[0];
    if (options.longTerm || active || !turn?.scheduled) return options;
    if (busy()) {
      hold(turn);
      return options;
    }
    if (!valid(turn)) {
      wake();
      return options;
    }
    return { ...options, longTerm: claim(turn, "merged") };
  }

  function claim(turn, mode) {
    clearImmediate(turn.scheduled);
    turn.scheduled = null;
    queue.shift();
    active = turn;
    turn.mode = mode;
    const { date, source, excerpt, occurrenceId } = turn.item;
    return {
      date, source, excerpt, occurrenceId,
      isCurrent: () => valid(turn),
      dispatched() {
        if (turn.done || turn.discarded || turn.received) return;
        turn.sent = true;
        clearTimeout(turn.timer);
      },
      rejected() {
        if (!turn.sent) return;
        turn.sent = false;
        if (valid(turn)) armDeadline(turn);
      },
      received(fireId) {
        if (turn.done || turn.discarded || turn.received) return;
        if (turn.sent) {
          turn.revoked ??= invalid(turn);
          turn.sent = false;
        } else if (!valid(turn)) return;
        turn.received = true;
        turn.fireId = fireId;
        clear(turn);
        emit(turn.item, "received", { mode, fireId });
      },
      settled(result) {
        if (turn.done) return;
        turn.done = true;
        turn.sent = false;
        active = null;
        if (turn.received) {
          emit(turn.item, "speech", { fireId: turn.fireId, phase: speechPhase(result) });
        } else {
          const interrupted = speechPhase(result) === "interrupted";
          discard(turn, invalid(turn) ?? (interrupted ? "interrupted" : "failed"));
        }
        resume();
        wake();
      }
    };
  }

  function standalone() {
    return !closed && active?.mode === "standalone";
  }

  // 視覚直観と同じく通常応答を一つだけ預かる。手動の依頼は自動応答より優先する。
  function defer(options) {
    const type = options.cause?.type;
    if (!standalone() || options.intuitionOnly || !isActive() || !["manual", "call", "turn-end"].includes(type)) return null;
    if (waiting) {
      if (type !== "manual" || waiting.options.cause.type === "manual") {
        return Promise.resolve({ fired: false, reason: "busy" });
      }
      waiting.resolve({ fired: false, reason: "busy" });
    }
    if (!active.speaking) active.muted = true;
    const { promise, resolve, reject } = Promise.withResolvers();
    waiting = { options, resolve, reject };
    return promise;
  }

  function resume() {
    if (!waiting) return;
    const { options, resolve, reject, canResume } = waiting;
    waiting = null;
    const manual = options.cause.type === "manual";
    if (!(closed ? canResume?.() : isActive()) || (!manual && !canSpeak())) {
      return resolve({ fired: false, reason: "inactive" });
    }
    try { Promise.resolve(fire(options, manual)).then(resolve, reject); }
    catch (error) { reject(error); }
  }

  function mute() {
    if (standalone()) active.muted = true;
    for (const turn of queue) turn.muted = true;
    if (waiting && waiting.options.cause.type !== "manual") {
      waiting.resolve({ fired: false, reason: "inactive" });
      waiting = null;
    }
  }

  function close(reason = "venue-changed", canResumeDeferred) {
    if (closed) return;
    closed = reason === "venue-closed" ? "venue-changed" : reason;
    for (const turn of [...queue]) discard(turn, closed);
    if (active) discard(active, closed);
    // 長期設定だけが変わっても、同じ場で待っている通常応答は単独推論の終了後に再開する。
    if (waiting && canResumeDeferred && !["killed", "role-changed", "venue-closed"].includes(reason)) {
      const manual = waiting.options.cause.type === "manual";
      waiting.canResume = () => {
        try { return canResumeDeferred(manual) === true; } catch { return false; }
      };
      if (waiting.canResume()) return;
      waiting.canResume = null;
    }
    resume();
  }

  return {
    offer, merge, wake, close, mute, standalone, defer,
    transcript(entry) {
      // かぶりが OFF なら、考えている間に届いた言葉で声を取り消さない（視覚直観と同じ）。
      if (standalone() && !active.speaking && entry.speaker === "you" && yieldToSpeech()) active.muted = true;
    },
    speaking() { if (standalone()) active.speaking = true; }
  };
}
