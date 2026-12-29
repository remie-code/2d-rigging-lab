import { readFile } from 'node:fs/promises'
import { timeline } from './read.mjs'

const json = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'))
const clips = await json('stimuli/clips.json')
const earlier = 'month-earlier'
const recent = 'previous-day'

export function speechKeys(speech) {
  const first = new Map()
  let last = -1
  return speech.map(({ text, speaker, endMs, availableMs }, i) => {
    if (speaker !== 'you' || endMs > availableMs || availableMs < last) throw new Error('Unexpected utterance')
    last = availableMs
    const key = text.normalize('NFKC')
    if (!first.has(key)) first.set(key, i)
    return first.get(key)
  })
}

// The reference is the *start* of the current run, not the preceding frame.
// A return to an older scene after a change starts a fresh run.
export function frameKeys(vectors) {
  let anchor
  let start
  return vectors.map((v, i) => {
    if (!v || (anchor && anchor.length !== v.length)) throw new Error('Invalid frame vector')
    let dot = 0, norm = 0
    for (let j = 0; j < v.length; j++) {
      norm += v[j] ** 2
      if (anchor) dot += v[j] * anchor[j]
    }
    if (!(Math.abs(norm - 1) < 0.001)) throw new Error('Invalid frame norm')
    if (!anchor || dot < 0.95) {
      anchor = v
      start = i * 1000
    }
    return start
  })
}

async function readFrames() {
  const [{ ids, dim }, buffer] = await Promise.all([
    json('tmp/vision/frames.json'),
    readFile(new URL('../tmp/vision/frames.f32', import.meta.url)),
  ])
  if (dim !== 768 || ids.length * dim * 4 !== buffer.length || new Set(ids).size !== ids.length) {
    throw new Error('Invalid frame matrix')
  }
  const vectors = new Map(ids.map((id, i) => [id, Float32Array.from({ length: dim },
    (_, j) => buffer.readFloatLE((i * dim + j) * 4))]))
  return new Map(clips.map(clip => {
    const samples = Array.from({ length: clip.durationMs / 1000 }, (_, i) => vectors.get(clip.clipId + ':' + i * 1000))
    return [clip.clipId, frameKeys(samples)]
  }))
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

function zeroVariance(row, basis) {
  const stats = basis === earlier ? row.earlierStats : row.stats
  const parts = row.method === 'combined' ? [stats.semantic, stats.visual] : [stats]
  if (parts.some(s => !Number.isFinite(s?.mean) || !Number.isFinite(s?.std) || s.std < 0)) {
    throw new Error('Invalid matching distribution')
  }
  return parts.every(s => s.std === 0)
}

async function loadSource(read, clip, snapshot) {
  const { clipId } = clip
  const [data, source] = await Promise.all([
    read(`tmp/matching/${clipId}/${snapshot}.json`),
    read(`tmp/memory/${clipId}/${snapshot}.json`),
  ])
  if (data.clipId !== clipId || data.snapshot !== snapshot || source.clipId !== clipId ||
      source.snapshot !== snapshot || source.broadcastDate !== clip.broadcastDate ||
      !data.commit || data.commit !== source.commit) throw new Error('Mismatched matching revision')
  return data
}

function view(data, manifest, method, grain, basis, speech, frames) {
  const { clipId, snapshot, commit } = data
  const rows = [...timeline(data, method, grain, basis)]
  const visual = method === 'visual'
  if (rows.length !== (visual ? manifest.durationMs / 1000 : manifest.speech.length)) {
    throw new Error('Incomplete matching timeline')
  }
  for (const [i, row] of rows.entries()) {
    const ms = visual ? i * 1000 : manifest.speech[i].availableMs
    const frame = visual || method === 'combined' ? Math.floor(ms / 1000) * 1000 : null
    if (row.timeMs !== ms || row.speechIndex !== (visual ? null : i) || row.frameMs !== frame ||
        !Number.isSafeInteger(ms) || ms < 0 || ms >= manifest.durationMs) throw new Error('Unexpected stimulus time')
    if (method === 'combined' && snapshot === recent && basis === earlier && !row.earlierCandidates) {
      throw new Error('Missing earlier calibration')
    }
    row.zeroVariance = zeroVariance(row, basis)
    row.speechKey = visual ? null : speech[i]
    row.frameKey = frame === null ? null : frames[frame / 1000]
  }
  return { clipId, snapshot, commit, rows }
}

// A loader covers one immutable preparation run. Share pending reads as well
// as their results. Rebuild the loader after replacing the local artifacts.
export function createPairLoader(read = json, readFrameKeys = readFrames) {
  const sources = new Map()
  const views = new Map()
  let runs
  return async function load(clipId, method, grain, basis = 'snapshot') {
    const clip = clips.find(c => c.clipId === clipId)
    if (!clip || !['lexical', 'semantic', 'visual', 'combined'].includes(method) ||
        !['moment', 'sequence', 'episode'].includes(grain) || !['snapshot', earlier].includes(basis)) {
      throw new RangeError('Unknown matching configuration')
    }
    const key = [clipId, method, grain, basis].join('/')
    if (views.has(key)) return views.get(key)
    if (!sources.has(clipId)) {
      const pending = Promise.all([loadSource(read, clip, earlier), loadSource(read, clip, recent),
        read(`tmp/stimuli/${clipId}/manifest.json`)]).catch(error => {
        sources.delete(clipId)
        throw error
      })
      sources.set(clipId, pending)
    }
    const [old, current, manifest] = await sources.get(clipId)
    if (Object.keys(clip).some(k => manifest[k] !== clip[k])) throw new Error('Mismatched recording')
    let frames
    if (method === 'visual' || method === 'combined') {
      runs ??= readFrameKeys().catch(error => {
        runs = undefined
        throw error
      })
      frames = (await runs).get(clipId)
      if (frames?.length !== manifest.durationMs / 1000) throw new Error('Missing frame references')
    }
    if (views.has(key)) return views.get(key)
    const speech = speechKeys(manifest.speech)
    const pair = freeze({
      basis, method, grain,
      earlier: view(old, manifest, method, grain, basis, speech, frames),
      recent: view(current, manifest, method, grain, basis, speech, frames),
    })
    views.set(key, pair)
    return pair
  }
}

const load = createPairLoader()
export async function loadPair(clipId, method, grain, basis = 'snapshot') {
  return load(clipId, method, grain, basis)
}
