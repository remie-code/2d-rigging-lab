import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { groupRows, project, readShard } from './cues.mjs'
import { checkBytes } from './freeze.mjs'
import { dir, editions, inputs, requireIgnored } from './inputs.mjs'

export function sourceMap(edition, rows, merges, bytes) {
  const { clipId, version } = edition
  const saved = JSON.parse(bytes.toString('utf8'))
  if (!isDeepStrictEqual(saved, project(edition, rows, merges))) {
    throw new Error('Cues do not match frozen sources for ' + clipId)
  }
  const sourceIndices = {}
  for (const [i, group] of groupRows(edition, rows, merges).entries()) {
    const experience = saved.experiences[i]
    const indices = { A: [], B: [], C: [], D: [] }
    // Use positions, not a text search. Two sources may yield the same phrase.
    for (const [index, row] of group.entries()) {
      if (row.sources.length !== 1 || !isDeepStrictEqual(row.sources[0], experience.sources[index])) {
        throw new Error('Unexpected original source order')
      }
      for (const [key, positions] of Object.entries(indices)) {
        for (const value of row[key]) {
          if (experience[key][positions.length] !== value) throw new Error('Unexpected cue order')
          positions.push(index)
        }
      }
    }
    sourceIndices[experience.experienceId] = indices
  }
  const cuesSha256 = createHash('sha256').update(bytes).digest('hex')
  return { schemaVersion: 1, clipId, version, cuesSha256, sourceIndices }
}

function run(args) {
  const verify = args[0] === '--verify'
  if (args.length !== Number(verify)) throw new Error('Usage: sources.mjs [--verify]')
  const versions = editions()
  const bundles = inputs(versions)
  requireIgnored(['merges.json', ...bundles.flatMap(b => ['inputs/' + b.id + '.txt', 'shards/' + b.id + '.jsonl']),
    ...versions.flatMap(v => [v.clipId + '-cues.json', v.clipId + '-sources.json'])])
  const rows = bundles.flatMap(readShard)
  const merges = JSON.parse(readFileSync(join(dir, 'merges.json'), 'utf8'))
  const maps = versions.map(v => sourceMap(v, rows, merges, readFileSync(join(dir, v.clipId + '-cues.json'))))
  for (const map of maps) {
    const name = map.clipId + '-sources.json'
    const path = join(dir, name)
    const content = JSON.stringify(map) + '\n'
    if (!verify) writeFileSync(path, content)
    checkBytes(name, readFileSync(path), content)
    console.log(map.clipId, Object.keys(map.sourceIndices).length, map.cuesSha256)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(process.argv.slice(2))
