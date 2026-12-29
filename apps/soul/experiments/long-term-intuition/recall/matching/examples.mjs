import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { time, reasons } from '../web/model.mjs'

const { chromium } = createRequire(new URL('../../../../../editor/package.json', import.meta.url))('@playwright/test')
const examples = [
  ['elden', 1, 'D-II', 'D-III'],
  ['elden', 2, 'B-II', 'B-III'],
  ['elden', 2, 'D-II', 'D-III'],
  ['elden', 3, 'B-II', 'B-III'],
  ['arknights', 5, 'B-II', 'B-III'],
  ['arknights', 9, 'C-III', 'E-III'],
  ['endfield', 15, 'D-III', 'D-IV'],
]
const origin = 'http://127.0.0.1:43782'
const data = new Map()
const counts = { I: 0, II: 0, III: 0, IV: 0 }
for (const id of new Set(examples.map(e => e[0]))) {
  const { points } = JSON.parse(readFileSync(new URL('../../tmp/recall/matching/' + id + '.json', import.meta.url)))
  data.set(id, points)
  for (const point of points) for (const [key, rows] of Object.entries(point.bce)) {
    const winner = rows.find(r => r.E.rank === 1)
    if (winner.B.rank > 5 && winner.C.rank > 5) counts[key]++
  }
}
console.log('E first, B and C both outside top five', counts)

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  console.log('Chrome', browser.version())
  for (const [clip, point, left, right] of examples) {
    const target = data.get(clip)[point]
    const url = origin + '/#' + new URLSearchParams({ clip, point, left, right })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', err => errors.push(err.name))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status()) })
    await page.goto(url)
    await page.waitForFunction(ms => {
      const video = document.querySelector('video')
      return document.querySelector('#status').hidden && video.readyState >= 2 && !video.seeking &&
        Math.round(video.currentTime * 1000) === ms &&
        ['left', 'right'].every(side => document.querySelector('#' + side + ' .detail p'))
    }, target.availableMs)
    for (const [side, key] of Object.entries({ left, right })) {
      const panel = page.locator('#' + side)
      const { candidates, event } = target.conditions[key]
      const first = candidates[0]
      assert.equal(await panel.locator('.past').inputValue() + '-' + await panel.locator('.now').inputValue(), key)
      assert.ok((await panel.locator('.stamp').textContent()).includes(time(target.availableMs)))
      assert.equal(await panel.locator('.candidate').inputValue(), '1')
      const detail = await panel.locator('.detail').textContent()
      assert.ok(detail.includes(first.experienceId))
      assert.equal(await panel.locator('.detail p').count(), Object.keys(first.semantic).length + Number(!!first.visual))
      const decision = await panel.locator('.decision').textContent()
      assert.ok(decision.includes(reasons[event.reason]) && decision.includes(event.score.toFixed(3)))
      await panel.locator('.detail button').first().click()
      await page.waitForSelector('dialog mark')
      await page.click('#close')
    }
    assert.deepEqual(errors, [])
    console.log(url, time(target.availableMs), ...[left, right].map(k => {
      const { event } = target.conditions[k]
      return event.reason + ' ' + event.score.toFixed(3)
    }))
    await page.close()
  }
} finally {
  await browser.close()
}
