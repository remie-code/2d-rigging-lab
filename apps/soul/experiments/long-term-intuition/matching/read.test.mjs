import { test } from 'node:test'
import assert from 'node:assert/strict'
import { words } from './words.mjs'
import { candidatesFor, timeline } from './read.mjs'

test('word matching uses normalized words, removing duplicates and function words', () => {
  assert.deepEqual(words('ＯＫ！OK は　を 　の'), ['ok'])
  assert.deepEqual(words('！？'), [])
  assert.ok(words('青い空').includes('空'))
})

test('the earlier reference reuses single-method raw scores and reselects combined candidates', () => {
  const semantic = { method: 'semantic', grain: 'episode', earlierStats: { mean: 0.5, std: 0.125 },
    candidates: [{ score: 0.3, raw: 0.75 }] }
  const both = { method: 'combined', grain: 'episode', candidates: [{ id: 'a' }], earlierCandidates: [{ id: 'b' }] }
  assert.equal(candidatesFor(semantic, 'month-earlier')[0].score, 2)
  assert.equal(candidatesFor(semantic)[0].score, 0.3)
  assert.deepEqual([...timeline({ results: [semantic, both] }, 'combined', 'episode', 'month-earlier')][0].candidates,
    [{ id: 'b' }])
  semantic.earlierStats.std = 0
  assert.equal(candidatesFor(semantic, 'month-earlier')[0].score, 0)
})
