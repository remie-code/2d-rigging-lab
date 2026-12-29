import { readFile } from 'node:fs/promises'
import { createPairLoader } from '../matching/load.mjs'
import { cutoffs } from '../memory/prepare.mjs'

const json = async file => JSON.parse(await readFile(new URL('../' + file, import.meta.url), 'utf8'))
const recordings = await json('stimuli/clips.json')
export const clips = new Map(recordings.map(c => [c.clipId, c]))

// Only sources that participated in a saved ranking may be looked up. Never
// use a path from the browser (or even a diary path) to open a document.
export function sourceIndex(clip, snapshot, memory, passages, matches) {
  const { clipId, broadcastDate } = clip
  const { commit, cutoffExclusive, committedAt } = memory
  if (!commit || [memory, passages, matches].some(data => data.clipId !== clipId ||
      data.snapshot !== snapshot || data.commit !== commit || data.unavailable) ||
      memory.broadcastDate !== broadcastDate || cutoffExclusive !== cutoffs(broadcastDate)[snapshot] ||
      !(Date.parse(committedAt) < Date.parse(cutoffExclusive))) throw new Error('Mismatched snapshot')
  const docs = new Map(memory.documents.map(d => [d.path, d]))
  const entries = new Map(passages.experiences.map(e => [e.id, e]))
  if (entries.size !== passages.experiences.length || docs.size !== memory.documents.length) {
    throw new Error('Non-unique source')
  }
  const allowed = new Set()
  for (const row of matches.results) {
    for (const list of [row.candidates, row.earlierCandidates ?? []]) {
      for (const { id, experienceId } of list) {
        const entry = entries.get(id)
        if (!entry || entry.experienceId !== experienceId || entry.grain !== row.grain) {
          throw new Error('Invalid candidate reference')
        }
        allowed.add(id)
      }
    }
  }
  return {
    commit, cutoffExclusive, committedAt,
    lookup(id) {
      if (!allowed.has(id)) return null
      const entry = entries.get(id)
      const { path, blob, date, startOffset, endOffset, excerptStart, excerptEnd } = entry
      const doc = docs.get(path)
      if (!doc || doc.blob !== blob || doc.date !== date || !(date < cutoffExclusive.slice(0, 10)) ||
          !(0 <= startOffset && startOffset <= excerptStart && excerptStart < excerptEnd &&
            excerptEnd <= endOffset && endOffset <= doc.text.length) ||
          doc.text.slice(startOffset, endOffset) !== entry.text ||
          doc.text.slice(excerptStart, excerptEnd) !== entry.excerpt) throw new Error('Invalid source')
      // Include the rest of each boundary line and up to three surrounding lines.
      const before = doc.text.slice(0, startOffset).split('\n').slice(-4).join('\n')
      const after = doc.text.slice(endOffset).split('\n').slice(0, 4).join('\n')
      return { ...entry, clipId, snapshot, commit, before, after }
    },
  }
}

// One immutable preparation run per server. Share files with the matching
// loader and coalesce concurrent requests for passages from the same snapshot.
export function createCatalog(read = json) {
  const cache = new Map()
  function once(key, load) {
    if (!cache.has(key)) cache.set(key, load().catch(error => { cache.delete(key); throw error }))
    return cache.get(key)
  }
  const file = path => once(path, () => read(path))
  const loadPair = createPairLoader(file)
  const index = (clipId, snapshot) => once(clipId + '/' + snapshot, async () => {
    const base = clipId + '/' + snapshot
    const files = await Promise.all([
      file('tmp/memory/' + base + '.json'),
      file('tmp/memory/' + base + '-experiences.json'),
      file('tmp/matching/' + base + '.json'),
    ])
    return sourceIndex(clips.get(clipId), snapshot, ...files)
  })
  return {
    async clip(clipId) {
      const clip = clips.get(clipId)
      const manifest = await file('tmp/stimuli/' + clipId + '/manifest.json')
      if (Object.keys(clip).some(key => clip[key] !== manifest[key]) ||
          manifest.speech.some(s => s.speaker !== 'you')) throw new Error('Unexpected manifest')
      const { broadcastDate, startMs, durationMs, stepMs } = manifest
      const speech = manifest.speech.map(({ text, startMs, endMs, availableMs, speaker }) =>
        ({ text, startMs, endMs, availableMs, speaker }))
      return { clipId, broadcastDate, startMs, durationMs, stepMs, speech }
    },
    async pair(clipId, method, grain, basis) {
      const pair = await loadPair(clipId, method, grain, basis)
      async function enrich(view) {
        const { commit, cutoffExclusive, committedAt } = await index(clipId, view.snapshot)
        if (commit !== view.commit) throw new Error('Mismatched candidate index')
        return { ...view, cutoffExclusive, committedAt }
      }
      const [earlier, recent] = await Promise.all([enrich(pair.earlier), enrich(pair.recent)])
      return { ...pair, earlier, recent }
    },
    async source(clipId, snapshot, id) {
      return (await index(clipId, snapshot)).lookup(id)
    },
  }
}
