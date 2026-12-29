import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { past, now } from './model.mjs'

const { chromium } = createRequire(new URL('../../../../../editor/package.json', import.meta.url))('@playwright/test')
const dir = fileURLToPath(new URL('../../tmp/recall/web/', import.meta.url))
await mkdir(dir, {recursive:true})
const origin = 'http://127.0.0.1:43782'
const browser = await chromium.launch({channel:'chrome', headless:true})
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (new URL(r.url()).origin !== origin) errors.push('external request') })
  page.on('response', r => { if (r.status() >= 400) errors.push(r.url() + ' ' + r.status()) })
  const wait = async () => {
    await page.waitForFunction(() => document.querySelector('#status').hidden &&
      document.querySelector('video').readyState >= 2 && !document.querySelector('video').seeking &&
      [...document.querySelectorAll('.detail')].every(el => el.querySelector('p')))
  }
  const shot = name => page.screenshot({path:dir + name + '.png',fullPage:true})
  const change = async (selector, value) => { await page.selectOption(selector,value); await wait() }
  const read = selector => page.locator(selector).textContent()
  const position = () => page.locator('video').evaluate(v => v.currentTime)
  await page.goto(origin)
  await wait()
  assert.equal(await position(),128.352)
  assert.equal(await page.locator('#points [aria-current=true] span').count(),1)
  for (const [width,height] of [[1440,900],[1280,720],[390,844],[960,870]]) {
    await page.setViewportSize({width,height})
    await shot('comparison-' + width)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.setViewportSize({width:1440,height:900})
  const anchor = await page.locator('#right .decision').boundingBox()
  for (const method of Object.keys(past)) {
    await change('#left .past',method)
    for (const current of Object.keys(now)) {
      await change('#left .now',current)
      assert.equal(await position(),128.352)
      assert.equal(await read('#left .stamp'),await read('#right .stamp'))
      assert.deepEqual(await page.locator('#right .decision').boundingBox(),anchor)
      assert.equal(await page.locator('#left .candidate option').count(),30)
      assert.equal(await page.locator('#left .detail button').count(),1 + (method==='E') + (current==='IV'))
    }
  }
  await shot('combined')
  for (const read of await page.locator('#left .detail button').all()) {
    await read.click()
    await page.waitForSelector('dialog mark')
    assert.ok(await page.locator('dialog mark').first().evaluate(mark => {
      const content = mark.closest('.content').getBoundingClientRect(), r = mark.getBoundingClientRect()
      return r.top < content.bottom && r.bottom > content.top
    }))
    await shot('source')
    await page.click('#close')
    assert.equal(await position(),128.352)
  }
  await change('#right .candidate','30')
  await change('#right .past','A')
  await change('#right .candidate','30')
  const scroll = await page.locator('#right .detail').evaluate(el => {
    el.scrollTop = 60
    return el.scrollTop
  })
  assert.ok(scroll > 0)
  await change('#left .past','D')
  assert.equal(await page.inputValue('#right .candidate'),'30')
  assert.equal(await page.locator('#right .detail').evaluate(el=>el.scrollTop),scroll)
  await change('#left .past','E')
  const before = await read('#left .decision')
  for (const [id,value] of [['threshold',0],['interval',0],['habit',0],['half',60]]) {
    await page.locator('#' + id).evaluate((el,x) => {
      el.value=x
      el.dispatchEvent(new Event('input',{bubbles:true}))
    },value)
  }
  assert.notEqual(await read('#left .decision'),before)
  assert.match(await read('#right .decision'),/12 \/ 12/)
  await page.click('#reset')
  assert.equal(await read('#left .decision'),before)
  await page.click('#left .decision button')
  await page.click('dialog .content button')
  await wait()
  await page.click('#soul')
  await wait()
  assert.notEqual(await read('#left .events'),await read('#right .events'))
  await page.click('#screen')
  await wait()
  assert.ok(await page.locator('#right .screen').count())
  for (const [id, count] of [['arknights',28],['endfield',29],['elden',12]]) {
    await change('#clip',id)
    assert.equal(await page.locator('#points button').count(),count)
    await page.click('#next')
    await wait()
    await page.click('#prev')
    await wait()
    await page.locator('#points button').last().click()
    await wait()
    assert.equal(await read('#left .stamp'),await read('#right .stamp'))
  }
  await page.click('#jump')
  await wait()
  assert.equal(await position(),128.352)
  await page.locator('video').evaluate(v=>{ v.currentTime=128.1; return v.play() })
  await page.waitForFunction(()=>document.querySelector('#left .stamp').textContent.includes('2:08.352'))
  await page.locator('video').evaluate(v=>v.pause())
  assert.equal(await read('#left .stamp'),await read('#right .stamp'))
  await page.goto('about:blank')
  await page.goto(origin + '/#clip=elden&point=1&left=D-I&right=B-III')
  await wait()
  assert.equal(await position(),114.88)
  assert.equal(await page.inputValue('#left .past'),'D')
  assert.equal(await page.inputValue('#right .now'),'III')
  await change('#left .candidate','3')
  await page.click('#left .detail button')
  await page.waitForSelector('dialog mark')
  assert.match(await read('#title'),/54–65 行/)
  await page.click('#close')
  await page.goto(origin + '/#clip=elden&point=2&left=B-II&right=B-III')
  await page.waitForFunction(() => document.querySelector('#left .now').value === 'II')
  await wait()
  assert.equal(await position(),128.352)
  assert.deepEqual(errors,[])
  console.log('Chrome OK: 20 conditions, 3 clips, 4 viewports, source, controls, playback')
} catch(err) {
  const page = browser.contexts()[0].pages()[0]
  await page.screenshot({path:dir+'error.png', fullPage:true})
  console.log(await page.locator('#status').allTextContents())
  throw err
} finally { await browser.close() }
