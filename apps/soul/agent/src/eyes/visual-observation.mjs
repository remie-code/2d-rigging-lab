import { GRAY_BYTES } from "./wgc-capture.mjs";
import { normalizeWindowTitle } from "./window-title.mjs";

const STEP_MS = 100;
const MAX_LAG_MS = 200;
// On the Windows fixture the WGC timestamp (precise system time + QPC)
// led Date.now() by 1–7 ms on 16/200 frames. Allow up to one 16 ms clock
// step in that direction only. Keep the original time for expiry and dedup.
const MAX_CLOCK_LEAD_MS = 16;
const MAX_FRAME_AGE_MS = 10_000; // Same limit as the WGC static-frame refresh.
const MAX_HOLD_MS = 90_000;
// How long a hold waits, unreadable, for a stale picture to be replaced.
// Covers a static-frame refresh, or one capture timeout and its retry.
const MAX_HOLD_GAP_MS = 5000;
const MAX_JPEG_CHARS = 2 * 1024 * 1024;
const MAX_HOLDS = 4; // Evict the oldest, so a forgotten release cannot block a new moment.

function fresh(frame, now, maxAge = MAX_FRAME_AGE_MS) {
  const age = now - frame.capturedAtMs;
  return age >= -MAX_CLOCK_LEAD_MS && age < maxAge;
}

// One experience under evaluation and one pending thought. Keep the onset,
// a sample from the middle, and the newest distinct WGC frame for each.
// A later retained onset can become the middle of a longer pending sequence.
// External holds are separate: each pins one onset, and all share the latest
// picture. They end with the window generation, not with a thought.
function createImages(isCurrent, now) {
  let current, active, pending, latest;
  const holds = new Map();

  function valid(sequence) {
    const time = now();
    return sequence && isCurrent() && fresh(sequence.first, time, MAX_HOLD_MS) && fresh(sequence.last, time);
  }

  // When a static window's picture reaches the age limit, the helper returns
  // a gap and redraws for a later request. Keep the onsets across that gap.
  // peek() stays null meanwhile, so a stale picture never passes for now.
  function advanceHolds() {
    const time = now();
    if (latest && !fresh(latest, time, MAX_FRAME_AGE_MS + MAX_HOLD_GAP_MS)) latest = null;
    for (const [key, first] of holds) {
      if (!latest || !isCurrent() || !fresh(first, time, MAX_HOLD_MS)) holds.delete(key);
    }
    if (current && (!latest || current.capturedAtMs > latest.capturedAtMs)) latest = current;
  }

  // Pin the newest picture already captured. Never substitute a later one.
  function hold() {
    const key = {};
    if (latest && valid({ first: latest, last: latest })) {
      if (holds.size >= MAX_HOLDS) holds.delete(holds.keys().next().value);
      holds.set(key, latest);
    }
    return {
      peek() {
        const first = holds.get(key), last = latest;
        if (!first || !last || !valid({ first, last })) return null;
        // A static window is captured again with a new time. It is still one picture.
        const frames = last.jpegBase64 === first.jpegBase64 ? [first] : [first, last];
        const end = frames.at(-1).capturedAtMs;
        return {
          frames: frames.map(frame => ({ ...frame, offsetMs: frame.capturedAtMs - end })),
          isCurrent: () => valid({ first, last })
        };
      },
      release() { holds.delete(key); }
    };
  }

  function advance(tick, result) {
    current = null;
    if (!valid(active)) active = null;
    if (!valid(pending)) pending = null;
    if (!result) return;
    const { jpegBase64, width, height, capturedAtMs } = result;
    if (!jpegBase64 || jpegBase64.length > MAX_JPEG_CHARS) return;
    current = { tick, jpegBase64, width, height, capturedAtMs };
    for (const sequence of [active, pending]) {
      if (!sequence || capturedAtMs <= sequence.last.capturedAtMs) continue;
      if (!sequence.middle && tick - sequence.first.tick >= 10) sequence.middle = current;
      sequence.last = current;
    }
  }

  const images = {
    begin(startTick) {
      active = current && current.tick === startTick && isCurrent() ? { first: current, last: current } : null;
      return Boolean(active);
    },
    confirm(startTick, retained) {
      const candidate = active;
      active = null;
      if (!retained || !valid(candidate) || candidate.first.tick !== startTick) return false;
      if (!valid(pending)) pending = candidate;
      else if (candidate.first.capturedAtMs > pending.first.capturedAtMs) pending.middle = candidate.first;
      return true;
    },
    peek() {
      if (!valid(pending)) return null;
      const { first, middle, last } = pending;
      const frames = [first];
      if (middle && middle.capturedAtMs < last.capturedAtMs) frames.push(middle);
      if (last !== first) frames.push(last);
      return {
        frames: frames.map(frame => ({ ...frame, offsetMs: frame.capturedAtMs - last.capturedAtMs })),
        // Consumption and revocation are separate. Check again at provider dispatch.
        isCurrent: () => valid({ first, last })
      };
    },
    clearPending() { pending = null; }
  };

  function clear() { current = active = pending = null; }
  return {
    images, hold, clear,
    advance(tick, result) {
      advance(tick, result);
      advanceHolds();
    },
    clearHolds: () => holds.clear(),
    release() {
      clear();
      latest = null;
      holds.clear();
    }
  };
}

/**
 * The supplied capture is the live, selected-window path (never manual Fire).
 * onTick is synchronous. Confirm the previous experience before beginning a new
 * one on the same tick. Tick numbers may jump after a stall. Every onReset
 * revokes the image generation and short-term observations. When keepExperience
 * is true the last known window and its tick clock survive until revalidated.
 */
export function createVisualObservation({
  captureImpl, onTick, onReset = () => {}, onError = () => {},
  sampleContext = () => null,
  nowImpl = Date.now, clockImpl = () => performance.now(),
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout
}) {
  let source = null;

  function generation(owner, start) {
    const state = { start, lease: null };
    state.isCurrent = () => source === owner && owner.state === state && state.lease?.() !== false;
    Object.assign(state, createImages(state.isCurrent, nowImpl));
    return state;
  }

  function stop() {
    const old = source;
    if (!old) return;
    source = null;
    clearTimeoutImpl(old.timer);
    old.controller.abort();
    old.state.release();
    onReset({ keepExperience: false });
  }

  function reportFailure(owner) {
    if (source !== owner || owner.failed) return;
    owner.failed = true;
    // A helper error can contain window details. Never forward its message.
    onError(new Error("Visual observation failed"));
  }

  function deliver(owner, slot, result, context) {
    let state = owner.state;
    const valid = result && !result.error && result.windowIdentity && result.isCurrent?.() !== false &&
      result.gray instanceof Uint8Array && result.gray.length === GRAY_BYTES && fresh(result, nowImpl());
    // The lease can expire while minimized or resized without changing the
    // window. Keep the last verified identity across gaps. Compare it BEFORE
    // handing a recovered frame to the detector, even for a reused title.
    const changed = Boolean(valid && owner.identity && owner.identity !== result.windowIdentity);
    const revoked = !state.isCurrent() || (state.lease &&
      ["notFound", "minimized", "aborted"].includes(result?.error?.kind));
    if (changed || revoked) {
      state.release();
      state = owner.state = generation(owner, changed ? slot : state.start);
      onReset({ keepExperience: !changed });
      if (source !== owner) return;
    }

    const tick = slot - state.start;
    if (valid) {
      owner.identity = result.windowIdentity;
      state.lease = result.isCurrent ?? (() => true);
    }
    state.advance(tick, valid ? result : null);
    onTick({ tick, gray: valid ? result.gray : null, images: state.images, isCurrent: state.isCurrent, context });
    if (valid) owner.failed = false;
  }

  async function sample(owner, planned) {
    if (source !== owner) return;
    // Anchor to the start time rather than accumulating timer/encode drift.
    // Never queue captures behind a slow lookup or replay missed observations.
    const elapsed = () => clockImpl() - owner.start;
    const slot = Math.max(planned, Math.floor(elapsed() / STEP_MS));
    const context = sampleContext();
    let result;
    try {
      result = await captureImpl(owner.title, { observe: true, background: true, signal: owner.controller.signal });
    } catch {
      result = { error: { kind: "failed" } };
    }
    // The session repeats a failed result during its retry interval. Report
    // once per outage, including slow timeouts, until a valid frame returns.
    if (result?.error && !["gap", "minimized", "aborted", "notFound"].includes(result.error.kind)) {
      reportFailure(owner);
    }
    if (source !== owner) return;
    try {
      if (elapsed() - slot * STEP_MS >= MAX_LAG_MS) result = null;
      deliver(owner, slot, result, context);
    } catch {
      reportFailure(owner);
    }
    if (source !== owner) return;
    const next = slot + 1;
    owner.timer = setTimeoutImpl(() => void sample(owner, next), Math.max(0, Math.ceil(next * STEP_MS - elapsed())));
    owner.timer?.unref?.();
  }

  function setSource(venueKey, title) {
    title = normalizeWindowTitle(title);
    if (venueKey == null || !title) return stop();
    if (source?.venueKey === venueKey && source.title === title) return;
    stop();
    const owner = source = {
      venueKey, title, identity: null, failed: false, start: clockImpl(), controller: new AbortController()
    };
    owner.state = generation(owner, 0);
    void sample(owner, 0);
  }

  return {
    setSource, stop,
    clearImages: () => source?.state.clear(), // Keeps external holds.
    hold: () => source?.state.hold() ?? null,
    clearHolds: () => source?.state.clearHolds()
  };
}
