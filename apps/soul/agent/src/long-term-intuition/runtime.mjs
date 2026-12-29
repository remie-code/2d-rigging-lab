import { observeLongTermConversation } from "../mind/long-term-conversation.mjs";
import { createDiaryIndex } from "./diary-index.mjs";
import { createLongTermMatcher } from "./matcher.mjs";
import { longTermIntuitionDiagnostic } from "./diagnostics.mjs";

/**
 * One owner per active venue. All expensive work runs after start returns.
 * The caller advances generation on changes to the venue or transcript.
 */
export function createLongTermRuntime({
  onDiagnostic, createIndex = createDiaryIndex, now = Date.now,
  pollMs = 30_000, retryMs = 5_000, ...indexOptions
} = {}) {
  let session = null;
  let closed = false;

  function diagnostic(s, event) {
    const value = longTermIntuitionDiagnostic({
      atMs: now(), ...event, venue: s.venue, generation: s.generation
    });
    try {
      if (value) Promise.resolve(onDiagnostic?.(value)).catch(() => {});
    } catch { /* Diagnostics must not affect subscriptions. */ }
  }

  function live(s) {
    if (closed || !s || session !== s) return false;
    try { return s.isActive() === true; } catch { return false; }
  }

  function invalidate(s) {
    s.ready = false;
    s.issued = new WeakSet();
  }

  function schedule(s) {
    if (session !== s || s.busy) return;
    clearTimeout(s.timer);
    const delay = s.ready ? pollMs : Math.min(300_000, retryMs * 2 ** Math.min(s.retries++, 8));
    s.timer = setTimeout(() => maintain(s), delay);
    s.timer.unref?.();
  }

  function makeIndex() {
    const index = createIndex({
      ...indexOptions,
      onStatus(event) {
        const s = session;
        if (s?.index !== index) return;
        if (event.state === "failed" && !s.fault) {
          invalidate(s);
          s.fault = true;
          schedule(s);
        }
        diagnostic(s, event);
      }
    });
    return index;
  }

  function connect(s) {
    // Keep the exposure history across an update, but invalidate every lookup
    // still in flight when the index stopped being usable.
    const guarded = (method, stale) => async (...args) => {
      const issued = s.issued;
      const value = await s.index[method](...args);
      return issued === s.issued && s.ready && live(s) ? value : stale;
    };
    const { venue, roleId, generation, place, threshold, buffer } = s;
    const matcher = createLongTermMatcher({
      venue, roleId, generation, place, threshold, now,
      index: { match: guarded("match", { ok: false, reason: "stale-source" }),
        readPassage: guarded("readPassage", false) },
      isActive: () => s.ready && live(s),
      onDiagnostic: event => { if (session === s) diagnostic(s, event); },
      onOccurrence(occurrence) {
        if (!s.ready || !live(s)) return;
        s.issued.add(Object.freeze(occurrence));
        return s.onOccurrence?.(occurrence);
      }
    });
    s.unsubscribe = observeLongTermConversation({
      venue, roleId, generation, buffer,
      onUtterance: row => {
        if (s.ready && live(s)) return matcher.observe(row);
      }
    });
    s.matcher = matcher;
  }

  async function maintain(s) {
    if (session !== s || s.busy) return;
    s.busy = true;
    try {
      if (!live(s)) return;
      if (!s.place || s.place.roleId !== s.roleId) {
        invalidate(s);
        diagnostic(s, { kind: "index", state: "failed", reason: "memory-unavailable" });
        return;
      }
      s.index ??= makeIndex();
      if (s.ready && !await s.index.needsRefresh(s.place) && s.ready) return;
      if (!live(s)) return;
      invalidate(s);
      s.fault = false;
      const result = await s.index.refresh(s.place);
      if (!live(s) || !result.ok || s.fault) return;
      if (!s.matcher) connect(s);
      s.ready = true;
      s.retries = 0;
    } catch {
      invalidate(s);
      if (session === s) diagnostic(s, { kind: "index", state: "failed", reason: "index-failed" });
    } finally {
      s.busy = false;
      if (session === s) {
        if (live(s)) schedule(s);
        else stop();
      }
    }
  }

  function detach(reuse) {
    const s = session;
    if (!s) return;
    session = null;
    invalidate(s);
    clearTimeout(s.timer);
    s.unsubscribe?.();
    s.matcher?.close();
    if (!reuse) {
      s.index?.close();
      diagnostic(s, { kind: "worker", state: "stopped" });
      diagnostic(s, { kind: "index", state: "stopped" });
    }
  }

  function stop() {
    detach(false);
  }

  function isActive(occurrence) {
    const s = session;
    return Boolean(s?.ready && s.issued.has(occurrence) && live(s) &&
      s.venue === occurrence.venue && s.roleId === occurrence.roleId &&
      s.place.roleId === s.roleId && s.generation === occurrence.generation);
  }

  return {
    start({ venue, roleId, generation, buffer, place, threshold, isActive = () => true, onOccurrence }) {
      if (closed) return false;
      const reuse = session?.ready && session.roleId === roleId && session.place.dir === place?.dir
        ? session.index : null;
      detach(Boolean(reuse));
      const s = { venue, roleId, generation, buffer, place, threshold, isActive, onOccurrence,
        index: reuse, ready: false, retries: 0 };
      session = s;
      queueMicrotask(() => maintain(s));
      return true;
    },
    isActive,
    async isCurrent(occurrence) {
      const s = session;
      if (!isActive(occurrence)) return false;
      try {
        if (await s.index.isCurrent(s.place, occurrence) === true) return isActive(occurrence);
      } catch {
        // A failed validation cannot be revived by a later synchronous check.
      }
      s.issued.delete(occurrence);
      return false;
    },
    stop,
    close() {
      closed = true;
      stop();
    }
  };
}
