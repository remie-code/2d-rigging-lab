import { cellRect, crop, observation } from './sources.mjs'
import { buildExperiences } from './experience.mjs'
import { applyHabituation } from './habituation.mjs'
import { compare } from './comparison.mjs'

const $ = id => document.getElementById(id)
const video = document.querySelector('video')
const main = document.querySelector('main')
const tabs = document.querySelectorAll('nav button')
const overlay = $('overlay').getContext('2d')
const list = $('events')
const colors = ['#ffae65', '#70bcff']
const color = score => colors[Number(score < 0)]
const col = cell => cell % observation.columns
const row = cell => Math.floor(cell / observation.columns)
const rect = cell => cellRect(col(cell), row(cell))
const label = cell => String.fromCharCode(65 + col(cell)) + (row(cell) + 1)
const strength = score => (score > 0 ? '+' : '') + score.toFixed(2)
const adjusted = (score, digits) => score > 0 && score < 10 ** -digits ? '<' + 10 ** -digits : score.toFixed(digits)
let manifest, analysis, threshold, events, selected, previous, next
let built, result, activeExperience
let experienceMode = true
let tick = 0

function time(index) {
  const ms = manifest.startMs + index * manifest.stepMs
  const pad = n => String(n).padStart(2, '0')
  const hours = Math.floor(ms / 3600000)
  const minutes = Math.floor(ms / 60000) % 60
  return (hours ? hours + ':' + pad(minutes) : minutes) + ':' + pad(Math.floor(ms / 1000) % 60) + '.' + ms % 1000 / 100
}

function drawMask() {
  const ctx = overlay
  ctx.save()
  ctx.strokeStyle = '#ecf4ffab'
  ctx.setLineDash([5, 5])
  ctx.strokeRect(crop.x, crop.y, crop.width, crop.height)
  ctx.setLineDash([])
  ctx.beginPath()
  for (const cell of analysis.masked) {
    const r = rect(cell)
    ctx.rect(r.x, r.y, r.width, r.height)
  }
  ctx.clip()
  ctx.fillStyle = '#10182260'
  ctx.fillRect(0, 0, 960, 540)
  ctx.beginPath()
  for (let x = 0; x < 1500; x += 10) {
    ctx.moveTo(x, 0)
    ctx.lineTo(x - 540, 540)
  }
  ctx.strokeStyle = '#c5d2e36b'
  ctx.stroke()
  ctx.restore()
}

function drawOverlay(frame, active) {
  const ctx = overlay
  ctx.clearRect(0, 0, 960, 540)
  if ($('mask').checked) drawMask()
  if (frame.status !== 'ready') return
  if ($('heat').checked) {
    frame.scores.forEach((score, cell) => {
      if (!score) return
      const r = rect(cell)
      ctx.fillStyle = color(score)
      ctx.globalAlpha = Math.min(.72, Math.sqrt(Math.abs(score) / analysis.config.threshold) * .45)
      ctx.fillRect(r.x, r.y, r.width, r.height)
    })
    ctx.globalAlpha = 1
  }
  if (!$('boxes').checked) return
  for (const event of active) {
    const { x, y, width, height } = rect(event.cell)
    const focus = event === selected
    ctx.lineWidth = focus ? 6 : 4
    ctx.strokeStyle = '#090f17'
    ctx.strokeRect(x, y, width, height)
    ctx.lineWidth -= 2
    ctx.strokeStyle = focus ? '#6eeacc' : color(event.score)
    ctx.strokeRect(x, y, width, height)
    ctx.fillStyle = '#090f17'
    ctx.fillRect(x + 1, y + 1, 21, 15)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 12px Consolas, monospace'
    ctx.fillText(label(event.cell), x + 4, y + 13)
  }
}

function drawChart() {
  if (main.hidden) return
  const canvas = $('chart')
  const ctx = canvas.getContext('2d')
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = w * devicePixelRatio
  canvas.height = h * devicePixelRatio
  ctx.scale(devicePixelRatio, devicePixelRatio)
  const mid = Math.round(h * .23) + 2
  const step = (w - 3) / (analysis.frames.length - 1 || 1)
  const x = i => 1.5 + i * step
  ctx.fillStyle = '#37414d'
  for (const y of [mid, h * .4, h * .7]) ctx.fillRect(0, y, w, 1)
  for (const [i, { scores, status }] of analysis.frames.entries()) {
    const left = x(i) - step / 2
    if (status !== 'ready') {
      ctx.fillStyle = status === 'gap' ? '#603442' : '#252b34'
      ctx.fillRect(left, 0, Math.max(step, 1), h)
      continue
    }
    for (const score of [Math.max(...scores), Math.min(...scores)]) {
      if (!score) continue
      ctx.fillStyle = color(score)
      const size = Math.log1p(Math.abs(score)) / Math.log1p(128) * h * .14
      ctx.fillRect(left, mid, Math.max(1, step * .83), -Math.sign(score) * size)
    }
  }
  ctx.fillStyle = '#eaf0fa'
  const marker = step < 1 ? 2.5 : 5
  for (const event of events) {
    ctx.save()
    ctx.translate(x(event.tick), 6)
    ctx.rotate(Math.PI / 4)
    ctx.fillRect(-marker / 2, -marker / 2, marker, marker)
    ctx.restore()
  }
  // The duration bar begins at the intuition. Only its right edge is a decision.
  const scale = n => 3 + Math.log1p(n) / Math.log1p(128) * (h * .3 - 7)
  for (const item of result.experiences) {
    const start = x(item.startTick)
    const end = x(item.confirmedTick)
    ctx.fillStyle = '#9a9cec'
    ctx.fillRect(start, h * .7 - 2, Math.max(1, end - start - 1), -scale(item.strength))
    ctx.fillStyle = item.retained ? '#6eeacc' : '#ff9ea8'
    if (item.retained) {
      ctx.fillRect(end - 2, h - 2, 2, -scale(item.adjustedStrength))
    } else {
      ctx.font = '12px sans-serif'
      ctx.fillText('×', end - 4, h - 3)
    }
  }
  if (result.pending) {
    ctx.fillStyle = '#697381'
    ctx.fillRect(x(result.pending.startTick), h * .7 - 5, w, 3)
  }
}

function show(index) {
  tick = index
  $('time').textContent = time(tick)
  $('seek').value = tick
  $('seek').setAttribute('aria-valuetext', time(tick))
  const frame = analysis.frames[tick]
  const peak = frame.scores.reduce((a, b) => Math.abs(a) >= Math.abs(b) ? a : b)
  const live = $('live')
  live.textContent = frame.status === 'gap' ? '映像の欠落' : frame.status === 'warmup'
    ? '基準を計測中' : '最大 ' + strength(peak) + (peak ? ' ・ ' + label(frame.scores.indexOf(peak)) : '')
  live.className = peak ? (peak > 0 ? 'up' : 'down') : ''
  const active = events.filter(event => event.tick === tick)
  if (selected?.tick !== tick) selected = active[0]
  const pos = selected ? events.indexOf(selected) : events.findIndex(event => event.tick > tick)
  const experiences = result.experiences
  const last = experiences.findLastIndex(item => item.startTick <= tick)
  const current = result.pending && tick >= result.pending.startTick ? result.pending : experiences[last]
  if (experienceMode) {
    previous = experiences[current?.startTick === tick && current !== result.pending ? last - 1 : last]
    next = experiences[last + 1]
  } else {
    previous = events[pos < 0 ? events.length - 1 : pos - 1]
    next = events[pos + Number(!!selected)]
  }
  $('prev').disabled = !previous
  $('next').disabled = !next
  if (experienceMode) markRow($('experiences'), current?.index)
  else markRow(list, selected && pos)
  if (current !== activeExperience) {
    activeExperience = current
    updateSummary(current)
  }
  drawOverlay(frame, active)
}

function markRow(list, index) {
  const current = list.querySelector('[aria-current=true]')
  const target = list.children[index]
  if (current !== target) {
    current?.removeAttribute('aria-current')
    if (target) {
      target.setAttribute('aria-current', 'true')
      const top = target.offsetTop - list.offsetTop
      if (top < list.scrollTop || top + target.clientHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - list.clientHeight / 2
      }
    }
  }
}

function configure(value) {
  threshold = value
  const initial = analysis.config.threshold
  built = buildExperiences(analysis, threshold)
  events = built.events
  $('sensitivity').parentElement.hidden = threshold > 20
  $('manual').hidden = threshold <= 20
  $('sensitivity').value = -threshold
  $('sensitivity').setAttribute('aria-valuetext', 'しきい値 ' + threshold.toFixed(1))
  $('limit').value = threshold.toFixed(1)
  $('baseline').textContent = '初期 ' + initial.toFixed(1) + ' ・ ' + analysis.events.length + '件'
  $('rawCount').textContent = events.length
  for (const button of $('presets').children) button.setAttribute('aria-pressed', Number(button.textContent) === value)
  const rows = document.createDocumentFragment()
  if (!events.length) {
    const empty = document.createElement('p')
    empty.textContent = 'この感度での反応はありません'
    rows.append(empty)
  }
  for (const event of events) {
    const button = document.createElement('button')
    for (const text of [time(event.tick), label(event.cell), strength(event.score)]) {
      const span = document.createElement('span')
      span.textContent = text
      button.append(span)
    }
    button.lastChild.className = event.score > 0 ? 'up' : 'down'
    button.onclick = () => jump(event.tick, event)
    rows.append(button)
  }
  list.replaceChildren(rows)
  selected = undefined
  recalculate()
}

function recalculate() {
  const similarity = $('similarity').valueAsNumber
  const coefficient = $('coefficient').valueAsNumber
  result = applyHabituation(built, similarity, coefficient)
  $('formed').textContent = result.experiences.length
  $('remaining').textContent = result.experiences.filter(item => item.retained).length
  const rows = document.createDocumentFragment()
  for (const item of result.experiences) {
    const button = document.createElement('button')
    const values = [time(item.startTick), item.count, item.strength.toFixed(2) + ' → ' + adjusted(item.adjustedStrength, 2),
      item.retained ? '残る' : '見送り']
    for (const value of values) {
      const span = document.createElement('span')
      span.textContent = value
      button.append(span)
    }
    button.lastChild.className = item.retained ? 'kept' : 'skipped'
    button.onclick = () => jump(item.startTick)
    rows.append(button)
  }
  if (!result.experiences.length || result.pending) {
    const note = document.createElement('p')
    note.textContent = result.pending ? time(result.pending.startTick) + ' は末尾で未確定' : '確定した経験はありません'
    rows.append(note)
  }
  $('experiences').replaceChildren(rows)
  activeExperience = null
  drawChart()
  show(tick)
}

function updateSummary(item) {
  const summary = $('summary')
  $('compare').disabled = !item?.matches?.length
  if (!item || item === result.pending) {
    summary.textContent = item ? time(item.startTick) + ' の直感は録画終了までに2秒に届かず未確定です。'
      : result.experiences.length ? '一覧から経験を選ぶと、強度の変化と照合元を確認できます。' : 'この感度で確定した経験はありません。'
    return
  }
  const source = item.matchedIndex === null ? null : item.matches[0]
  const times = document.createElement('div')
  times.textContent = '直感 ' + time(item.startTick) + '　→　確定 ' + time(item.confirmedTick)
  const outcome = document.createElement('div')
  outcome.className = 'bar'
  const scores = document.createElement('strong')
  scores.textContent = item.count + '回目　' + item.strength.toFixed(3) + ' → ' + adjusted(item.adjustedStrength, 3)
  const verdict = document.createElement('b')
  verdict.textContent = item.retained ? '残る' : '見送り'
  verdict.className = item.retained ? 'kept' : 'skipped'
  outcome.append(scores, verdict)
  const match = document.createElement('div')
  match.textContent = source ? '照合元 ' + time(source.startTick) + ' ・ 類似度 ' + source.similarity.toFixed(6)
    : !item.comparable ? '照合不可 ・ 履歴不足または欠落' : !item.matches.length ? '一致する過去なし'
      : '照合元なし ・ 最高 ' + item.matches[0].similarity.toFixed(6) + ' はしきい値未満'
  summary.replaceChildren(times, outcome, match)
}

function changeView(mode) {
  experienceMode = mode
  $('experienceView').hidden = !mode
  $('eventView').hidden = mode
  $('experienceTab').setAttribute('aria-pressed', mode)
  $('eventTab').setAttribute('aria-pressed', !mode)
  for (const id of ['prev', 'next']) {
    const button = $(id)
    button.title = (id === 'prev' ? '前の' : '次の') + (mode ? '経験' : '反応')
    button.querySelector('span').textContent = button.title
  }
  show(tick)
}

function jump(index, event) {
  video.pause()
  selected = event
  // Update on seeked, when the newly decoded frame is available.
  video.currentTime = index * manifest.stepMs / 1000
}

function frameAt(seconds) {
  return Math.min(analysis.frames.length - 1, Math.floor(seconds * 1000 / manifest.stepMs + 1e-6))
}

function updatePlay() {
  $('play').setAttribute('aria-label', video.paused ? '再生' : '一時停止')
  $('playIcon').setAttribute('d', video.paused ? 'M6 3L21 12L6 21Z' : 'M6 4H9V20H6ZM15 4H18V20H15Z')
}

function togglePlay() {
  if (video.paused) video.play()
  else video.pause()
}

video.onpause = video.onplay = updatePlay
video.onseeked = () => {
  if (!main.hidden) show(frameAt(video.currentTime))
}
function render(_, { mediaTime }) {
  // Chrome may present the first replay frame before dispatching seeked.
  if (!main.hidden && !video.paused) show(frameAt(mediaTime))
  video.requestVideoFrameCallback(render)
}
video.requestVideoFrameCallback(render)

$('play').onclick = document.querySelector('.screen').onclick = togglePlay
$('prev').onclick = () => experienceMode ? jump(previous.startTick) : jump(previous.tick, previous)
$('next').onclick = () => experienceMode ? jump(next.startTick) : jump(next.tick, next)
$('experienceTab').onclick = () => changeView(true)
$('eventTab').onclick = () => changeView(false)
$('compare').onclick = () => {
  video.pause()
  compare(video.currentSrc, result, activeExperience, time, adjusted)
}
for (const button of $('presets').children) button.onclick = () => configure(Number(button.textContent))
for (const [id, key] of [['similarity', 'similarityThreshold'], ['coefficient', 'coefficient']]) {
  const input = $(id)
  input.onchange = () => {
    if (!input.value || !input.validity.valid) input.value = result[key]
    recalculate()
  }
}
$('replay').onclick = () => {
  jump(Math.max(0, tick - 2000 / manifest.stepMs))
  video.play()
}
$('seek').oninput = e => jump(Number(e.target.value))
for (const input of document.querySelectorAll('.layers input')) input.onchange = () => show(tick)
// Preview the value during a drag, rebuild the potentially long list once at release.
$('sensitivity').oninput = e => {
  const value = (-Number(e.target.value)).toFixed(1)
  $('limit').value = value
  e.target.setAttribute('aria-valuetext', 'しきい値 ' + value)
}
$('sensitivity').onchange = e => configure(-Number(e.target.value))
$('toRange').onclick = () => configure(20)
$('limit').onchange = e => configure(e.target.value && e.target.validity.valid ? Number(e.target.value) : threshold)
$('reset').onclick = () => {
  for (const input of document.querySelectorAll('.layers input')) input.checked = true
  for (const id of ['similarity', 'coefficient']) $(id).value = $(id).defaultValue
  configure(analysis.config.threshold)
}
document.onkeydown = e => {
  if (e.code === 'Space' && !main.hidden && !$('comparison').open && !e.target.matches('button, input')) {
    e.preventDefault()
    if (!e.repeat) togglePlay()
  }
}
new ResizeObserver(drawChart).observe($('chart'))

async function read(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(url)
  return response.json()
}

async function load(tab) {
  video.pause()
  // Replacing src can discard the pending pause event.
  updatePlay()
  main.hidden = true
  $('message').hidden = false
  $('message').textContent = '録画を読み込み中…'
  for (const button of tabs) {
    button.disabled = true
    button.setAttribute('aria-pressed', button === tab)
  }
  try {
    const base = './tmp/' + tab.dataset.source + '/'
    const ready = new Promise((resolve, reject) => {
      video.onloadeddata = resolve
      video.onerror = reject
      video.src = base + 'replay.mp4'
    })
    ;[manifest, analysis] = await Promise.all([read(base + 'manifest.json'), read(base + 'analysis.json'), ready])
    const count = analysis.frames.length
    if (!count || count !== manifest.ptsUs.length || Math.round(video.duration * 1000) !== manifest.durationMs ||
      count * manifest.stepMs !== manifest.durationMs || manifest.name !== tab.dataset.source) throw new Error('Timeline mismatch')
    tick = 0
    $('seek').max = count - 1
    $('times').replaceChildren()
    for (let i = 0; i <= 4; i++) {
      const mark = document.createElement('span')
      mark.textContent = time(Math.round(i * (count - 1) / 4))
      $('times').append(mark)
    }
    $('message').hidden = true
    main.hidden = false
    configure(threshold ?? analysis.config.threshold)
    list.scrollTop = 0
    $('experiences').scrollTop = 0
  } catch (error) {
    console.error(error)
    main.hidden = true
    $('message').hidden = false
    $('message').textContent = '録画または解析結果を読み込めません。入力と解析の手順を確認してください。'
  } finally {
    for (const button of tabs) button.disabled = false
  }
}

for (const tab of tabs) tab.onclick = () => load(tab)
load(tabs[0])
