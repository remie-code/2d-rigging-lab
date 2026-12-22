import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { datasetRoot } from './dataset.mjs'
import { isDeepStrictEqual } from 'node:util'
import { config, createDetector, masked, selectEvents } from './detector.mjs'
import { crop, masks, observation, sources } from './sources.mjs'

const frameSize = observation.width * observation.height

export function analyze(name, m, gray) {
  const source = sources[name]
  if (m.name !== name || m.id !== source.id || m.startMs !== source.start * 1000 ||
    m.stepMs !== config.stepMs || !Array.isArray(m.ptsUs) || !m.ptsUs.length ||
    m.durationMs !== m.ptsUs.length * m.stepMs || gray.length !== frameSize * m.ptsUs.length ||
    !isDeepStrictEqual(m.observation, observation) || !isDeepStrictEqual(m.masks, masks) ||
    !isDeepStrictEqual(m.crop, crop)) throw new Error('Unexpected recording, geometry or cadence')
  const observe = createDetector()
  const frames = [], times = []
  for (const [tick, pts] of m.ptsUs.entries()) {
    const ageUs = (m.startMs + tick * m.stepMs) * 1000 - pts
    if (pts !== null && (!Number.isSafeInteger(pts) || ageUs < 0 || ageUs >= m.stepMs * 1000)) {
      throw new Error('Invalid presentation time at tick ' + tick)
    }
    const image = pts === null ? null : gray.subarray(tick * frameSize, (tick + 1) * frameSize)
    const before = performance.now()
    frames.push(observe(image))
    times.push(performance.now() - before)
  }
  const analysis = { config, masked, frames }
  const start = performance.now()
  analysis.events = selectEvents(analysis)
  const selectMs = performance.now() - start
  times.sort((a, b) => a - b)
  const timings = {
    meanMs: times.reduce((sum, value) => sum + value, 0) / times.length,
    p95Ms: times[Math.ceil(0.95 * times.length) - 1],
    selectMs,
  }
  return { analysis, timings }
}

// A re-run can measure the same data again, but never replace the first result.
export async function saveInitial(path, analysis) {
  const json = JSON.stringify(analysis)
  try {
    await writeFile(path, json, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (await readFile(path, 'utf8') !== json) throw new Error('Initial analysis differs, preserved ' + path)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = datasetRoot(process.argv[2])
  for (const name of Object.keys(sources)) {
    const path = join(root, name)
    const manifest = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'))
    const { analysis, timings } = analyze(name, manifest, await readFile(join(path, 'frames.gray')))
    await saveInitial(join(path, 'analysis.json'), analysis)
    console.log(name, analysis.frames.length, 'ticks', analysis.events.length, 'events', timings)
  }
}
