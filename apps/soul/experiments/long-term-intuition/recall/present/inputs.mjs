import assert from 'node:assert/strict'

export const windowMs = 30_000
const names = { you: '配信者', soul: 'チャッピー', screen: '画面' }

// SigLIP rows are unit vectors. Normalize again to avoid rounding differences
// in the saved float32 data when comparing adjacent seconds.
function distance(a, b) {
  assert.ok(a.length && a.length === b.length)
  let ab = 0, aa = 0, bb = 0
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i]
    aa += a[i] * a[i]
    bb += b[i] * b[i]
  }
  const cosine = ab / Math.sqrt(aa * bb)
  assert.ok(Number.isFinite(cosine), 'Invalid screen vector')
  return Math.min(2, Math.max(0, 1 - cosine))
}

function screenAt(frames, now) {
  let previous, best
  let missingFrames = 0
  const first = Math.max(0, Math.floor((now - windowMs) / 1000) * 1000 + 1000)
  for (let ms = first; ms <= now; ms += 1000) {
    const current = frames.get(ms)
    if (!current) missingFrames++
    if (current && previous) {
      const change = distance(previous, current)
      if (!best || change >= best.change) best = { change, fromMs: ms - 1000, endMs: ms }
    }
    previous = current // Never bridge an unobserved second.
  }
  if (!best) {
    return { speaker: 'screen', availableMs: now, missing: true, missingFrames,
      change: null, fromMs: null, endMs: null, text: '連続する画像がなく変化を確認できない' }
  }
  const degree = best.change < 0.1 ? '小さい' : best.change < 0.3 ? '中程度' : '大きい'
  return { ...best, speaker: 'screen', availableMs: best.endMs, missing: false, missingFrames,
    text: `区間内で最大の1秒間の変化は${degree}${missingFrames ? '（一部欠測）' : ''}` }
}

function speechEvent({ speaker, startMs, endMs, availableMs, text, pointId, fireId, partial }) {
  assert.ok(['you', 'soul'].includes(speaker) && text.trim())
  assert.ok([startMs, endMs, availableMs].every(Number.isSafeInteger) &&
    0 <= startMs && startMs < endMs && endMs <= availableMs)
  const source = speaker === 'you' ? { pointId } : { fireId, partial }
  return { ...source, speaker, startMs, endMs, availableMs, text, missing: false }
}

function render(rows, now) {
  rows.sort((a, b) => a.availableMs - b.availableMs)
  const events = rows.map((r, i) => ({ ...r, gapMs: i ? r.availableMs - rows[i - 1].availableMs : null }))
  const text = events.map(e => {
    const age = now - e.availableMs
    const when = age ? `${(age / 1000).toFixed(3)}秒前` : '今'
    return `［${when}／${names[e.speaker]}］${e.text}`
  }).join('\n')
  return { text, events, partialTranscript: true }
}

// Only the selected speaker rows are passed in. Never use rejected candidates,
// session records, future transcript statistics or a clip-wide visual baseline.
export function inputsAt({ points, supplements }, frames, index) {
  const { pointId, availableMs: now } = points[index]
  const inWindow = r => r.availableMs > now - windowMs && r.availableMs <= now
  const you = points.slice(0, index + 1).filter(inWindow).map(speechEvent)
  const soul = supplements.filter(inWindow).map(speechEvent)
  const inputs = {
    I: render([you.at(-1)], now),
    II: render([...you], now),
    III: render([...soul, ...you], now),
    IV: render([screenAt(frames, now), ...soul, ...you], now),
  }
  return { pointId, availableMs: now, inputs }
}
