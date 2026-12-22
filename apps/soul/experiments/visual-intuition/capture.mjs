// Optional acquisition for the three owner-specified recordings. Only rendered,
// canvas-readable frames from the normal, logged-out player are accepted.
import { chromium } from './tmp/node_modules/playwright-core/index.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { sources } from './sources.mjs'
import { captureWriter } from './capture-writer.mjs'

const root = fileURLToPath(new URL('./tmp/', import.meta.url))
process.env.TEMP = process.env.TMP = root
const duration = 30
const names = process.argv.slice(2)
if (!names.length || names.some(n => !Object.hasOwn(sources, n))) {
  throw new Error('Pass one or more of ' + Object.keys(sources).join(', '))
}
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
try {
  const runs = await Promise.allSettled(names.map(capture))
  for (const result of runs) if (result.status === 'rejected') {
    console.error(result.reason)
    process.exitCode = 1
  }
} finally {
  await browser.close()
}

async function capture(name) {
  const { id, start } = sources[name]
  const path = join(root, name + '-capture-' + Date.now())
  await mkdir(path)
  const page = await browser.newPage({ viewport: { width: 1728, height: 972 } })
  const samples = []
  await page.exposeFunction('saveFrame', captureWriter(path, start, samples))
  try {
    const seek = start - 4
    await page.goto('https://www.youtube.com/watch?v=' + id + '&t=' + seek + 's',
      { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2500)
    if (await page.evaluate(() => document.querySelector('video')?.paused)) await page.keyboard.press('k')
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
    await page.evaluate(({ start, duration }) => new Promise((resolve, reject) => {
      const v = document.querySelector('video')
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      const ctx = canvas.getContext('2d')
      let tick = 0, prev = null, width
      let pending = Promise.resolve()
      setInterval(() => {
        const error = document.querySelector('.ytp-error')?.innerText
        if (error) reject(new Error(error))
      }, 500)
      setTimeout(() => reject(new Error('Playback stalled')), (duration + 90) * 1000)
      function observe(_, { mediaTime: pts }) {
        try {
          if (v.duration < start + duration || Math.abs(v.currentTime - pts) > 1 ||
            pts < start - 10 || (prev !== null && (pts < prev || pts - prev > 2))) {
            throw new Error('Unexpected playback timeline, check source')
          }
          while (start + tick / 10 < pts) {
            if (prev === null) throw new Error('Missed start')
            if (start + tick / 10 - prev < 0.1) {
              const write = window.saveFrame(tick, prev, width, canvas.toDataURL('image/jpeg', 0.95))
              pending = Promise.all([pending, write]).then(() => {}, reject)
            }
            if (++tick === duration * 10) return pending.then(() => resolve(tick), reject)
          }
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
          prev = pts
          width = v.videoWidth
          v.requestVideoFrameCallback(observe)
        } catch (error) { reject(error) }
      }
      v.requestVideoFrameCallback(observe)
    }), { start, duration })
    await writeFile(join(path, 'capture.json'), JSON.stringify({ id, start, duration, samples }))
    console.log(name, path, samples.filter(Boolean).length, 'frames')
  } finally {
    await page.close()
  }
}
