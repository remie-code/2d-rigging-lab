export function makePlan([mode, target, seconds = "10", ...extra]) {
  if (!["native", "browser"].includes(mode) || !["self", "chappy", "both"].includes(target) ||
      !["10", "60"].includes(seconds) || extra.length) {
    throw new Error("Usage: node run.mjs native|browser self|chappy|both [10|60]");
  }
  const [width, height] = mode === "native" ? [1127, 920] : [800, 600];
  return {
    mode, width, height, models: target === "both" ? ["self", "chappy"] : [target],
    warmupMs: 2000, measureMs: Number(seconds) * 1000, fps: 60
  };
}

// Both clocks advance through missed slots. Only one newest input is offered per slot.
export function createReplay(frames, { periodMs, offsetMs }, { fps, warmupMs }) {
  let timestamp = 0;
  const times = frames.map(frame => timestamp += frame.deltaTimeMs);
  let previousSlot = -1, previousSequence = -1;
  return elapsedMs => {
    // Allow 1 ps for rounding of both 60 Hz slots and accumulated W0 deltas.
    // Keep the original source timestamps for Stage physics.
    const boundaryMs = elapsedMs + 1e-9;
    const slot = Math.floor((boundaryMs + warmupMs) * fps / 1000);
    if (slot <= previousSlot) return null;
    previousSlot = slot;
    const time = offsetMs + boundaryMs;
    const cycle = Math.floor(time / periodMs);
    const localMs = time - cycle * periodMs;
    let lo = 0, hi = times.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid] <= localMs) lo = mid;
      else hi = mid;
    }
    const sequence = cycle * frames.length + lo;
    if (sequence <= previousSequence) return null;
    previousSequence = sequence;
    return {
      sequence, frameIndex: lo, slot, sourceFrameTimestampMs: cycle * periodMs + times[lo],
      parameterValues: frames[lo].parameterValues
    };
  };
}

export function checkRender(before, after) {
  for (const key of ["liveRenderInputEvaluationDurationSampleCount", "scheduledRenderCount",
    "poseEvaluationDurationSampleCount", "compiledRenderFrameCount", "runtimeModelInstanceCacheHitCount"]) {
    if (after[key] !== before[key] + 1) throw new Error("Expected one live render: " + key);
  }
}
