import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { annotations } from './annotations.mjs'
import { cutoffs } from './prepare.mjs'

// Split outside Japanese quotations. Offsets always refer to the untrimmed
// LF-normalized document, including any indentation, bullet or blank lines.
function sentences(raw, offset, line) {
  let depth = 0
  let start = raw.search(/\S/)
  const result = []
  for (let i = start; i >= 0 && i < raw.length; i++) {
    if ('「『'.includes(raw[i])) depth++
    if ('」』'.includes(raw[i])) depth = Math.max(0, depth - 1)
    if (i + 1 < raw.length && (depth || !'。！？'.includes(raw[i]) || '。！？'.includes(raw[i + 1]))) continue
    const end = start + raw.slice(start, i + 1).trimEnd().length
    if (end > start) result.push({ start: offset + start, end: offset + end, line, number: result.length + 1 })
    start = i + 1
    while (/\s/.test(raw[start])) start++
    i = start - 1
  }
  return result
}

// Non-overlapping runs prevent a mixed paragraph from inheriting an annotation
// on just one sentence. Unverified runs stop at headings or three body lines.
function groups(document, ranges) {
  const result = []
  let current
  let offset = 0
  for (const [index, raw] of document.text.split('\n').entries()) {
    const line = index + 1
    const tokens = sentences(raw, offset, line)
    offset += raw.length + 1
    if (/^\s*#{1,6}\s/.test(raw)) {
      current = null
      continue
    }
    for (const token of tokens) {
      const note = ranges.find(r => r.line <= line && line <= (r.through ?? r.line)
        && token.number >= (r.first ?? 1) && token.number <= (r.last ?? Infinity))
      const newLine = current?.rows.at(-1)?.[0].line !== line
      if (!current || note !== current.note || (!note && newLine && current.rows.length === 3)) {
        current = { note, rows: [] }
        result.push(current)
      }
      if (current.rows.at(-1)?.[0].line !== line) current.rows.push([])
      current.rows.at(-1).push(token)
    }
  }
  return result
}

function passage(document, grain, tokens, note) {
  const { path, date, blob } = document
  const { start: startOffset, line: startLine } = tokens[0]
  const { end: endOffset, line: endLine } = tokens.at(-1)
  const text = document.text.slice(startOffset, endOffset)
  const id = createHash('sha256').update(JSON.stringify([path, grain, startOffset, endOffset, text]))
    .digest('hex').slice(0, 24)
  const focus = tokens.find(t => t.line === note?.focus?.[0] && t.number === note.focus[1]) ?? tokens[0]
  const excerptStart = focus.start
  let excerptEnd = focus.end
  for (const token of tokens) {
    if (token.end - excerptStart > 140) break
    if (token.end > excerptEnd) excerptEnd = token.end
  }
  // Do not split a surrogate pair if even one sentence is too long.
  const excerpt = Array.from(document.text.slice(excerptStart, excerptEnd)).slice(0, 140).join('')
  return {
    id, grain, path, blob, date, startLine, endLine, startOffset, endOffset, text,
    excerpt, excerptStart, excerptEnd: excerptStart + excerpt.length,
    kind: note?.kind ?? 'unknown', groupBasis: note ? 'annotated' : 'proximity',
  }
}

export function buildExperiences(source, notes = annotations) {
  const { clipId, snapshot, commit, committedAt, cutoffExclusive, unavailable, documents } = source
  if (documents.length && (!commit || unavailable || !(Date.parse(committedAt) < Date.parse(cutoffExclusive))
    || documents.some(doc => !(doc.date < cutoffExclusive.slice(0, 10))))) throw new Error('Invalid memory cutoff')
  const experiences = []
  for (const document of documents) {
    const ranges = notes.find(n => n.path === document.path && n.blob === document.blob)?.ranges ?? []
    for (const { note, rows } of groups(document, ranges)) {
      const candidates = []
      if (rows.length > 1) candidates.push(passage(document, 'episode', rows.flat(), note))
      for (const row of rows) {
        if (row.length > 1) candidates.push(passage(document, 'sequence', row, note))
        for (const token of row) candidates.push(passage(document, 'moment', [token], note))
      }
      const experienceId = note ? 'annotated-' + note.group : 'near-' + candidates[0].id
      for (const candidate of candidates) experiences.push({ ...candidate, experienceId })
    }
  }
  return { clipId, snapshot, commit, unavailable, experiences }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const clips = JSON.parse(readFileSync(join(root, 'stimuli/clips.json'), 'utf8'))
  for (const { clipId, broadcastDate } of clips) {
    if (!/^[a-z][a-z0-9-]*$/.test(clipId)) throw new Error('Invalid clip ID')
    for (const [snapshot, cutoff] of Object.entries(cutoffs(broadcastDate))) {
      const dir = join('tmp', 'memory', clipId)
      const source = JSON.parse(readFileSync(join(root, dir, snapshot + '.json'), 'utf8'))
      if (source.clipId !== clipId || source.snapshot !== snapshot || source.cutoffExclusive !== cutoff
        || source.broadcastDate !== broadcastDate) throw new Error('Outdated memory snapshot')
      const output = buildExperiences(source)
      const target = join(dir, snapshot + '-experiences.json')
      execFileSync('git', ['check-ignore', '-q', '--', target], { cwd: root })
      writeFileSync(join(root, target), JSON.stringify(output) + '\n')
      const counts = ['moment', 'sequence', 'episode'].map(g => output.experiences.filter(e => e.grain === g).length)
      console.log(clipId, snapshot, ...counts, new Set(output.experiences.map(e => e.experienceId)).size)
    }
  }
}
