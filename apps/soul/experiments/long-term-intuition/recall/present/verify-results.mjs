// Read-only checks at the boundary between current inputs and matching.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clips } from './sources.mjs'

const read = file => JSON.parse(readFileSync(new URL(`../../tmp/${file}.json`, import.meta.url)))
const close = (a, b) => assert.ok(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-6,
  `Values disagree: ${a} / ${b}`)
const ids = list => list.map(c => c.experienceId)
const totals = new Map()
const pairs = [['I', 'II'], ['II', 'III'], ['III', 'IV']]

function compare(left, right, key, identical) {
  const a = left.candidates, b = right.candidates
  if (identical) {
    assert.deepEqual(ids(a), ids(b))
    for (const [i, c] of a.entries()) close(c.score, b[i].score)
  }
  const stats = totals.get(key) ?? { pairs: 0, topChanged: 0, set5Changed: 0, acceptedLeft: 0, acceptedRight: 0,
    leftOnly: 0, rightOnly: 0, reasonChanged: 0 }
  stats.pairs++
  stats.topChanged += Number(a[0].experienceId !== b[0].experienceId)
  const other = new Set(ids(b.slice(0, 5)))
  stats.set5Changed += Number(a.slice(0, 5).some(c => !other.has(c.experienceId)))
  stats.acceptedLeft += Number(left.event.accepted)
  stats.acceptedRight += Number(right.event.accepted)
  stats.leftOnly += Number(left.event.accepted && !right.event.accepted)
  stats.rightOnly += Number(!left.event.accepted && right.event.accepted)
  stats.reasonChanged += Number(left.event.reason !== right.event.reason)
  totals.set(key, stats)
}

function checkControl({ candidates, event }, last, now) {
  const elapsed = last === undefined ? null : now - last
  assert.equal(event.timeMs, now)
  assert.equal(event.sinceAcceptedMs, elapsed)
  assert.equal(event.accepted, event.reason === 'accepted')
  if (event.accepted) assert.ok(event.score >= 0.6 && (elapsed === null || elapsed >= 10_000))
  if (event.reason === 'interval') assert.ok(elapsed !== null && elapsed < 10_000 && event.score >= 0.6)
  const parts = event.contributors
  assert.ok(parts.length <= 3 && new Set(ids(parts)).size === parts.length)
  for (const [rank, part] of parts.entries()) {
    const candidate = candidates.find(c => c.experienceId === part.experienceId)
    close(part.standardScore, candidate.score)
    assert.ok(part.lastExposureMs === null || part.lastExposureMs < now)
    const penalty = part.lastExposureMs === null ? 0 : 0.75 * 2 ** ((part.lastExposureMs - now) / 30_000)
    close(part.score, (1 - penalty) / (1 + (4 / candidate.score) ** 4))
    close(part.contribution, rank ? (1 - parts[0].score) * part.score * 2 ** -rank : part.score)
  }
  close(event.score, Math.min(1, parts.reduce((sum, part) => sum + part.contribution, 0)))
}

function checkScreen(screen, now, plain, combined, raw, positions, visualZ) {
  assert.equal(screen.missing, false)
  assert.ok(screen.fromMs > now - 30_000 && screen.endMs <= now && screen.fromMs % 1000 === 0)
  assert.equal(screen.endMs - screen.fromMs, 1000)
  for (const c of combined.candidates) {
    const v = c.visual
    const i = positions.get(c.experienceId)
    for (const [method, item] of Object.entries(c.semantic)) {
      close(item.raw, raw.semantic.III[method][i].raw)
      assert.equal(item.index, raw.semantic.III[method][i].index)
    }
    close(v.before, raw.visual[i].before)
    close(v.after, raw.visual[i].after)
    assert.equal(v.index, raw.visual[i].index)
    close(v.z, visualZ[i])
    assert.equal(v.fromMs, screen.fromMs)
    assert.equal(v.endMs, screen.endMs)
    close(v.delta, v.after - v.before)
    close(v.weight, Math.min(1, screen.change))
    close(v.contribution, v.z * v.weight)
    close(c.score, c.conversationZ + v.contribution)
    const before = plain.candidates.find(p => p.experienceId === c.experienceId)
    if (before) close(c.score, before.score + v.contribution)
  }
}

for (const { clipId } of clips) {
  const source = read(`stimuli/${clipId}/manifest`)
  const present = read(`recall/present/${clipId}`)
  const inputs = read(`recall/present/${clipId}.inputs`)
  const embedding = read(`recall/embedding/${clipId}`)
  const positions = new Map(embedding.experienceIds.map((id, i) => [id, i]))
  const result = read(`recall/matching/${clipId}`)
  assert.equal(result.clipId, clipId)
  assert.equal(result.points.length, source.speech.length)
  assert.equal(inputs.windowMs, 30_000)
  const last = new Map()
  for (const [i, row] of result.points.entries()) {
    const { availableMs: now, conditions } = row
    const input = inputs.points[i]
    const raw = embedding.points[i]
    assert.equal(raw.pointId, row.pointId)
    assert.equal(raw.availableMs, now)
    assert.equal(row.pointId, `${clipId}:${i}`)
    assert.equal(row.pointId, input.pointId)
    assert.equal(now, source.speech[i].availableMs)
    assert.equal(now, input.availableMs)
    const expected = present.supplements.filter(s => s.availableMs > now - 30_000 && s.availableMs <= now)
    assert.equal(row.hasSoul, expected.length > 0)
    for (const mode of ['I', 'II', 'III', 'IV']) {
      const events = input.inputs[mode].events
      assert.ok(events.every(e => e.availableMs <= now && e.availableMs > now - 30_000))
      assert.deepEqual(events.filter(e => e.speaker === 'soul').map(e => e.fireId),
        mode === 'III' || mode === 'IV' ? expected.map(e => e.fireId) : [])
    }
    assert.equal(Object.keys(conditions).length, 20)
    for (const [key, condition] of Object.entries(conditions)) {
      const { candidates } = condition
      assert.equal(condition.event.speechIndex, i)
      assert.equal(candidates.length, 30)
      assert.equal(new Set(ids(candidates)).size, candidates.length)
      assert.ok(candidates.every((c, j) => c.rank === j + 1 && Number.isFinite(c.score) &&
        (j === 0 || c.score <= candidates[j - 1].score)))
      checkControl(condition, last.get(key), now)
      if (condition.event.accepted) last.set(key, now)
    }
    const screen = input.inputs.IV.events.find(e => e.speaker === 'screen')
    assert.equal(raw.fromMs, screen.fromMs)
    assert.equal(raw.endMs, screen.endMs)
    close(raw.change, screen.change)
    const deltas = raw.visual.map(v => v.after - v.before)
    const mean = deltas.reduce((sum, x) => sum + x, 0) / deltas.length
    const sd = Math.sqrt(deltas.reduce((sum, x) => sum + (x - mean) ** 2, 0) / deltas.length)
    const visualZ = deltas.map(x => sd ? (x - mean) / sd : 0)
    for (const [a, b] of pairs.slice(0, 2)) {
      if (input.inputs[a].text === input.inputs[b].text) {
        assert.ok(JSON.stringify(raw.semantic[a]) === JSON.stringify(raw.semantic[b]), 'Equal inputs differ')
      }
    }
    for (const method of ['A', 'B', 'C', 'D', 'E']) {
      const get = mode => conditions[`${method}-${mode}`]
      checkScreen(screen, now, get('III'), get('IV'), raw, positions, visualZ)
      for (const [a, b] of pairs) {
        const same = input.inputs[a].text === input.inputs[b].text
        assert.equal(same, a === 'I' ? input.inputs.II.events.length === 1 : a === 'II' && !row.hasSoul)
        compare(get(a), get(b), `${a}/${b} ${same ? 'same' : 'different'}`, same)
      }
    }
  }
  console.log(clipId, result.points.length, 'points checked')
}
console.table(Object.fromEntries(totals))
