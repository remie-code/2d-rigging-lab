import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cutoffs, snapshots } from '../../memory/prepare.mjs'

// Commit and digest of the first experiment's LF-normalized documents, in Git tree order.
const pins = [
  { clipId: 'elden', broadcastDate: '2026-12-16', commit: '3e7671a8c0a7b20de4519de4eebf76f8a762167c',
    digest: '21403928b7ef360940251964edba66f91a544c2623b4c92193928e9eeb9cff9d' },
  { clipId: 'endfield', broadcastDate: '2026-12-19', commit: '16e9b7bfac5b62205ca72d0019543777648b2b49',
    digest: '1d77d3efd83ff5d82575edbd83bf8ff1c992d859b0d3baa034dbe031dc25f518' },
  { clipId: 'arknights', broadcastDate: '2026-12-21', commit: '1db755ce184814b7be64a7f58c9f9a3a7bfe7882',
    digest: '10e5d430adf1ed11c4d919afc09f0871a1a8ec7581a10d2e9bcb36a3f99dc5bd' },
]

export function freeze(sources, expected = pins) {
  const seen = new Set()
  return expected.toSorted((a, b) => a.broadcastDate.localeCompare(b.broadcastDate)).map(pin => {
    const { clipId, broadcastDate, commit, digest } = pin
    const source = sources.find(s => s.clipId === clipId && s.snapshot === 'previous-day')
    const cutoff = cutoffs(broadcastDate)['previous-day']
    if (!source || source.broadcastDate !== broadcastDate || source.cutoffExclusive !== cutoff ||
        source.commit !== commit || !(Date.parse(source.committedAt) < Date.parse(cutoff)) ||
        source.unavailable || !source.documents.length) throw new Error('Unexpected diary revision for ' + clipId)
    const { documents } = source
    if (documents.some(d => !(d.date < broadcastDate)) ||
        createHash('sha256').update(JSON.stringify(documents)).digest('hex') !== digest) {
      throw new Error('Unexpected diary contents for ' + clipId)
    }
    const firstSeenBlobs = []
    for (const { blob } of documents) {
      if (!seen.has(blob)) firstSeenBlobs.push(blob)
      seen.add(blob)
    }
    return {
      schemaVersion: 1, ...source, version: commit, documentsSha256: digest,
      evidence: documents.map(d => commit + ':' + d.path), missing: [], firstSeenBlobs,
    }
  })
}

export function checkBytes(name, actual, expected) {
  if (!actual.equals(Buffer.from(expected))) throw new Error('Changed frozen file ' + name)
}

function run(verify) {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const diary = fileURLToPath(new URL('../../../../agent/memories/chappy/', import.meta.url))
  const git = (args, input) => execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args],
    { cwd: diary, input, maxBuffer: 64 * 1024 * 1024 })
  if (git(['rev-parse', '--show-prefix']).toString().trim()) throw new Error('Missing diary repository')
  for (const { clipId, broadcastDate } of pins) {
    const manifest = JSON.parse(readFileSync(join(root, 'tmp/stimuli', clipId, 'manifest.json'), 'utf8'))
    if (manifest.clipId !== clipId || manifest.broadcastDate !== broadcastDate) throw new Error('Wrong manifest')
  }
  const editions = freeze(snapshots(pins, git))
  const dir = join(root, 'tmp/recall/past')
  const files = new Map()
  for (const edition of editions) {
    files.set(edition.clipId + '.json', JSON.stringify(edition) + '\n')
    const fresh = edition.documents.filter(d => edition.firstSeenBlobs.includes(d.blob))
    for (const { blob, text } of fresh) files.set('documents/' + blob + '.txt', text)
  }
  const input = [...files.keys()].map(name => 'tmp/recall/past/' + name + '\0').join('')
  const ignored = execFileSync('git', ['check-ignore', '-z', '--stdin'], { cwd: root, input })
  if (ignored.toString() !== input) throw new Error('All frozen files must be ignored by Git')
  if (!verify) mkdirSync(join(dir, 'documents'), { recursive: true })
  for (const [name, content] of files) {
    const path = join(dir, name)
    if (!verify) writeFileSync(path, content)
    checkBytes(name, readFileSync(path), content)
  }
  for (const { clipId, version, documents, firstSeenBlobs } of editions) {
    const lengths = firstSeenBlobs.map(blob => files.get('documents/' + blob + '.txt').length)
    console.log(clipId, version, { documents: documents.length, newBlobs: lengths.length,
      newUtf16Units: lengths.reduce((a, b) => a + b, 0) })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== '--verify')) {
    throw new Error('Usage: node recall/past/freeze.mjs [--verify]')
  }
  run(process.argv[2] === '--verify')
}
