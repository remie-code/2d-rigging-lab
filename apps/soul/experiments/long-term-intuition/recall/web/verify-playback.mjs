// Run against the local viewer in isolated Chrome contexts. No seeks after playback starts.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { reasons, time } from './model.mjs'

const { chromium } = createRequire(new URL('../../../../../editor/package.json', import.meta.url))('@playwright/test')
const output = new URL('../../tmp/recall/web/', import.meta.url)
const json = async path => JSON.parse(await readFile(new URL('../../tmp/recall/' + path, import.meta.url),'utf8'))
const origin = 'http://127.0.0.1:43782'
const rate = 4
const clips = [['arknights','B-III','C-III'],['elden','E-II','E-III'],['endfield','D-III','D-IV']]

async function prepare(browser, [clip,left,right]) {
  const page = await browser.newPage({viewport:{width:1440,height:900}})
  const errors = []
  page.on('pageerror', err => errors.push(err.name))
  page.on('console', msg => { if (['error','warning'].includes(msg.type())) errors.push(msg.type()) })
  page.on('request', req => { if (new URL(req.url()).origin !== origin) errors.push('external request') })
  page.on('response', res => { if (res.status() >= 400) errors.push(res.status()) })
  page.on('requestfailed', req => {
    // Chrome cancels previous range requests when the initial example seeks, before the timed run.
    if (!(req.resourceType() === 'media' && req.failure()?.errorText === 'net::ERR_ABORTED'))
      errors.push(req.failure()?.errorText)
  })
  await page.goto(origin + '/#clip=' + clip + '&point=0&left=' + left + '&right=' + right)
  await page.waitForFunction(() => document.querySelector('#status').hidden &&
    document.querySelector('video').readyState >= 2 && !document.querySelector('video').seeking &&
    document.querySelectorAll('.detail p').length >= 2)
  await page.selectOption('#rate',rate + '×')
  await page.click('#prev')
  await page.waitForFunction(() => !document.querySelector('video').seeking &&
    document.querySelector('video').currentTime === 0 && !document.querySelector('.stamp').textContent)
  return {page, clip, left, right, errors}
}

async function run({page, clip, left, right, errors}) {
  const observation = await page.evaluate(async () => {
    const video = document.querySelector('video')
    const points = []
    let seeks = 0, stalls = 0
    video.addEventListener('seeking',()=>seeks++)
    video.addEventListener('stalled',()=>stalls++)
    const watch = new MutationObserver(() => {
      const sides = [...document.querySelectorAll('.panel')]
      const stamps = sides.map(el => el.querySelector('.stamp').textContent.split('　')[0])
      if (!stamps[0]) return
      if (points.at(-1)?.stamps[0] !== stamps[0]) {
        points.push({stamps, observedMs:Math.floor(video.currentTime*1000+1e-6),
          selected:[...document.querySelectorAll('#points button')].findIndex(b=>b.matches('[aria-current=true]'))})
      }
      const p = points.at(-1)
      p.sides = sides.map(el => ({
        id:el.querySelector('.detail small')?.textContent.split('　')[0],
        verdict:el.querySelector('.decision strong')?.textContent,
        cues:[...el.querySelectorAll('.detail p')].map(x=>x.textContent),
        inputs:[...el.querySelectorAll('.events > div > div')].map(x=>x.textContent),
      }))
    })
    watch.observe(document.querySelector('main'),{childList:true,subtree:true})
    const start = performance.now()
    const ended = new Promise((resolve,reject) => {
      const timer = setTimeout(()=>reject(Error('Playback timeout')),150000)
      video.onended = () => { clearTimeout(timer); resolve() }
      video.addEventListener('error',()=>reject(Error('Playback error')),{once:true})
    })
    await video.play()
    await ended
    const elapsedMs = Math.round(performance.now() - start)
    await new Promise(resolve => setTimeout(resolve,300))
    watch.disconnect()
    const {totalVideoFrames,droppedVideoFrames} = video.getVideoPlaybackQuality()
    return {points,seeks,stalls,elapsedMs,totalVideoFrames,droppedVideoFrames,
      end:video.currentTime,rate:video.playbackRate,ended:video.ended}
  })
  const {points,...metrics} = observation
  const expected = (await json('matching/' + clip + '.json')).points
  const inputs = (await json('present/' + clip + '.inputs.json')).points
  const experiences = new Map((await json('past/' + clip + '-cues.json')).experiences.map(x=>[x.experienceId,x]))
  assert.equal(metrics.rate,rate)
  assert.equal(metrics.end,300)
  assert.ok(metrics.ended && metrics.totalVideoFrames > metrics.droppedVideoFrames)
  assert.equal(metrics.seeks,0)
  assert.deepEqual(errors,[])
  assert.equal(points.length,expected.length)
  const log = points.map((p,i) => {
    const {availableMs,conditions,pointId} = expected[i]
    assert.deepEqual(p.stamps,[time(availableMs),time(availableMs)])
    assert.equal(p.selected,i)
    assert.ok(p.observedMs >= availableMs && p.observedMs < (expected[i+1]?.availableMs ?? 300001))
    const winners = [left,right].map((key,n) => {
      const side = p.sides[n], {event,candidates:[best]} = conditions[key]
      const ex = experiences.get(best.experienceId)
      const cues = Object.entries(best.semantic).map(([k,item])=>ex[k][item.index])
      if (best.visual) cues.push(ex.A[best.visual.index])
      assert.equal(side.id,best.experienceId)
      assert.ok(JSON.stringify(cues) === JSON.stringify(side.cues),'cue mismatch ' + pointId)
      assert.ok(JSON.stringify(inputs[i].inputs[key.split('-')[1]].events.map(x=>x.text)) ===
        JSON.stringify(side.inputs),'input mismatch ' + pointId)
      assert.equal(side.verdict,(event.accepted ? '採用' : '見送り · ' + reasons[event.reason]) +
        '　' + event.score.toFixed(3))
      return {key,id:side.id,reason:event.reason}
    })
    return {pointId,availableMs,observedMs:p.observedMs,lagMs:p.observedMs-availableMs,winners}
  })
  return {clip,left,right,...metrics,errors,count:log.length,maxPlayheadLagMs:Math.max(...log.map(x=>x.lagMs)),log}
}

await mkdir(output,{recursive:true})
const browser = await chromium.launch({channel:'chrome',headless:true})
try {
  const pages = await Promise.all(clips.map(clip=>prepare(browser,clip)))
  const start = performance.now()
  const results = await Promise.all(pages.map(run))
  assert.equal(results.reduce((n,r)=>n+r.count,0),69)
  const summary = {chrome:browser.version(),elapsedMs:Math.round(performance.now()-start),results}
  await writeFile(new URL('continuous.json',output),JSON.stringify(summary,null,2))
  console.log(JSON.stringify(summary,(key,val)=>key==='log'?undefined:val))
} finally { await browser.close() }
