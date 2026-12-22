import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from './tmp/node_modules/playwright-core/index.mjs'
import { serve } from './serve.mjs'
import { cellRect, sources } from './sources.mjs'
import { selectEvents } from './detector.mjs'

const root = fileURLToPath(new URL('./tmp/', import.meta.url))
const seconds = JSON.parse(await readFile(root + 'arknights/manifest.json', 'utf8')).durationMs / 1000
const evidence = root + 'viewer/' + seconds + 's/'
const data = root + 'arknights/analysis.json'

function clock(name, tick) {
  const ms = sources[name].start * 1000 + tick * 100
  return new Date(ms).toISOString().slice(11, 21).replace(/^00:/, '').replace(/^0/, '')
}

async function start(t) {
  const server = serve(0)
  t.after(() => server.close())
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

test('only viewer files and known recordings are served, including MP4 byte ranges', async t => {
  const url = await start(t)
  const mp4 = url + '/tmp/arknights/replay.mp4'
  const head = await fetch(mp4, { method: 'HEAD' })
  assert.equal(head.status, 200)
  const size = Number(head.headers.get('content-length'))
  const range = await fetch(mp4, { headers: { Range: 'bytes=10-29' } })
  assert.equal(range.headers.get('content-range'), 'bytes 10-29/' + size)
  assert.equal(range.status, 206)
  assert.equal((await range.arrayBuffer()).byteLength, 20)
  assert.equal((await fetch(mp4, { headers: { Range: 'bytes=' + size + '-' } })).status, 416)
  assert.equal((await fetch(url + '/tmp/arknights/frames.gray')).status, 404)
  assert.equal((await fetch(url + '/serve.mjs')).status, 404)
  assert.equal((await fetch(url, { method: 'POST' })).status, 405)
})

async function openViewer(t, experience = false) {
  const url = process.env.VIEWER_LIVE === '1' ? 'http://127.0.0.1:4178' : await start(t)
  process.env.TEMP = process.env.TMP = root
  await mkdir(evidence, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === url) return route.continue()
    errors.push(route.request().url())
    return route.abort()
  })
  await page.goto(url)
  const rows = page.locator('#events button')
  const video = page.locator('video')
  const seek = page.locator('#seek')
  const capture = name => page.screenshot({ path: evidence + 'habituation-' + name + '.png', fullPage: true })
  const check = async (tick, name = 'arknights') => {
    await page.waitForFunction(i => {
      const video = document.querySelector('video')
      return !video.seeking && video.paused && Math.abs(video.currentTime * 10 - i) < .001 &&
        document.querySelector('#seek').valueAsNumber === i
    }, tick)
    assert.equal(await page.textContent('#time'), clock(name, tick))
  }
  const pixel = (cell, edge = false) => {
    const { x, y, width, height } = cellRect(cell % 16, Math.floor(cell / 16))
    return page.locator('#overlay').evaluate((c, [x, y]) => [...c.getContext('2d').getImageData(x, y, 1, 1).data],
      [x + width / 2, edge ? y + height : y + height / 2])
  }
  await page.waitForSelector('#experiences button')
  if (!experience) await page.click('#eventTab')
  const replay = async (name, tick) => {
    await video.evaluate(v => {
      window.replayFrames = []
      function observe(_, { mediaTime }) {
        window.replayFrames.push([Math.round(mediaTime * 10), document.querySelector('#seek').valueAsNumber])
        if (window.replayFrames.length < 22) v.requestVideoFrameCallback(observe)
      }
      v.requestVideoFrameCallback(observe)
    })
    await page.click('#replay')
    await page.waitForFunction(() => window.replayFrames.length === 22)
    const frames = await page.evaluate(() => window.replayFrames)
    assert.equal(frames[0][0], tick - 20)
    for (const [actual, displayed] of frames) assert.equal(displayed, actual)
    t.diagnostic(name + ' replay frames ' + frames[0][0] + '–' + frames.at(-1)[0] + ' matched displayed ticks')
  }
  return { page, rows, video, seek, capture, check, pixel, replay, errors }
}

test('Arknights playback and detection controls on the real recording', async t => {
  const raw = await readFile(data, 'utf8')
  const analysis = JSON.parse(raw)
  const { events } = analysis
  const end = analysis.frames.length - 1
  const { page, rows, video, seek, capture, check, pixel, replay, errors } = await openViewer(t)
  await check(0)
  assert.equal(await rows.count(), analysis.events.length)
  assert.equal(await page.textContent('#live'), '基準を計測中')
  assert.ok((await pixel(67))[3] > 0) // extra hat mask
  assert.equal((await pixel(68))[3], 0)
  await capture('start')
  await page.click('#next')
  await check(events[0].tick)
  assert.equal(await rows.first().getAttribute('aria-current'), 'true')
  const negative = events.findIndex(e => e.score < 0)
  await rows.nth(negative).click()
  await check(events[negative].tick)
  const blue = await pixel(events[negative].cell)
  assert.ok(blue[2] > blue[0])
  const pair = events.findIndex((e, i) => e.tick === events[i + 1]?.tick)
  assert.ok(pair >= 0)
  await rows.nth(pair).click()
  await check(events[pair].tick)
  await page.waitForSelector('#events button:nth-child(' + (pair + 1) + ')[aria-current]')
  await page.click('#next')
  await page.waitForSelector('#events button:nth-child(' + (pair + 2) + ')[aria-current]')
  await check(events[pair].tick)
  await page.click('#prev')
  await page.waitForSelector('#events button:nth-child(' + (pair + 1) + ')[aria-current]')
  await check(events[pair].tick)
  const positive = events.findIndex((e, i) => e.score > 0 && e.tick === events[i + 1]?.tick)
  assert.ok(positive >= 0)
  const { tick, cell } = events[positive]
  await rows.nth(positive).click()
  await check(tick)
  const bounds = await video.boundingBox()
  assert.deepEqual(await page.locator('#overlay').boundingBox(), bounds)
  assert.ok(Math.abs(bounds.width / bounds.height - 16 / 9) < .001)
  assert.deepEqual(await pixel(cell, true), [110, 234, 204, 255])
  assert.ok((await pixel(cell))[0] > (await pixel(cell))[2])
  await capture('event')
  await page.uncheck('#boxes')
  assert.notDeepEqual(await pixel(cell, true), [110, 234, 204, 255])
  await page.uncheck('#heat')
  assert.equal((await pixel(cell))[3], 0)
  await page.uncheck('#mask')
  assert.equal((await pixel(67))[3], 0)
  await capture('clean')
  await page.click('#reset')
  assert.deepEqual(await pixel(cell, true), [110, 234, 204, 255])
  await replay('arknights', tick)
  await page.click('#play')
  if (seconds >= 180) {
    // At 5:44, check both the entrance (D4) and the separate description (O2).
    const entrance = events.findIndex(e => e.tick === 440 && e.cell === 51)
    assert.ok(entrance >= 0 && events.some(e => e.tick === 440 && e.cell === 30))
    await rows.nth(entrance).click()
    await check(440)
    assert.deepEqual(await pixel(51, true), [110, 234, 204, 255])
    await capture('arknights-5m44-d4')
    await page.uncheck('#heat')
    await page.uncheck('#mask')
    await capture('arknights-5m44-boxes')
    await page.check('#heat')
    await page.check('#mask')
  }
  await seek.press('End')
  await check(end)
  await seek.press('ArrowLeft')
  await check(end - 1)
  await rows.last().click()
  await check(events.at(-1).tick)
  await page.waitForSelector('#events button:last-child[aria-current]')
  assert.equal(await page.isDisabled('#next'), true)
  await capture('last-event')
  await page.locator('#sensitivity').press('Home')
  assert.equal(await rows.count(), selectEvents(analysis, 20).length)
  await page.fill('#limit', '128')
  await page.press('#limit', 'Enter')
  await page.waitForSelector('#manual')
  assert.equal(await rows.count(), 0)
  for (const id of ['prev', 'next']) assert.equal(await page.isDisabled('#' + id), true)
  await seek.press('Home')
  await check(0)
  await seek.click({ position: { x: (await seek.boundingBox()).width * .6, y: 10 } })
  const clicked = Number(await seek.inputValue())
  assert.ok(Math.abs(clicked - end * .6) <= 5)
  await check(clicked)
  await capture('zero')
  await page.click('#replay')
  await page.waitForFunction(i => document.querySelector('video').currentTime < i / 10 - 1, clicked)
  await page.click('#play')
  await page.click('#toRange')
  assert.equal(await page.inputValue('#limit'), '20.0')
  await page.click('#reset')
  assert.equal(await rows.count(), analysis.events.length)
  assert.equal(await readFile(data, 'utf8'), raw)
  for (const [width, height] of [[1280,720], [1366,768], [1920,1080]]) {
    await page.setViewportSize({width, height})
    assert.ok(await page.evaluate(() => document.body.scrollHeight <= innerHeight && document.body.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
})

test('switch recordings during replay, keep settings and navigate dense results', async t => {
  const { page, rows, video, seek, capture, check, pixel, replay, errors } = await openViewer(t)
  const recordings = {}
  const select = async name => {
    const startTime = performance.now()
    await page.click('[data-source="' + name + '"]')
    await page.waitForSelector('main')
    t.diagnostic(name + ' switch to visible viewer: ' + Math.round(performance.now() - startTime) + ' ms')
    assert.equal(await page.getAttribute('nav [aria-pressed=true]', 'data-source'), name)
    assert.equal(await video.evaluate(v => new URL(v.currentSrc).pathname), '/tmp/' + name + '/replay.mp4')
    assert.equal(await page.getAttribute('#play', 'aria-label'), '再生')
    await check(0, name)
  }
  for (const name of Object.keys(sources)) {
    const raw = recordings[name] = await readFile(root + name + '/analysis.json', 'utf8')
    const analysis = JSON.parse(raw)
    if (name !== 'arknights') await select(name)
    assert.equal(await rows.count(), analysis.events.length)
    assert.equal(await page.inputValue('#limit'), '3.0')
    await page.click('#play')
    await page.waitForFunction(() => document.querySelector('#seek').valueAsNumber >= 3)
    assert.equal(await video.evaluate(v => v.paused), false)
    await page.click('#play')
    const end = analysis.frames.length - 1
    assert.equal(end, seconds * 10 - 1)
    assert.equal(await video.evaluate(v => v.duration), seconds)
    await seek.press('End')
    await check(end, name)
    const index = analysis.events.findLastIndex(event => event.tick <= end - 25)
    assert.ok(index >= 0 && analysis.events[index].tick > end / 2)
    const { tick, cell } = analysis.events[index]
    await rows.nth(index).click()
    await check(tick, name)
    assert.equal(await rows.nth(index).getAttribute('aria-current'), 'true')
    assert.deepEqual(await pixel(cell, true), [110, 234, 204, 255])
    await capture(name)
    t.diagnostic(name + ' ' + seconds + ' s, ' + analysis.events.length + ' events, ' + await rows.nth(index).innerText())
    await replay(name, tick)
    if (name === 'endfield' && seconds === 300) {
      // The final minute is quiet. Seeking and replay must still work without events.
      assert.ok(analysis.events.at(-1).tick < 2400)
      await seek.press('End')
      await check(end, name)
      assert.equal(await page.isDisabled('#next'), true)
      await capture('endfield-final')
      await seek.click({ position: { x: (await seek.boundingBox()).width * .95, y: 10 } })
      const silentTick = Number(await seek.inputValue())
      assert.ok(silentTick > 2400)
      await check(silentTick, name)
      await replay(name, silentTick)
    }
  }
  await select('arknights')
  await page.uncheck('#heat')
  await page.press('#sensitivity', 'End')
  await select('elden')
  assert.equal(await page.isChecked('#heat'), false)
  assert.equal(await page.inputValue('#limit'), '0.5')
  const dense = selectEvents(JSON.parse(recordings.elden), 0.5)
  t.diagnostic('elden at 0.5: ' + dense.length + ' events')
  assert.equal(await rows.count(), dense.length)
  await rows.last().click()
  await check(dense.at(-1).tick, 'elden')
  assert.equal(await page.isDisabled('#next'), true)
  await page.click('#prev')
  await check(dense.at(-2).tick, 'elden')
  await page.waitForSelector('#events button:nth-last-child(2)[aria-current]')
  await capture('elden-dense')
  const resetTime = performance.now()
  await page.click('#reset')
  assert.equal(await page.isChecked('#heat'), true)
  assert.equal(await rows.count(), JSON.parse(recordings.elden).events.length)
  t.diagnostic('elden reset to initial results: ' + Math.round(performance.now() - resetTime) + ' ms')
  await seek.press('End')
  await check(seconds * 10 - 1, 'elden')
  for (const [name, raw] of Object.entries(recordings)) {
    assert.equal(await readFile(root + name + '/analysis.json', 'utf8'), raw)
  }
  assert.deepEqual(errors, [])
})

test('experience boundaries, independent tuning, paired playback and return', { skip: seconds !== 300 }, async t => {
  const { page, seek, check, capture, errors } = await openViewer(t, true)
  const rows = page.locator('#experiences button')
  const enter = async (id, value) => {
    await page.fill(id, String(value))
    await page.press(id, 'Enter')
  }
  const counts = () => page.locator('.track-labels b').evaluateAll(elements => elements.map(el => Number(el.textContent)))
  const summary = () => page.textContent('#summary')
  await page.click('#next')
  await check(36)
  assert.match(await summary(), /照合不可/)
  assert.ok(await page.isDisabled('#compare'))
  await page.click('#next')
  await check(81)
  assert.match(await summary(), /一致する過去なし/)
  await page.click('#prev')
  await check(36)
  await seek.press('End')
  await check(2999)
  assert.match(await summary(), /未確定/)
  await page.click('[data-source=elden]')
  await rows.first().waitFor()
  await check(0, 'elden')
  for (const [limit, expected] of [[1, [3080, 143, 137]], [10, [270, 76, 76]], [16, [99, 44, 44]], [3, [1094, 124, 122]]]) {
    await page.getByRole('button', { name: String(limit), exact: true }).click()
    assert.deepEqual(await counts(), expected)
    assert.equal(await rows.count(), expected[1])
  }
  await enter('#limit', 4.3)
  assert.deepEqual(await counts(), [833, 113, 113])
  await page.click('#reset')
  await rows.nth(9).click()
  await check(280, 'elden')
  assert.match(await summary(), /直感 1:02:18.0.*確定 1:02:20.0.*1回目.*5.251 → 5.251.*残る.*照合元なし/)
  await capture('default')
  await enter('#similarity', .229)
  assert.match(await summary(), /1回目.*残る/)
  await enter('#similarity', .228)
  assert.match(await summary(), /4回目.*1.801.*見送り/)
  await enter('#similarity', .2)
  assert.match(await summary(), /7回目.*5.251 → 0.618.*見送り.*照合元 1:01:59.8/)
  assert.deepEqual(await counts(), [1094, 124, 5])
  await capture('suppressed')
  await enter('#coefficient', 1)
  assert.deepEqual(await counts(), [1094, 124, 124])
  await enter('#coefficient', 0)
  assert.match(await summary(), /7回目.*5.251 → 0.000.*見送り/)
  await enter('#coefficient', .7)
  await seek.press('ArrowRight')
  await check(281, 'elden')
  // Record the actual decoder positions at paint time independently of the UI labels.
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage
    window.positions = []
    CanvasRenderingContext2D.prototype.drawImage = function (video, ...args) {
      if (video instanceof HTMLVideoElement && this.canvas.closest('dialog')) {
        window.positions.push([this.canvas.id, Math.round(video.currentTime * 10), video.readyState, video.seeking])
      }
      return draw.call(this, video, ...args)
    }
  })
  await page.click('#compare')
  const matches = page.locator('#matches button')
  assert.equal(await matches.count(), 5)
  assert.match(await matches.first().textContent(), /1:01:59.8照合元.*0.228783/)
  assert.equal(await page.locator('#matches b').count(), 1)
  await page.waitForFunction(() => window.positions.length >= 64)
  const frames = await page.evaluate(() => window.positions)
  for (let i = 0; i < 32; i++) {
    for (const [side, start] of [[0, 280], [1, 98]]) {
      const [id, tick, ready, seeking] = frames[i * 2 + side]
      assert.equal(id, side ? 'pastFrame' : 'currentFrame')
      assert.equal(tick, start - 10 + i % 30)
      assert.ok(ready >= 2 && !seeking)
    }
  }
  await page.click('#atStart')
  await page.waitForFunction(() => document.querySelector('#currentTime').textContent === '1:02:18.0')
  assert.equal(await page.textContent('#pastTime'), '1:01:59.8')
  await capture('synchronized')
  for (const [i, expected] of ['1:01:59.8', '1:02:10.3', '1:01:57.8', '1:02:01.9', '1:02:08.3'].entries()) {
    await matches.nth(i).click()
    await page.click('#atStart')
    await page.waitForFunction(clock => document.querySelector('#pastTime').textContent === clock, expected)
    assert.equal(await page.textContent('#currentTime'), '1:02:18.0')
    assert.equal(await matches.nth(i).getAttribute('aria-pressed'), 'true')
  }
  await capture('alternate')
  await page.click('#back')
  await check(281, 'elden')
  await page.click('#reset')
  assert.deepEqual(await counts(), [1094, 124, 122])
  await page.click('#compare')
  assert.equal(await page.locator('#matches b').count(), 0)
  await page.keyboard.press('Escape')
  await check(281, 'elden')
  await enter('#limit', 128)
  assert.deepEqual(await counts(), [0, 0, 0])
  for (const id of ['#compare', '#prev', '#next']) assert.ok(await page.isDisabled(id))
  await capture('empty')
  await page.click('#reset')
  await page.click('[data-source=arknights]')
  await rows.first().waitFor()
  await check(0)
  assert.equal(await rows.count(), 98)
  assert.ok(await page.isDisabled('#compare'))
  assert.deepEqual(errors, [])
})

test('24 conditions in the viewer and replay on both sides of 150 s', { skip: seconds !== 300 }, async t => {
  const { page, seek, check, capture, errors } = await openViewer(t, true)
  const matrix = []
  const examples = {
    // [experience index, intuition, actual match, runner-up], in 100 ms ticks
    arknights: [[4, 179, 136, 159], [50, 1540, 1411, 1259]],
    elden: [[9, 280, 98, 203], [61, 1502, 1209, 637]],
    endfield: [[3, 213, 66, 185], [22, 1753, 1471, 1423]],
  }
  for (const [name, pairs] of Object.entries(examples)) {
    await page.click('[data-source=' + name + ']')
    await page.waitForSelector('#experiences button')
    await check(0, name)
    for (const threshold of [1, 10, 16, 3]) {
      await page.getByRole('button', { name: String(threshold), exact: true }).click()
      for (const boundary of [.5, .2]) {
        await page.fill('#similarity', String(boundary))
        await page.press('#similarity', 'Enter')
        assert.equal(Number(await page.inputValue('#limit')), threshold)
        assert.equal(Number(await page.inputValue('#coefficient')), .7)
        // Read the displayed rows separately from the chart totals. Each row shows
        // its start, so the first half can confirm experiences starting at <=148 s.
        const readings = await page.evaluate(start => {
          const tick = row => {
            const stamp = row.firstChild.textContent.split(':').reduce((s, part) => s * 60 + Number(part), 0)
            return Math.round((stamp - start) * 10)
          }
          const raw = Array.from(document.querySelectorAll('#events button'), tick)
          const rows = [...document.querySelectorAll('#experiences button')]
          const count = first => {
            const batch = rows.filter(row => (tick(row) + 20 <= 1500) === first)
            return {
              raw: raw.filter(t => (t < 1500) === first).length,
              confirmed: batch.length,
              retained: batch.filter(row => row.lastChild.textContent === '残る').length,
            }
          }
          const [total, confirmed, retained] = Array.from(document.querySelectorAll('.track-labels b'), n => Number(n.textContent))
          return { first: count(true), second: count(false), all: { raw: total, confirmed, retained } }
        }, sources[name].start)
        for (const key of ['raw', 'confirmed', 'retained']) {
          assert.equal(readings.first[key] + readings.second[key], readings.all[key])
        }
        matrix.push({ name, threshold, boundary, ...readings })
      }
    }
    for (const [half, [index, tick, used, other]] of pairs.entries()) {
      await page.locator('#experiences button').nth(index).click()
      await check(tick, name)
      const summary = await page.textContent('#summary')
      assert.ok(summary.includes('確定 ' + clock(name, tick + 20)))
      assert.ok(summary.includes('照合元 ' + clock(name, used)))
      if (name === 'elden' && half === 1) assert.ok(summary.includes('<0.001'))
      await seek.press('ArrowRight')
      await check(tick + 1, name)
      await page.click('#compare')
      const matches = page.locator('#matches button')
      assert.ok((await matches.first().textContent()).includes(clock(name, used) + '照合元'))
      await page.waitForFunction(() => document.querySelector('#moment').valueAsNumber >= -6 &&
        document.querySelector('#pastTime').textContent !== '読み込み中')
      await page.click('#atStart')
      await page.waitForFunction(expected => document.querySelector('#currentTime').textContent === expected, clock(name, tick))
      assert.equal(await page.textContent('#pastTime'), clock(name, used))
      await capture(name + (half ? '-second' : '-first'))
      await matches.nth(1).click()
      await page.click('#atStart')
      await page.waitForFunction(expected => document.querySelector('#pastTime').textContent === expected, clock(name, other))
      assert.equal(await page.textContent('#currentTime'), clock(name, tick))
      assert.equal(await matches.nth(1).getAttribute('aria-pressed'), 'true')
      assert.equal(await page.locator('#matches button:first-child b').textContent(), '照合元')
      await page.click('#back')
      await check(tick + 1, name)
    }
    await page.fill('#limit', '4.3')
    await page.press('#limit', 'Enter')
    assert.equal(await page.inputValue('#sensitivity'), '-4.3')
    await page.click('#reset')
    assert.equal(await page.inputValue('#limit'), '3.0')
    assert.equal(Number(await page.inputValue('#similarity')), .5)
  }
  assert.equal(matrix.length, 24)
  assert.deepEqual(errors, [])
  await writeFile(evidence + 'habituation-matrix.json', JSON.stringify(matrix, null, 2))
})
