export const sources = {
  arknights: { id: 'vkh4GyY60zQ', start: 300 },
  elden: { id: '5hOi1tQzVpw', start: 3710 },
  endfield: { id: 'F-zEf76pwH8', start: 700 },
}

export const replay = { width: 960, height: 540 }
export const crop = { x: 124, y: 12, width: 712, height: 400 }
export const observation = { width: 320, height: 180, columns: 16, rows: 9 }
// Half-open cell ranges. The lower corners overlap animated avatars.
export const masks = [
  { x: 0, y: 3, width: 3, height: 6 },
  { x: 13, y: 3, width: 3, height: 6 },
]

export function cellRect(col, row) {
  const width = crop.width / observation.columns
  const height = crop.height / observation.rows
  return { x: crop.x + col * width, y: crop.y + row * height, width, height }
}

export function isMasked(col, row) {
  return masks.some(r => col >= r.x && col < r.x + r.width && row >= r.y && row < r.y + r.height)
}

// One sample per 100 ms, on the archive clock. A stale image is a gap.
export function frameTimes(start, duration, pts) {
  const times = []
  let next = 0
  for (let tick = 0; tick < duration * 10; tick++) {
    const now = start * 1e6 + tick * 100000
    while (next < pts.length && pts[next] <= now) next++
    const time = pts[next - 1]
    times.push(now - time < 100000 ? time : null)
  }
  return times
}
