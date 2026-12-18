import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { isUtf8 } from 'node:buffer'
import { parseIFacialMocapFrame } from '../../apps/runtime-player/src/main/controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-frame-parser.ts'

export const steps = [
  ['楽に正面を向く', 10],
  ['左右に首を傾けて戻す', 10],
  ['左右を向いて戻す', 10],
  ['上下を見てうなずく', 10],
  ['画面を覗き込んで戻る', 10],
  ['普通に話す、瞬きする、笑う', 15],
  ['配信中のつもりで自由に過ごす', 30],
]
export const prepareMs = 3000

export function valid(bytes) {
  if (!isUtf8(bytes)) return false
  const frame = parseIFacialMocapFrame(bytes.toString())
  return !frame.diagnostics.malformedSegmentCount &&
    !!(frame.head || frame.eyes || Object.keys(frame.blendshapes).length)
}

export function inspect({ frames, durationMs }) {
  let invalid = 0, gaps = 0, maxMs = 0, prev = 0
  function visit(t) {
    if (!Number.isFinite(t) || t < prev || t > durationMs) throw Error('時刻が不正です')
    const gap = t - prev
    if (gap > 100) gaps++
    maxMs = Math.max(maxMs, gap)
    prev = t
  }
  for (const { ms, raw } of frames) {
    visit(ms)
    const bytes = Buffer.from(raw, 'base64')
    if (bytes.toString('base64') !== raw || !valid(bytes)) invalid++
  }
  visit(durationMs)
  const count = frames.length
  return { count, invalid, maxMs, gaps, ok: !!count && !invalid && !gaps }
}

export function archive(dir, source) {
  const path = i => join(dir, String(i + 1) + '.json')
  function read(i) {
    const take = JSON.parse(readFileSync(path(i), 'utf8'))
    if (take.source !== source || take.index !== i || take.durationMs !== steps[i][1] * 1000)
      throw Error('区間または入力種別が一致しません')
    return take
  }
  return {
    read,
    summaries: () => steps.map((_, i) => existsSync(path(i)) ? inspect(read(i)) : null),
    save(take) {
      mkdirSync(dir, { recursive: true })
      const file = path(take.index)
      writeFileSync(file + '.tmp', JSON.stringify({ ...take, source }))
      renameSync(file + '.tmp', file)
      return inspect(read(take.index))
    },
  }
}

export class Recorder {
  constructor(store) {
    this.store = store
    this.results = store.summaries()
    this.queue = []
    this.recent = []
    this.last = -Infinity
    this.lastValid = -Infinity
  }

  signal(now) {
    this.recent = this.recent.filter(t => now - t < 1000)
    const ready = now - this.lastValid < 1000
    const label = ready ? '受信中' : now - this.last < 1000 ? '形式不正' :
      this.last === -Infinity ? '受信待ち' : '受信停止'
    return { ready, label, hz: this.recent.length }
  }

  start(now, only) {
    if (this.queue.length || !this.signal(now).ready) throw Error('受信状態を確認してください')
    const indices = steps.map((_, i) => i).filter(i => !this.results[i]?.ok &&
      (only === undefined || only === i))
    if (!indices.length) throw Error('対象の区間がありません')
    this.queue = indices
    this.prepare(now)
  }

  prepare(now) {
    const index = this.queue[0]
    this.take = { index, durationMs: steps[index][1] * 1000, frames: [] }
    this.begin = now + prepareMs
  }

  stop() {
    this.take = null
    this.queue = []
  }

  tick(now) {
    if (!this.take) return null
    const elapsed = now - this.begin
    const { durationMs, index } = this.take
    if (elapsed >= durationMs) {
      const take = this.take
      this.take = null
      this.results[index] = this.store.save(take)
      this.queue.shift()
      if (!this.queue.length) return null
      this.prepare(now)
      return this.tick(now)
    }
    return { index, preparing: elapsed < 0, remaining: elapsed < 0 ? -elapsed : durationMs - elapsed }
  }

  receive(now, bytes) {
    this.last = now
    this.recent.push(now)
    if (valid(bytes)) this.lastValid = now
    this.tick(now)
    if (this.take && now >= this.begin)
      this.take.frames.push({ ms: now - this.begin, raw: bytes.toString('base64') })
  }
}
