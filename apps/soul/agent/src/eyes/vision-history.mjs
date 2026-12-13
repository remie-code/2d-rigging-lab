export const DEFAULT_VISION_HISTORY_FRAME_COUNT = 3;
export const DEFAULT_VISION_HISTORY_INTERVAL_MS = 500;
export const MIN_VISION_HISTORY_FRAME_COUNT = 1;
export const MAX_VISION_HISTORY_FRAME_COUNT = 6;
export const MIN_VISION_HISTORY_INTERVAL_MS = 250;
export const MAX_VISION_HISTORY_INTERVAL_MS = 5000;

// Bound the cache even if a capture produces an unusually large JPEG.
const MAX_HISTORY_BASE64_CHARS = 4 * 1024 * 1024;

export function normalizeVisionHistorySettings(settings) {
  const { frameCount, intervalMs } = settings ?? {};
  return {
    frameCount: Number.isInteger(frameCount) && frameCount >= MIN_VISION_HISTORY_FRAME_COUNT &&
      frameCount <= MAX_VISION_HISTORY_FRAME_COUNT ? frameCount : DEFAULT_VISION_HISTORY_FRAME_COUNT,
    intervalMs: Number.isInteger(intervalMs) && intervalMs >= MIN_VISION_HISTORY_INTERVAL_MS &&
      intervalMs <= MAX_VISION_HISTORY_INTERVAL_MS ? intervalMs : DEFAULT_VISION_HISTORY_INTERVAL_MS
  };
}

function captureFailed(kind, message) {
  return { error: { kind, message } };
}

function captureTime(result, startedAtMs) {
  return Number.isFinite(result.capturedAtMs) ? result.capturedAtMs : startedAtMs;
}

function toFrame(result, capturedAtMs, currentAtMs) {
  const { jpegBase64, width, height } = result;
  return { jpegBase64, width, height, capturedAtMs, offsetMs: capturedAtMs - currentAtMs };
}

function selectHistory(history, { frameCount, intervalMs }, requestedAtMs, currentAtMs) {
  const selected = [];
  for (let slot = frameCount - 1; slot > 0; slot -= 1) {
    const targetMs = requestedAtMs - slot * intervalMs;
    let nearest;
    for (const frame of history) {
      const delta = frame.capturedAtMs - targetMs;
      // Half-open slots assign every capture to at most one requested time.
      if (frame.capturedAtMs >= currentAtMs || delta < -intervalMs / 2 || delta >= intervalMs / 2) continue;
      if (!nearest || Math.abs(delta) < Math.abs(nearest.capturedAtMs - targetMs)) nearest = frame;
    }
    if (nearest) selected.push(toFrame(nearest, nearest.capturedAtMs, currentAtMs));
  }
  return selected;
}

/**
 * A venue gets a new key each time it opens. Set the source on every venue,
 * window, or settings change, and stop it when there is no active source.
 * Use the resident capture adapter so background requests skip a busy/unready
 * worker while foreground requests can use the existing fallback immediately.
 */
export function createVisionHistory({
  captureImpl,
  nowImpl = Date.now,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval
}) {
  let source = null;
  let timer = null;
  let sampling = false;
  let foreground = null;
  let history = [];
  let windowIdentity = null;
  let windowRevision = 0;

  function setWindowIdentity(identity) {
    if (identity !== windowIdentity) {
      history = [];
      windowRevision += 1;
    }
    windowIdentity = identity;
  }

  async function take(title, background, signal) {
    try {
      return await captureImpl(title, { background, includeWindowIdentity: true, includeCaptureTimestamp: true, signal });
    } catch (error) {
      return captureFailed("failed", error instanceof Error ? error.message : String(error));
    }
  }

  async function sample(forSource) {
    if (source !== forSource) return;
    const startedAtMs = nowImpl();
    const { frameCount, intervalMs } = forSource.settings;
    const maxAgeMs = (frameCount - 0.5) * intervalMs;
    history = history.filter((frame) => frame.capturedAtMs >= startedAtMs - maxAgeMs && frame.isCurrent?.() !== false);
    if (sampling || foreground) return;
    sampling = true;
    const revision = windowRevision;
    try {
      const result = await take(forSource.title, true);
      if (source !== forSource || windowRevision !== revision) return;
      if (result.error) {
        if (result.error.kind === "notFound" || result.error.kind === "minimized") setWindowIdentity(null);
        return;
      }
      setWindowIdentity(result.windowIdentity || null);
      if (!windowIdentity) return;

      const capturedAtMs = captureTime(result, startedAtMs);
      const oldestMs = capturedAtMs - maxAgeMs;
      history = history.filter((frame) => frame.capturedAtMs >= oldestMs && frame.capturedAtMs < capturedAtMs);
      if (result.jpegBase64.length > MAX_HISTORY_BASE64_CHARS) return;
      history.push({ ...toFrame(result, capturedAtMs, capturedAtMs), isCurrent: result.isCurrent });
      let chars = history.reduce((total, frame) => total + frame.jpegBase64.length, 0);
      while (history.length > frameCount || chars > MAX_HISTORY_BASE64_CHARS) {
        chars -= history.shift().jpegBase64.length;
      }
    } finally {
      sampling = false;
    }
  }

  function stop() {
    if (timer !== null) clearIntervalImpl(timer);
    timer = null;
    source = null;
    setWindowIdentity(null);
    const previousCapture = foreground;
    foreground = null;
    previousCapture?.abort();
  }

  function setSource(venueKey, title, requestedSettings, fixed = false) {
    if (venueKey == null || !title) {
      stop();
      return;
    }
    const settings = normalizeVisionHistorySettings(requestedSettings);
    if (source?.venueKey === venueKey && source.title === title &&
        source.settings.frameCount === settings.frameCount && source.settings.intervalMs === settings.intervalMs) {
      if (source.fixed !== fixed) {
        source.fixed = fixed;
        source.modeRevision += 1;
        history = [];
        windowIdentity = null;
        windowRevision += 1;
      }
      return;
    }

    stop();
    const nextSource = { venueKey, title, settings, fixed, modeRevision: 0 };
    source = nextSource;
    if (settings.frameCount > 1) {
      timer = setIntervalImpl(() => void sample(nextSource), settings.intervalMs);
      timer?.unref?.();
      void sample(nextSource);
    }
  }

  async function capture(title) {
    const currentSource = source;
    if (!currentSource || title !== currentSource.title) return captureFailed("notFound", "vision source is not active");
    if (foreground) return captureFailed("failed", "a foreground capture is already in progress");
    const request = new AbortController();
    foreground = request;
    const requestedAtMs = nowImpl();
    // Only history that is ready at the moment of the request is eligible.
    const available = history.slice();
    const sampledIdentity = windowIdentity;
    const sampledRevision = windowRevision;
    const sampledModeRevision = currentSource.modeRevision;
    try {
      const result = await take(title, false, request.signal);
      if (source !== currentSource) return captureFailed("aborted", "vision source changed during capture");
      if (result.error) {
        if (result.error.kind === "notFound" || result.error.kind === "minimized") setWindowIdentity(null);
        return result;
      }
      const identity = result.windowIdentity || null;
      const currentAtMs = captureTime(result, requestedAtMs);
      const canUseHistory = identity && identity === sampledIdentity && windowRevision === sampledRevision;
      const frames = canUseHistory
        ? selectHistory(available.filter((frame) => frame.isCurrent?.() !== false), currentSource.settings, requestedAtMs, currentAtMs)
        : [];
      if (currentSource.modeRevision === sampledModeRevision) setWindowIdentity(identity);
      frames.push(toFrame(result, currentAtMs, currentAtMs));
      return { ...result, frames };
    } finally {
      if (foreground === request) foreground = null;
    }
  }

  return { setSource, stop, capture };
}
