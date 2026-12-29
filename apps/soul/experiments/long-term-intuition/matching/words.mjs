import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })
const skip = new Set('が を に は の と で か へ も から まで な ね よ だ です ます て た し する いる ある ん'.split(' '))

export function words(text) {
  const unique = new Set()
  for (const { isWordLike, segment } of segmenter.segment(text.normalize('NFKC').toLowerCase())) {
    if (isWordLike && !skip.has(segment)) unique.add(segment)
  }
  return [...unique]
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const start = performance.now()
  const read = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url)))
  const passages = {}
  const queries = {}
  let queryMs = 0
  for (const { clipId } of read('stimuli/clips.json')) {
    const { speech } = read('tmp/stimuli/' + clipId + '/manifest.json')
    const t = performance.now()
    queries[clipId] = speech.map(s => words(s.text))
    queryMs += performance.now() - t
    for (const snapshot of ['month-earlier', 'previous-day']) {
      const { experiences } = read(`tmp/memory/${clipId}/${snapshot}-experiences.json`)
      for (const e of experiences) passages[e.id] ??= words(e.text)
    }
  }
  console.log({ unique: Object.keys(passages).length, queryMs, totalMs: performance.now() - start })
  writeFileSync(new URL('../tmp/matching/words.json', import.meta.url), JSON.stringify({ passages, queries }))
}
