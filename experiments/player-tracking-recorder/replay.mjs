// Select the latest sample at or before the cursor. Keep the initial silence.
export function at(frames, ms) {
  return frames.findLast(frame => frame.ms <= ms)
}

export function replay(take, emit, repeat, done, clock = () => performance.now(), schedule = setTimeout) {
  let origin = clock(), index = 0, handle
  function advance() {
    const elapsed = clock() - origin
    while (take.frames[index]?.ms <= elapsed) emit(take.frames[index++])
    if (elapsed >= take.durationMs) {
      if (!repeat()) return done()
      origin += take.durationMs
      index = 0
    }
    const next = take.frames[index]?.ms ?? take.durationMs
    handle = schedule(advance, Math.max(0, origin + next - clock()))
  }
  advance()
  return () => clearTimeout(handle)
}
