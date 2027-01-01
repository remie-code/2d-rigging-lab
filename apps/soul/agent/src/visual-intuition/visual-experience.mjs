import { createVisualObservation } from "../eyes/visual-observation.mjs";
import { createVisualIntuition } from "./visual-intuition.mjs";
import { createScreenGaze } from "./screen-gaze.mjs";
import { RECENT } from "./detector.mjs";

/**
 * One selected window in one active venue. Keep observing while a thought is
 * pending or being spoken. onReady signals a new opportunity, never a retry.
 * take() consumes it synchronously. Recheck the snapshot's isCurrent() at
 * dispatch, even if another thought has been queued since take().
 */
export function createVisualExperience({
  captureImpl, onReady = () => {}, onReset = () => {}, onEvent = () => {},
  nowImpl = Date.now, clockImpl, setTimeoutImpl, clearTimeoutImpl,
  threshold, similarityThreshold, coefficient, onLookup, getGazeTarget = () => null
}) {
  const detector = createVisualIntuition({ threshold, similarityThreshold, coefficient, onLookup });
  const reflex = createScreenGaze();
  let thinking = true, gaze = false;
  let thoughtRevision = 0, gazeGeneration = 0, seq = 0;
  let target = null, firstTargetTick = 0;
  let pending = null;

  function clearGaze() {
    if (target && seq > 0) void target({ op: "clear", generation: gazeGeneration, seq: seq++ });
    target = null;
    gazeGeneration++;
    seq = 0;
    reflex.reset();
  }

  function setModes(next) {
    if (gaze !== next.gaze) {
      clearGaze();
      gaze = next.gaze;
    }
    if (thinking !== next.thinking) {
      thinking = next.thinking;
      thoughtRevision++;
      pending = null;
      observation.clearImages();
      detector.resetThoughts();
      onReset({ keepExperience: false });
    }
  }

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
    const revision = thoughtRevision;
    return { ...timing, ...snapshot, isCurrent: () => revision === thoughtRevision && snapshot.isCurrent() };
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
    clearGaze();
    pending = null;
    if (keepExperience) detector.resetShortTerm();
    else detector.reset();
    onReset({ keepExperience });
    log("reset", { keepExperience });
  }

  function observe({ tick, gray, images, isCurrent, context }) {
    const think = thinking && context.thoughtRevision === thoughtRevision;
    const { confirmed, started } = detector.observe(tick, gray, {
      thinking: think,
      onScores(scores) {
        if (!gaze || !isCurrent() || context.gazeGeneration !== gazeGeneration) return;
        const live = getGazeTarget();
        if (target && (live !== target || !gray || (!scores && seq > 0))) clearGaze();
        if (!live || context.target !== live || !gray) return;
        if (!target) {
          target = live;
          firstTargetTick = tick;
        }
        // The detector averages three differences. Wait until none came
        // from before this target existed, without resetting the thinking path.
        if (!scores || tick - firstTargetTick < RECENT) return;
        const point = reflex.observe(tick, scores);
        if (point) void target({ op: "set", generation: gazeGeneration, seq: seq++, ...point });
      }
    });
    if (!think || !isCurrent()) return;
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
    sampleContext: () => ({ thoughtRevision, gazeGeneration, target: gaze ? getGazeTarget() : null }),
    onTick: observe, onReset: reset, onError: () => log("failed")
  });

  return { setSource: observation.setSource, stop: observation.stop, setModes, peek, take, stats: detector.stats };
}
