// Check the recorded decisions as Chrome plays continuously, without driving the playhead.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from '../server/main.mjs'
import { loadPair } from '../matching/load.mjs'
import { comparePair } from '../engine/replay.mjs'

const { chromium } = createRequire(new URL('../../../../editor/package.json', import.meta.url))('@playwright/test')
const json = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'))
const clips = await json('stimuli/clips.json')
const sides = ['earlier', 'recent']
const reasons = { accepted: '反応', interval: '見送り · 間隔不足', 'below-threshold': '見送り · 閾値未満', habituation: '見送り · 慣れ' }
const outcomes = { both: '両方で反応', recentOnly: '前日だけ', earlierOnly: '1か月前だけ', neither: '両方見送り' }
const rate = 8

async function checkPlayback(page, clipId, expected) {
  const speech = (await json('tmp/stimuli/' + clipId + '/manifest.json')).speech
  const records = await page.evaluate(async playbackRate => {
    const $ = selector => document.querySelector(selector)
    const video = $('video')
    if (video.currentTime !== 0 || !video.paused) throw new Error('Not at start')
    const changes = []
    let seeks = 0
    video.onseeking = () => { seeks++ }
    const watch = new MutationObserver(() => {
      const time = $('#event-time').textContent.split('　')[1]
      if (!time) return
      const [minutes, seconds] = time.split(':').map(Number)
      const ms = Math.round((60 * minutes + seconds) * 1000)
      if (changes.at(-1)?.ms !== ms) {
        changes.push({ ms, observed: Math.round(video.currentTime * 1000), speech: $('#speech').textContent,
          outcome: $('#outcome').textContent })
      }
      const record = changes.at(-1)
      for (const side of ['earlier', 'recent']) {
        const card = $('#' + side)
        const excerpt = card.querySelector('.excerpt').textContent
        if (excerpt === '一節を読み込み中…') continue
        record[side] = {
          verdict: card.querySelector('.verdict').textContent,
          score: card.querySelector('.score').textContent.split(' ')[1].split('　')[0], excerpt,
        }
      }
    })
    watch.observe($('.comparison'), { childList: true, subtree: true })
    video.playbackRate = playbackRate
    const started = performance.now()
    await new Promise((resolve, reject) => {
      video.addEventListener('ended', resolve, { once: true })
      video.addEventListener('error', () => reject(new Error('Video failed')), { once: true })
      const timer = setTimeout(() => reject(new Error('Playback stalled')), 90_000)
      video.addEventListener('ended', () => clearTimeout(timer), { once: true })
      $('#play').click()
    })
    const elapsedMs = Math.round(performance.now() - started)
    // The last decision in Endfield arrives just before the end. Allow the local excerpt request to finish.
    await new Promise(resolve => setTimeout(resolve, 250))
    watch.disconnect()
    const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality()
    return { seeks, elapsedMs, changes, end: video.currentTime, totalVideoFrames, droppedVideoFrames }
  }, rate)
  const { changes, ...report } = records
  assert.equal(report.seeks, 0)
  assert.equal(report.end, 300)
  assert.ok(report.totalVideoFrames > report.droppedVideoFrames)
  assert.deepEqual(changes.map(c => c.ms), speech.map(s => s.availableMs))
  const lag = []
  for (const [i, { ms, observed, outcome, speech: words }] of changes.entries()) {
    const point = expected.comparison[i]
    assert.equal(ms, point.timeMs)
    assert.ok(observed >= ms)
    lag.push(observed - ms)
    assert.ok(words === speech[i].text, 'Incorrect speech at ' + ms)
    assert.equal(outcome, outcomes[point.outcome] + (point.sameExperience === null ? '' :
      point.sameExperience ? '・同じ経験が首位' : '・異なる経験が首位'))
  }
  for (const side of sides) {
    const view = expected[side]
    const original = await json('tmp/memory/' + clipId + '/' + view.snapshot + '-experiences.json')
    assert.equal(original.commit, view.commit)
    const excerpts = new Map(original.experiences.map(x => [x.id, x.excerpt]))
    for (const [i, event] of view.events.entries()) {
      const card = changes[i][side]
      assert.ok(card, 'Missing excerpt at ' + event.timeMs)
      assert.equal(card.verdict, reasons[event.reason])
      assert.equal(card.score, event.score.toFixed(3))
      assert.ok(card.excerpt === excerpts.get(event.contributors[0].id), 'Incorrect excerpt at ' + event.timeMs)
    }
  }
  console.log(clipId, { ...report, observations: changes.length, maxPlayheadDeltaMs: Math.max(...lag),
    ...expected.totals, sameExperience: expected.comparison.filter(c => c.sameExperience).length })
}

async function checkTracks(page, run) {
  for (const side of sides) {
    const prefix = side === 'earlier' ? '#old-' : '#new-'
    const { events, summary } = run[side]
    const marks = await page.locator(prefix + 'track i').evaluateAll(elements => elements.map(tick =>
      [Math.round(parseFloat(tick.style.left) * 3000), tick.classList.contains('accepted')]))
    assert.equal(marks.length, events.length)
    events.forEach(({ timeMs, accepted }, i) => {
      assert.ok(Math.abs(marks[i][0] - timeMs) <= 1) // CSS serializes percentages with limited precision.
      assert.equal(marks[i][1], accepted)
    })
    assert.equal(await page.textContent(prefix + 'count'), summary.accepted + '件')
    assert.deepEqual(await page.locator(prefix + 'stats span').allTextContents(), [
      (summary.minGapMs / 1000).toFixed(3) + '秒', summary.gapsUnder10s + '回', summary.peak30s + '件',
    ])
  }
}

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.name))
  page.on('request', request => { if (new URL(request.url()).origin !== origin) errors.push('non-local request') })
  const wait = () => page.waitForFunction(() => !document.querySelector('main').inert &&
    document.querySelector('#status').hidden && document.querySelector('video').readyState >= 2 &&
    !document.querySelector('video').seeking)
  await page.goto(origin)
  await wait()
  console.log('Chrome', browser.version(), 'rate', rate)
  const dispatch = []
  const frames = []
  for (const { clipId } of clips) {
    await page.selectOption('#clip', clipId)
    await wait()
    await page.locator('#seek').evaluate(seek => {
      seek.value = 0
      seek.dispatchEvent(new Event('input'))
    })
    await wait()
    const pair = await loadPair(clipId, 'semantic', 'moment', 'month-earlier')
    const expected = comparePair(pair)
    await checkTracks(page, expected)
    await checkPlayback(page, clipId, expected)
    const samples = await page.evaluate(async () => {
      const interval = document.querySelector('#interval')
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const samples = []
      for (let i = 0; i < 21; i++) {
        await nextFrame()
        interval.value = i % 2 === 0 ? '0' : '10'
        const start = performance.now()
        interval.dispatchEvent(new Event('input'))
        const end = performance.now()
        await nextFrame()
        if (i > 0) samples.push([end - start, performance.now() - start])
      }
      return samples
    })
    for (const [sync, frame] of samples) { dispatch.push(sync); frames.push(frame) }
    await checkTracks(page, comparePair(pair, { minIntervalMs: 0 }))
    await page.click('#reset')
    await checkTracks(page, expected)
  }
  assert.deepEqual(errors, [])
  for (const [label, times] of Object.entries({ dispatch, frames })) {
    times.sort((a, b) => a - b)
    const percentile = p => +times[Math.ceil(p * times.length) - 1].toFixed(2)
    console.log(label, { n: times.length, medianMs: percentile(.5), p95Ms: percentile(.95), maxMs: percentile(1) })
  }
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
}
