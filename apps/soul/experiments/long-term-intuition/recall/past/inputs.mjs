import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { freeze } from './freeze.mjs'

export const root = fileURLToPath(new URL('../../', import.meta.url))
export const dir = join(root, 'tmp/recall/past')
const number = i => String(i).padStart(3, '0')

export function editions() {
  const saved = ['elden', 'endfield', 'arknights'].map(id =>
    JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8')))
  return freeze(saved)
}

export function inputs(versions) {
  const bundles = []
  let count = 0
  function push(docs) {
    bundles.push({ id: number(bundles.length + 1), docs: docs.map(doc => ({ ...doc, id: number(++count) })) })
  }
  for (const [i, version] of versions.entries()) {
    const docs = version.firstSeenBlobs.map(blob => version.documents.find(d => d.blob === blob))
    if (i > 0) {
      if (docs.length) push(docs)
      continue
    }
    // Pilot selected by length and number of body lines in the first edition.
    const pilot = [docs[0], docs[11], docs[19]]
    push(pilot)
    let batch = []
    let size = 0
    for (const doc of docs) {
      if (pilot.includes(doc)) continue
      if (size + doc.text.length / 2 > 25000) {
        push(batch)
        batch = []
        size = 0
      }
      batch.push(doc)
      size += doc.text.length
    }
    if (batch.length) push(batch)
  }
  return bundles
}

export function format({ docs }) {
  return docs.map(({ id, text }) => '【ID ' + id + '】\n' + text.split('\n')
    .flatMap((line, i) => line.trim() ? [String(i + 1) + '\t' + line] : []).join('\n')).join('\n\n') + '\n'
}

export function requireIgnored(names) {
  const input = names.map(name => 'tmp/recall/past/' + name + '\0').join('')
  const ignored = execFileSync('git', ['check-ignore', '-z', '--stdin'], { cwd: root, input })
  if (ignored.toString() !== input) throw new Error('All private files must be ignored by Git')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bundles = inputs(editions())
  requireIgnored(['merges.json', ...bundles.flatMap(b => ['inputs/' + b.id + '.txt', 'shards/' + b.id + '.jsonl'])])
  for (const name of ['inputs', 'shards']) mkdirSync(join(dir, name), { recursive: true })
  const merges = join(dir, 'merges.json')
  if (!existsSync(merges)) writeFileSync(merges, '[]\n', { flag: 'wx' })
  for (const bundle of bundles) {
    const { id, docs } = bundle
    writeFileSync(join(dir, 'inputs', id + '.txt'), format(bundle))
    console.log(id, docs[0].id, docs.at(-1).id, docs.reduce((sum, doc) => sum + doc.text.length, 0))
  }
}
