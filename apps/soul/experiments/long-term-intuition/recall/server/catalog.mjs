import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { clips } from '../../server/catalog.mjs'

export { clips }
const digest = data => createHash('sha256').update(data).digest('hex')
const root = new URL('../../tmp/recall/', import.meta.url)
const load = name => readFile(new URL(name, root))

function check(ok) {
  if (!ok) throw new Error('Mismatched recall materials')
}

// Never resolve browser-supplied diary paths. Only the ranked experiences
// from this recording and the documents in its fixed snapshot can be opened.
export function indexClip(clipId, result, inputs, past, links, snapshot) {
  check([result, inputs, past, links, snapshot].every(a => a.schemaVersion === 1 && a.clipId === clipId))
  check([past, links, snapshot].every(a => a.version === result.version))
  check(snapshot.commit === result.version && !snapshot.unavailable &&
    snapshot.broadcastDate === clips.get(clipId).broadcastDate &&
    snapshot.cutoffExclusive === snapshot.broadcastDate + 'T00:00:00+09:00' &&
    Date.parse(snapshot.committedAt) < Date.parse(snapshot.cutoffExclusive) &&
    snapshot.snapshot === 'previous-day' && snapshot.documentsSha256 === digest(JSON.stringify(snapshot.documents)))
  check(result.points.length === inputs.points.length)
  const allowed = new Set()
  for (const [i, p] of result.points.entries()) {
    check(p.pointId === inputs.points[i].pointId && p.availableMs === inputs.points[i].availableMs)
    for (const { candidates } of Object.values(p.conditions)) {
      for (const c of candidates) allowed.add(c.experienceId)
    }
  }

  const docs = new Map(snapshot.documents.map(d => [d.path, { blob: d.blob, lines: d.text.split('\n') }]))
  const experiences = new Map(past.experiences.map(e => [e.experienceId, e]))
  check(docs.size === snapshot.documents.length && experiences.size === past.experiences.length)
  const entries = new Map()
  for (const id of allowed) {
    const experience = experiences.get(id)
    const sourceIndices = links.sourceIndices[id]
    check(experience && sourceIndices && experience.sources.length === experience.A.length)
    for (const k of ['A', 'B', 'C', 'D']) {
      check(sourceIndices[k].length === experience[k].length &&
        sourceIndices[k].every(i => Number.isInteger(i) && i >= 0 && i < experience.sources.length))
    }
    for (const [i, s] of experience.sources.entries()) {
      const doc = docs.get(s.path)
      check(doc && doc.blob === s.blob && sourceIndices.A[i] === i)
      check(Number.isInteger(s.startLine) && Number.isInteger(s.endLine) &&
        s.startLine >= 1 && s.startLine <= s.endLine && s.endLine <= doc.lines.length &&
        doc.lines.slice(s.startLine - 1, s.endLine).join('\n') === experience.A[i])
    }
    entries.set(id, { experience, sourceIndices })
  }
  return {
    clip: JSON.stringify({ result, inputs }),
    cue: id => entries.get(id),
    source(id, i) {
      const s = entries.get(id)?.experience.sources[i]
      if (!s) return
      const { path, startLine, endLine } = s
      return { path, startLine, endLine, lines: docs.get(path).lines }
    },
  }
}

async function readClip(id) {
  const [matches, present, past, sources, snapshot] = await Promise.all([
    load('matching/' + id + '.json'), load('present/' + id + '.inputs.json'),
    load('past/' + id + '-cues.json'), load('past/' + id + '-sources.json'), load('past/' + id + '.json'),
  ])
  const result = JSON.parse(matches)
  const links = JSON.parse(sources)
  check(result.hashes.past === digest(past) && result.hashes.present === digest(present) &&
    result.hashes.sources === digest(sources) && links.cuesSha256 === result.hashes.past)
  return indexClip(id, result, JSON.parse(present), JSON.parse(past), links, JSON.parse(snapshot))
}

export function createCatalog() {
  const cache = new Map()
  return id => {
    check(clips.has(id))
    if (!cache.has(id)) cache.set(id, readClip(id).catch(error => { cache.delete(id); throw error }))
    return cache.get(id)
  }
}
