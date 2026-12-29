import assert from 'node:assert/strict'
import test from 'node:test'
import { inputsAt } from './inputs.mjs'

const point = (availableMs, text) => ({ pointId: `test:${availableMs}`, availableMs,
  startMs: availableMs - 800, endMs: availableMs - 300, speaker: 'you', text })
const reply = (availableMs, text) => ({ fireId: availableMs, availableMs,
  startMs: availableMs - 1000, endMs: availableMs - 500, speaker: 'soul', text, partial: true })
const data = {
  points: [point(1000, '古い'), point(1001, '前'), point(31000, '今の一言'), point(31001, '次')],
  supplements: [reply(1000, '古い本人'), reply(25500, '返答'), reply(31001, '処理中')],
  audit: [{ text: '採用しない候補' }],
}
const a = [1, 0], b = [0, 1]

test('a single streamer utterance gives identical I and II even with a prior reply', () => {
  const { I, II, III } = inputsAt({ ...data, points: [data.points[0], data.points[2]] }, new Map(), 1).inputs
  assert.deepEqual(I, II)
  assert.notEqual(II.text, III.text)
})

test('window uses availability, keeps exact event text in I and preserves speaker order and gaps', () => {
  const { I, II, III } = inputsAt(data, new Map(), 2).inputs
  assert.equal(I.text, '［今／配信者］今の一言')
  assert.equal(I.events[0].text, '今の一言')
  assert.deepEqual(II.events.map(e => e.text), ['前', '今の一言'])
  assert.deepEqual(III.events.map(e => e.speaker), ['you', 'soul', 'you'])
  assert.deepEqual(III.events.map(e => e.gapMs), [null, 24499, 5500])
  assert.equal(III.text, '［29.999秒前／配信者］前\n［5.500秒前／チャッピー］返答\n［今／配信者］今の一言')
  assert.equal(III.events[1].partial, true)
  assert.equal(III.partialTranscript, true)
})

test('same time is eligible, no supplement means identical II and III', () => {
  const noReply = inputsAt({ ...data, supplements: [] }, new Map(), 2).inputs
  assert.deepEqual(noReply.II, noReply.III)
  const same = inputsAt({ ...data, supplements: [reply(31000, '同時')] }, new Map(), 2).inputs
  assert.deepEqual(same.III.events.map(e => e.text), ['前', '同時', '今の一言'])
  assert.equal(same.III.events.at(-1).gapMs, 0)
})

test('both frames must be inside window, no jump across missing frames, most recent tie wins', () => {
  const frames = new Map([[1000, [-1, 0]], [2000, a], [3000, a], [5000, [-1, 0]],
    [28000, a], [29000, b], [30000, a], [31000, b], [32000, [0, -1]]])
  const { IV } = inputsAt(data, frames, 2).inputs
  const screen = IV.events.find(e => e.speaker === 'screen')
  assert.equal(screen.missing, false)
  assert.equal(screen.missingFrames, 23)
  assert.equal(screen.fromMs, 30000)
  assert.equal(screen.endMs, 31000)
  assert.equal(screen.change, 1)
  assert.match(screen.text, /一部欠測/)
})

test('missing images are distinct from an observed static screen', () => {
  const at = frames => inputsAt(data, frames, 2).inputs.IV.events.find(e => e.speaker === 'screen')
  const missing = at(new Map([[2000, a], [4000, b]]))
  assert.equal(missing.missing, true)
  assert.equal(missing.change, null)
  assert.equal(missing.fromMs, null)
  const observed = at(new Map([[2000, a], [3000, a]]))
  assert.equal(observed.change, 0)
  assert.equal(observed.missing, false)
})

test('future speech and frames can change independently, while an earlier change is visible', () => {
  const frames = new Map([[29000, a], [30000, a], [31000, a], [32000, b]])
  const original = inputsAt(data, frames, 2)
  const changed = structuredClone(data)
  changed.points[3].text = '次を差し替え'
  changed.supplements[2].text = '後の返答'
  assert.deepEqual(inputsAt(changed, frames, 2), original)
  frames.set(32000, [NaN, NaN])
  assert.deepEqual(inputsAt(data, frames, 2), original)
  frames.set(30000, b)
  assert.notDeepEqual(inputsAt(data, frames, 2).inputs.IV, original.inputs.IV)
  changed.points[1].text = '既に聞いた別の発言'
  assert.notDeepEqual(inputsAt(changed, frames, 2).inputs.II, original.inputs.II)
})
