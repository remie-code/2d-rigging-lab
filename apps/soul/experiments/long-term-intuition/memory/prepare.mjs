import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const diary = fileURLToPath(new URL('../../../agent/memories/chappy/', import.meta.url))
const day = 86_400_000
const isoDay = date => date.toISOString().slice(0, 10)

// Calendar arithmetic uses UTC fields only. Both instants are midnight in Japan.
export function cutoffs(broadcastDate) {
  const start = Date.parse(broadcastDate + 'T00:00:00Z')
  if (!Number.isFinite(start) || isoDay(new Date(start)) !== broadcastDate) throw new Error('Invalid broadcast date')
  const previous = new Date(start - day)
  const last = new Date(Date.UTC(previous.getUTCFullYear(), previous.getUTCMonth(), 0))
  last.setUTCDate(Math.min(previous.getUTCDate(), last.getUTCDate()) + 1)
  return {
    'previous-day': broadcastDate + 'T00:00:00+09:00',
    'month-earlier': isoDay(last) + 'T00:00:00+09:00',
  }
}

function history(git) {
  // Reject a clock reversal instead of treating a later edit as an earlier tree.
  const log = git(['log', '--first-parent', '--format=%H %cI', 'HEAD']).toString().trim()
  if (!log) return []
  let newer = Infinity
  return log.split(/\r?\n/).map(line => {
    const [commit, committedAt] = line.split(' ')
    const time = Date.parse(committedAt)
    if (!Number.isFinite(time) || time > newer) throw new Error('Invalid diary commit chronology')
    newer = time
    return { commit, committedAt }
  })
}

// Include the earlier layouts seen before diaries were filed by year and month.
function diaryDate(path) {
  const dated = /^[a-z0-9-]+\/(?:(\d{4})\/(\d{2})\/)?(\d{4}-\d{2}-\d{2})(?:-\d+)?\.md$/.exec(path)
  if (dated?.[1] && !dated[3].startsWith(dated[1] + '-' + dated[2] + '-')) return null
  const date = dated?.[3] ?? /^(\d{4}-\d{2}-\d{2})T\d{2}-\d{2}-\d{2}\.md$/.exec(path)?.[1]
  if (!date || !Number.isFinite(Date.parse(date)) || isoDay(new Date(date)) !== date) return null
  return date
}

function documentsAt(git, commit, cutoffExclusive) {
  const tree = git(['ls-tree', '-rz', commit]).toString().split('\0')
  const documents = []
  for (const entry of tree) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(entry)
    if (!match) continue
    const [, blob, path] = match
    const date = diaryDate(path)
    if (date && date < cutoffExclusive.slice(0, 10)) documents.push({ path, date, blob })
  }
  if (!documents.length) return documents

  // Git reports byte lengths. Decode each blob only after slicing the batch.
  const batch = git(['cat-file', '--batch'], documents.map(d => d.blob + '\n').join(''))
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let offset = 0
  for (const doc of documents) {
    const newline = batch.indexOf(10, offset)
    const [blob, type, size] = batch.toString('ascii', offset, newline).split(' ')
    const end = newline + 1 + Number(size)
    if (newline < 0 || blob !== doc.blob || type !== 'blob' || batch[end] !== 10) {
      throw new Error('Invalid diary blob ' + doc.blob)
    }
    doc.text = decoder.decode(batch.subarray(newline + 1, end)).replace(/\r\n?/g, '\n')
    offset = end + 1
  }
  return documents
}

export function snapshots(clips, git) {
  const revisions = history(git)
  return clips.flatMap(({ clipId, broadcastDate }) => {
    if (!/^[a-z][a-z0-9-]*$/.test(clipId) || typeof clipId !== 'string') throw new Error('Invalid clip ID')
    return Object.entries(cutoffs(broadcastDate)).map(([snapshot, cutoffExclusive]) => {
      const revision = revisions.find(r => Date.parse(r.committedAt) < Date.parse(cutoffExclusive))
      const documents = revision ? documentsAt(git, revision.commit, cutoffExclusive) : []
      const source = revision ?? { commit: null, committedAt: null }
      const unavailable = !revision ? 'no-prior-commit' : !documents.length ? 'no-dated-documents' : null
      return { clipId, broadcastDate, snapshot, cutoffExclusive, ...source, unavailable, documents }
    })
  })
}

function readDiary(args, input) {
  return execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args], {
    cwd: diary, input, maxBuffer: 64 * 1024 * 1024,
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // A missing nested repository must not silently resolve to the application's Git.
  if (readDiary(['rev-parse', '--show-prefix']).toString().trim()) throw new Error('Missing diary repository')
  const clips = JSON.parse(readFileSync(join(root, 'stimuli/clips.json'), 'utf8'))
  for (const data of snapshots(clips, readDiary)) {
    const dir = join('tmp', 'memory', data.clipId)
    const target = join(dir, data.snapshot + '.json')
    execFileSync('git', ['check-ignore', '-q', '--', target], { cwd: root })
    mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, target), JSON.stringify(data) + '\n')
    console.log(data.clipId, data.snapshot, data.cutoffExclusive, data.commit, data.committedAt,
      data.unavailable ?? data.documents.length)
  }
}
