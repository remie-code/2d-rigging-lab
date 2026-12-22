import { setImmediate as nextTurn } from "node:timers/promises";
import { normalizeWindowTitle } from "./window-title.mjs";
import { resolveWindowTarget, isWindowTarget } from "./window-target.mjs";
import { createWgcCapture } from "./wgc-capture.mjs";

const failure = (kind, message) => ({ error: { kind, message } });
const stale = () => failure("aborted", "Window capture is no longer current");
const missing = () => failure("notFound", "Selected window is absent or ambiguous");
const identity = (target) => isWindowTarget(target)
  ? `${target.pid}:${target.hwnd}:${target.processStartedAt}` : null;

/**
 * One active venue/VC. setSource runs before history and OCR are armed. A fixed
 * source accepts only the selected audio window. No timer takes pictures here.
 * Requests already sent to the helper are never reused for a later utterance.
 *
 * @typedef {"unset"|"waiting"|"capturing"|"minimized"|"notFound"|"ambiguous"|"failed"} CaptureState
 */
export function createWindowCaptureSession({
  resolveTarget = resolveWindowTarget, createCamera = createWgcCapture,
  onState = () => {}, now = Date.now, retryMs = 1000
} = {}) {
  let source = null;
  let snapshot = Object.freeze({ state: "unset" });
  let closing = Promise.resolve();

  function publish(state) {
    if (snapshot.state === state) return;
    snapshot = Object.freeze({ state });
    onState(snapshot);
  }

  function release(owner) {
    owner.revision++;
    const camera = owner.camera;
    owner.camera = null;
    if (camera) closing = camera.stop();
  }

  function reset() {
    const previous = source;
    source = null;
    if (!previous) return;
    previous.controller.abort();
    for (const job of previous.jobs) job.finish(stale());
    release(previous);
  }

  function stop() {
    reset();
    publish("unset");
    return closing;
  }

  function setSource(venueKey, title, fixed = false) {
    title = normalizeWindowTitle(title);
    if (venueKey == null || !title) return stop();
    if (source?.venueKey === venueKey && source.title === title && source.fixed === fixed) return;
    reset();
    source = {
      venueKey, title, fixed, pin: null, controller: new AbortController(),
      revision: 0, transitions: 0, jobs: new Set(), camera: null, running: false, retryAfter: 0
    };
    publish("waiting");
  }

  // A pin change has its own generation even when a process used the same title.
  function setAudioTarget(target, reason) {
    if (!source?.fixed) return;
    const { venueKey, title } = source;
    const pin = identity(target) && (target.title == null || target.title === title) ? target : null;
    if (identity(source.pin) !== identity(pin)) {
      reset();
      setSource(venueKey, title, true);
      source.pin = pin;
    }
    source.ambiguous = reason === "ambiguous";
    if (!pin) publish(source.ambiguous ? "ambiguous" : "notFound");
  }

  function failed(owner, result, kind = result.error.kind) {
    release(owner);
    owner.retryAfter = now() + retryMs;
    owner.failure = result;
    for (const job of owner.jobs) job.finish(result);
    publish(kind === "ambiguous" ? kind : result.error.kind === "notFound" ? "notFound" : "failed");
  }

  function attach(owner, target) {
    const camera = createCamera(target, { onEvent(event) {
      if (owner !== source || camera !== owner.camera) return;
      if (event === "lost") failed(owner, missing());
      if (event === "paused" || event === "resumed" || event === "resized") owner.transitions++;
      if (event === "paused") {
        owner.revision++;
        publish("minimized");
      }
      if (event === "resized") owner.revision++;
      if (event === "resumed" || event === "resized") publish("waiting");
    } });
    owner.camera = camera;
    owner.identity = identity(target);
    camera.closed.then(() => {
      if (source === owner && owner.camera === camera) failed(owner, failure("failed", "WGC helper exited"));
    });
  }

  async function drain(owner) {
    owner.running = true;
    try {
      while (source === owner && owner.jobs.size) {
        // Coalesce the current turn and requests queued during a previous capture.
        await nextTurn();
        if (source !== owner || !owner.jobs.size) return;
        if (!owner.camera) {
          await closing;
          if (source !== owner || !owner.jobs.size) return;
          const resolved = owner.fixed ? { target: owner.pin }
            : await resolveTarget(owner.title, { selection: owner.venueKey.selection, signal: owner.controller.signal });
          if (source !== owner || !owner.jobs.size) return;
          if (!identity(resolved.target)) {
            const kind = resolved.error?.kind;
            failed(owner, !kind || kind === "notFound" || kind === "ambiguous" ? missing() : resolved, kind);
            return;
          }
          attach(owner, resolved.target);
        }
        const camera = owner.camera;
        const { revision, transitions } = owner;
        const jobs = [...owner.jobs];
        // Any regular caller gets the usual fresh-frame wait. For OCR alone
        // the observer can use its JPEG too, with no second JPEG encode.
        const regular = jobs.filter(job => !job.observe);
        const [maxSide = 1024, secondarySide] = [...new Set(regular.map(job => job.side))];
        const sample = !regular.length;
        const result = await camera.capture({ maxSide, secondarySide, sample, gray: jobs.length > regular.length });
        if (owner !== source || camera !== owner.camera) return;
        if (result.error) {
          if (sample && result.error.kind === "gap") {
            for (const job of jobs) job.finish(result);
            continue;
          }
          if (result.error.kind !== "minimized") return failed(owner, result);
          // A later resumed/resized event can be in the very same pipe chunk.
          // Its state wins even if this await continuation has not run yet.
          if (owner.transitions === transitions) {
            owner.revision++;
            publish("minimized");
          }
          for (const job of jobs) job.finish(result);
          continue;
        }
        const { secondary, gray, ...primary } = result;
        if (primary.windowIdentity !== owner.identity ||
            (secondarySide && (secondary?.windowIdentity !== owner.identity ||
              secondary.capturedAtMs !== primary.capturedAtMs))) {
          return failed(owner, failure("failed", "Inconsistent WGC frame identity"));
        }
        if (revision !== owner.revision || snapshot.state === "minimized") {
          const result = snapshot.state === "minimized" ? failure("minimized", "Window minimized during capture") : stale();
          for (const job of jobs) job.finish(result);
          continue;
        }
        const isCurrent = () => source === owner && owner.revision === revision;
        owner.retryAfter = 0;
        owner.failure = undefined;
        publish("capturing");
        for (const job of jobs) {
          const frame = job.side === maxSide || !secondary ? primary : secondary;
          const image = job.observe ? { ...frame, gray } : frame;
          job.finish({ ...image, requestedAtMs: job.requestedAtMs, isCurrent });
        }
      }
    } catch {
      if (source === owner) failed(owner, failure("failed", "Window capture failed"));
    } finally {
      owner.running = false;
      if (owner === source && owner.jobs.size) void drain(owner);
    }
  }

  async function capture(title, { target, background = false, observe = false, signal, maxSide = 1024 } = {}) {
    if (signal?.aborted) return stale();
    if (!source || source.title !== title) return missing();
    if (maxSide !== 1024 && maxSide !== 1474) throw new RangeError("Unsupported vision or OCR size");
    if (source.fixed) {
      if (target !== undefined && (!source.pin || identity(target) !== identity(source.pin))) return stale();
      if (!source.pin) {
        publish(source.ambiguous ? "ambiguous" : "notFound");
        return missing();
      }
    } else if (target) return stale();
    const owner = source;
    if (owner.retryAfter > now() && (background || observe || maxSide === 1474)) return owner.failure;
    return new Promise((resolve) => {
      function abort() { job.finish(stale()); }
      const job = { side: maxSide, observe, requestedAtMs: now(), finish(result) {
        if (!owner.jobs.delete(job)) return;
        signal?.removeEventListener("abort", abort);
        resolve(result);
      } };
      owner.jobs.add(job);
      signal?.addEventListener("abort", abort, { once: true });
      if (!owner.running) void drain(owner);
    });
  }

  return { setSource, setAudioTarget, capture, stop, status: () => snapshot };
}
