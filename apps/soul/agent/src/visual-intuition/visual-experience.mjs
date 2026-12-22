import { createVisualObservation } from "../eyes/visual-observation.mjs";
import { createVisualIntuition } from "./visual-intuition.mjs";

/**
 * One selected window in one active venue. Keep observing while a thought is
 * pending or being spoken. onReady signals a new opportunity, never a retry.
 * take() consumes it synchronously. Recheck the snapshot's isCurrent() at
 * dispatch, even if another thought has been queued since take().
 */
export function createVisualExperience({
  captureImpl, onReady = () => {}, onReset = () => {}, onEvent = () => {},
  nowImpl = Date.now, clockImpl, setTimeoutImpl, clearTimeoutImpl,
  threshold, similarityThreshold, coefficient, onLookup
}) {
  const detector = createVisualIntuition({ threshold, similarityThreshold, coefficient, onLookup });
  let pending = null;

  // Do not send image data, window names, process identifiers or exception
  // messages to the event log.
  function log(kind, fields) {
    onEvent({ kind, atMs: nowImpl(), ...fields });
  }

  function peek() {
    if (!pending) return null;
    const { images, ...timing } = pending;
    const snapshot = images.peek();
    if (snapshot?.frames[0].tick !== timing.startTick) return null;
    return { ...timing, ...snapshot };
  }

  function take() {
    const snapshot = peek();
    if (snapshot) {
      pending.images.clearPending();
      pending = null;
    }
    return snapshot;
  }

  function reset({ keepExperience }) {
    pending = null;
    if (keepExperience) detector.resetShortTerm();
    else detector.reset();
    onReset({ keepExperience });
    log("reset", { keepExperience });
  }

  function observe({ tick, gray, images, isCurrent }) {
    const { confirmed, started } = detector.observe(tick, gray);
    if (!isCurrent()) return;
    // Expiring a held image must not discard a newer experience still forming.
    if (pending && !peek()) {
      const { startTick } = pending;
      pending = null;
      images.clearPending();
      onReset({ keepExperience: true });
      log("expired", { startTick });
      if (!isCurrent()) return;
    }

    if (confirmed) {
      const { startTick, confirmedTick, retained, count, effectiveCount, comparable } = confirmed;
      const available = images.confirm(startTick, retained);
      const kind = !retained ? "suppressed" : !available ? "unavailable" : pending ? "merged" : "ready";
      if (kind === "ready") pending = { images, startTick, confirmedTick, readyAtMs: nowImpl() };
      log(kind, { startTick, confirmedTick, count, effectiveCount, comparable });
      if (kind === "ready" && pending && isCurrent()) onReady();
    }

    // A new experience can start on the very tick the previous one closes.
    if (started && isCurrent()) {
      images.begin(started.startTick);
      log("started", { startTick: started.startTick });
    }
  }

  const observation = createVisualObservation({
    captureImpl, nowImpl, clockImpl, setTimeoutImpl, clearTimeoutImpl,
    onTick: observe, onReset: reset, onError: () => log("failed")
  });

  return { setSource: observation.setSource, stop: observation.stop, peek, take, stats: detector.stats };
}
