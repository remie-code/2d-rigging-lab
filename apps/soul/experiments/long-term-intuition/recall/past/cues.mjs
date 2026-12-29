import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { annotations } from '../../memory/annotations.mjs'
import { checkBytes } from './freeze.mjs'
import { dir, editions, format, inputs, requireIgnored } from './inputs.mjs'

const keys = ['B', 'C', 'D']
const phrase = value => typeof value === 'string' && value.trim().length > 0

export function parseShard(bundle, content) {
  const docs = new Map(bundle.docs.map(doc => [doc.id, doc]))
  const covered = new Set()
  const seen = new Set()
  const ranges = new Map()
  const rows = []
  for (const [i, line] of content.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const fail = reason => { throw new Error(bundle.id + '.jsonl line ' + (i + 1) + ': ' + reason) }
    let row
    try { row = JSON.parse(line) } catch { fail('invalid JSON') }
    if (!Array.isArray(row) || ![6, 7].includes(row.length)) fail('expected 6 or 7 fields')
    const [id, startLine, endLine, B, C, D, missing = {}] = row
    const doc = docs.get(id)
    if (!doc) fail('unknown document ID')
    const lines = doc.text.split('\n')
    if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) ||
        startLine < 1 || startLine > endLine || endLine > lines.length ||
        !lines[startLine - 1].trim() || !lines[endLine - 1].trim()) fail('invalid source range')
    const slice = lines.slice(startLine - 1, endLine)
    if (!slice.some(s => s.trim() && !/^\s*#{1,6}\s/.test(s))) fail('heading only')
    const cues = { B, C, D }
    if (!missing || typeof missing !== 'object' || Array.isArray(missing) ||
        Object.keys(missing).some(k => !keys.includes(k))) fail('invalid missing reasons')
    for (const k of keys) {
      const values = cues[k]
      if (!Array.isArray(values) || !values.every(phrase)) fail('invalid ' + k)
      if (values.length ? Object.hasOwn(missing, k) : !phrase(missing[k])) fail('missing reason mismatch for ' + k)
    }
    if (C.length && D.length && C.length !== D.length) fail('unpaired C and D')
    const signature = JSON.stringify(row.slice(0, 6))
    if (seen.has(signature)) fail('duplicate experience')
    seen.add(signature)
    covered.add(id)
    const range = [id, startLine, endLine].join('-')
    const occurrence = 1 + (ranges.get(range) ?? 0)
    ranges.set(range, occurrence)
    rows.push({
      experienceId: 'past-' + range + '-' + occurrence,
      sources: [{ path: doc.path, blob: doc.blob, startLine, endLine }],
      A: [slice.join('\n')], ...cues, ...(Object.keys(missing).length ? { missing } : {}),
    })
  }
  const absent = [...docs.keys()].filter(id => !covered.has(id))
  if (absent.length) throw new Error('Uncovered documents: ' + absent.join(', '))
  return rows
}

export function groupRows({ documents }, rows, merges = []) {
  const known = new Set(rows.map(r => r.experienceId))
  const links = new Map()
  if (!Array.isArray(merges)) throw new Error('Invalid merge list')
  for (const ids of merges) {
    if (!Array.isArray(ids) || ids.length < 2) throw new Error('Invalid merge group')
    for (const id of ids) {
      if (!known.has(id) || links.has(id)) throw new Error('Unknown or reused merge ID')
      links.set(id, ids)
    }
  }
  const available = new Map(documents.map(d => [d.path, d.blob]))
  const groups = new Map()
  for (const row of rows) {
    if (!row.sources.every(s => available.get(s.path) === s.blob)) continue
    const key = links.get(row.experienceId) ?? row.experienceId
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.values()]
}

export function project(edition, rows, merges = []) {
  const { clipId, broadcastDate, version } = edition
  const experiences = groupRows(edition, rows, merges).map(group => {
    if (group.length === 1) return group[0]
    const combined = { experienceId: group[0].experienceId }
    for (const key of ['sources', 'A', ...keys]) combined[key] = group.flatMap(row => row[key])
    if (combined.C.length && combined.D.length && group.some(row => row.C.length !== row.D.length)) {
      throw new Error('Cannot align missing conversation pairs across merged rows')
    }
    for (const key of keys) {
      if (combined[key].length) continue
      combined.missing ??= {}
      combined.missing[key] = group.map(row => row.missing[key]).join(' / ')
    }
    return combined
  })
  return { schemaVersion: 1, clipId, broadcastDate, version, experiences }
}

export function readShard(bundle) {
  checkBytes(bundle.id + '.txt', readFileSync(join(dir, 'inputs', bundle.id + '.txt')), format(bundle))
  return parseShard(bundle, readFileSync(join(dir, 'shards', bundle.id + '.jsonl'), 'utf8'))
}

// A sentence-level annotation can overlap a wider passage without describing its main event.
function report(id, rows) {
  const matches = []
  let overlaps = 0
  for (const [i, row] of rows.entries()) {
    const [s] = row.sources
    const notes = annotations.find(n => n.path === s.path && n.blob === s.blob)
    for (const r of notes?.ranges ?? []) {
      if (r.line <= s.endLine && (r.through ?? r.line) >= s.startLine) matches.push(r.group + '=' + row.experienceId)
    }
    if (rows.slice(0, i).some(({ sources: [t] }) =>
      s.blob === t.blob && t.startLine <= s.endLine && s.startLine <= t.endLine)) overlaps++
  }
  console.log(id, { rows: rows.length, overlaps, missing: rows.filter(r => r.missing).length, matches })
}

function run(args) {
  const check = args[0] === '--check'
  const verify = args[0] === '--verify'
  const versions = editions()
  const all = inputs(versions)
  const selected = check ? all.filter(b => args.slice(1).includes(b.id)) : all
  if ((check && (!selected.length || selected.length !== args.length - 1)) ||
      (!check && args.length !== Number(verify))) throw new Error('Usage: cues.mjs [--check 001 ... | --verify]')
  requireIgnored([...selected.flatMap(b => ['inputs/' + b.id + '.txt', 'shards/' + b.id + '.jsonl']),
    'merges.json', ...versions.map(v => v.clipId + '-cues.json')])
  const rows = selected.flatMap(b => {
    const result = readShard(b)
    report(b.id, result)
    return result
  })
  if (check) return
  const merges = JSON.parse(readFileSync(join(dir, 'merges.json'), 'utf8'))
  for (const edition of versions) {
    const data = project(edition, rows, merges)
    const name = edition.clipId + '-cues.json'
    const path = join(dir, name)
    const content = JSON.stringify(data) + '\n'
    if (!verify) writeFileSync(path, content)
    checkBytes(name, readFileSync(path), content)
    console.log(edition.clipId, data.experiences.length)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2))
