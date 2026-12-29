import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { comparisonPoints, verifyArtifact } from '../contract/contract.mjs'
import { inputsAt, windowMs } from './inputs.mjs'
import { clips, output } from './sources.mjs'

const json = file => JSON.parse(readFileSync(file))
function loadFrames() {
  const metadata = new URL('../../tmp/vision/frames.json', import.meta.url)
  const vectors = new URL('../../tmp/vision/frames.f32', import.meta.url)
  if (!existsSync(metadata) && !existsSync(vectors)) return new Map()
  const { ids, dim } = json(metadata)
  const bytes = readFileSync(vectors)
  assert.equal(dim, 768)
  assert.equal(bytes.length, ids.length * dim * 4)
  assert.equal(new Set(ids).size, ids.length)
  const floats = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  return new Map(ids.map((id, i) => [id, floats.subarray(i * dim, (i + 1) * dim)]))
}

const verify = process.argv.includes('--verify')
const allFrames = loadFrames()
for (const clip of clips) {
  const { clipId } = clip
  const manifest = json(new URL(`../../tmp/stimuli/${clipId}/manifest.json`, import.meta.url))
  const present = json(join(output, `${clipId}.json`))
  verifyArtifact('present', present, clip, comparisonPoints(clip, manifest))
  const accepted = present.audit.filter(a => a.status === 'accepted').map(a => a.fireId)
  assert.deepEqual(present.supplements.map(s => s.fireId), accepted)
  assert.ok(present.supplements.every(s => s.speaker === 'soul' && s.availableMs < clip.durationMs))
  assert.equal(manifest.stepMs, 100)
  const frames = new Map()
  for (let ms = 0; ms < clip.durationMs; ms += 1000) {
    const row = allFrames.get(`${clipId}:${ms}`)
    if (!row) continue
    const ptsUs = manifest.ptsUs[ms / manifest.stepMs]
    const lagUs = (clip.startMs + ms) * 1000 - ptsUs
    assert.ok(Number.isSafeInteger(ptsUs) && lagUs >= 0 && lagUs < 100_000, 'Stale or future image')
    frames.set(ms, row)
  }
  const points = present.points.map((_, i) => inputsAt(present, frames, i))
  const single = points.filter(p => p.inputs.II.events.length === 1)
  assert.ok(single.every(p => JSON.stringify(p.inputs.I) === JSON.stringify(p.inputs.II)), 'Single utterance differs')
  console.log(clipId, 'identical single I/II:', single.length, single.map(p => p.pointId).join(' '))
  const artifact = { schemaVersion: 1, clipId, windowMs, points }
  const target = join(output, `${clipId}.inputs.json`)
  if (verify) {
    const saved = json(target)
    assert.ok(JSON.stringify(saved) === JSON.stringify(artifact), 'Stale current inputs')
    for (const [index, point] of points.entries()) {
      const now = point.availableMs
      const replace = s => s.availableMs <= now ? s : { ...s, text: '未確定の別文' }
      const otherSpeech = {
        points: present.points.map(replace), supplements: present.supplements.map(replace),
      }
      const otherFrames = new Map([...frames].map(([ms, vector]) => {
        if (ms <= now) return [ms, vector]
        const replacement = new Float32Array(vector.length)
        replacement[0] = ms % 2000 ? 1 : -1
        return [ms, replacement]
      }))
      const expected = JSON.stringify(point)
      assert.ok(JSON.stringify(inputsAt(otherSpeech, frames, index)) === expected, 'Future speech affected input')
      assert.ok(JSON.stringify(inputsAt(present, otherFrames, index)) === expected, 'Future frame affected input')
      for (const { events } of Object.values(point.inputs)) {
        assert.ok(events.every(e => e.availableMs <= now && e.availableMs > now - windowMs))
      }
      const screen = point.inputs.IV.events.find(e => e.speaker === 'screen')
      if (!screen.missing) {
        assert.ok(frames.has(screen.fromMs) && frames.has(screen.endMs))
        assert.ok(screen.fromMs > now - windowMs && screen.endMs === screen.availableMs)
        assert.equal(screen.endMs - screen.fromMs, 1000)
      }
    }
    console.log(clipId, points.length, 'saved inputs and future substitutions verified')
  } else {
    writeFileSync(target, JSON.stringify(artifact, null, 2))
  }
  const changed = points.filter(p => p.inputs.II.text !== p.inputs.III.text)
  console.log(clipId, points.length, 'points,', frames.size, 'images, II/III differ:', changed.length,
    changed.map(p => p.pointId).join(' '))
}
