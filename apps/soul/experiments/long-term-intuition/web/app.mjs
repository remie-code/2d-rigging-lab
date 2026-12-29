import { comparePair } from '/engine/replay.mjs'

const $ = selector => document.querySelector(selector)
const video = $('video')
const sides = ['earlier', 'recent']
const labels = { earlier: '1か月前', recent: '前日' }
const outcomes = { both: '両方で反応', earlierOnly: '1か月前だけ', recentOnly: '前日だけ', neither: '両方見送り' }
const reasons = {
  accepted: '反応', interval: '間隔不足', habituation: '慣れ', 'below-threshold': '閾値未満',
  'zero-variance': '基準の分散ゼロ', 'no-candidates': '候補なし',
}
const excluded = { zero: '得点ゼロ', duplicate: '同じ経験', limit: '件数上限', strongest: '最強1件のみ', saturated: '得点の上限' }
const kinds = { event: '出来事', retelling: '再話', imagined: '想像・構想', unknown: '文章の近さから推定' }
const figure = value => value.toFixed(3)
const pad = value => String(value).padStart(2, '0')
function clock(ms, precise = true) {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  const whole = (minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : minutes) + ':' + pad(seconds % 60)
  return precise ? whole + '.' + String(ms % 1000).padStart(3, '0') : whole
}
function node(tag, text) {
  const element = document.createElement(tag)
  element.textContent = text
  return element
}
async function json(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Unable to load recording data')
  return response.json()
}
const sources = new Map()
function loadSource(view, candidate) {
  const { clipId, snapshot, commit } = view
  const key = '/api/source/' + [clipId, snapshot, candidate.id].join('/')
  if (!sources.has(key)) {
    const request = json(key).then(data => {
      if (data.id !== candidate.id || data.experienceId !== candidate.experienceId || data.clipId !== clipId ||
          data.snapshot !== snapshot || data.commit !== commit) throw new Error('Mismatched source')
      return data
    }).catch(error => { sources.delete(key); throw error })
    sources.set(key, request)
  }
  return sources.get(key)
}

let clip, pair, run, generation = 0, selected = -1
let atObservation = false
const position = () => Math.floor(video.currentTime * 1000 + 1e-6)
const seek = ms => {
  video.pause()
  video.currentTime = ms / 1000
  update()
}
function status(message, error = false) {
  $('#status').textContent = message
  $('#status').classList.toggle('error', error)
  $('#status').hidden = !message
}

async function load() {
  const request = ++generation
  const clipId = $('#clip').value
  const changed = clip?.clipId !== clipId
  video.pause()
  $('main').inert = true
  status('照合結果を読み込み中…')
  try {
    const [data, matches] = await Promise.all([
      changed ? json('/api/clip/' + clipId) : clip,
      json('/api/pair/' + [clipId, $('#method').value, $('#grain').value, $('#basis').value].join('/')),
    ])
    if (request !== generation) return
    clip = data
    pair = matches
    if (changed) {
      sources.clear()
      video.src = '/video/' + clipId
      video.defaultPlaybackRate = video.playbackRate = parseFloat($('#speed').value)
      $('#recording').textContent = clip.broadcastDate.replaceAll('-', '.') + '　無音'
      // Open on a paired observation. Other controls never move the recording.
      video.currentTime = (clipId === 'arknights' ? 66304 : clip.speech[0].availableMs) / 1000
    }
    calculate()
    status('')
    $('main').inert = false
  } catch {
    if (request === generation) status('資料を読み込めません。録画と照合結果を確認して再読み込みしてください。', true)
  }
}

function calculate() {
  for (const slider of document.querySelectorAll('.adjustments input')) {
    const seconds = slider.max !== '1'
    slider.previousElementSibling.value = seconds ? slider.value + '秒' : (+slider.value).toFixed(2)
  }
  if (!pair) return
  run = comparePair(pair, {
    mode: $('#mode').value, sensitivity: +$('#sensitivity').value, minIntervalMs: $('#interval').value * 1000,
    habituation: +$('#habituation').value, halfLifeMs: $('#halfLife').value * 1000,
  })
  for (const side of sides) {
    const { events, summary, cutoffExclusive } = run[side]
    const cutoff = new Date(Date.parse(cutoffExclusive) - 1).toISOString().slice(0, 10)
    $('#' + side + ' small').textContent = cutoff.slice(5).replace('-', '/') + ' まで'
    const key = side === 'earlier' ? '#old-' : '#new-'
    $(key + 'count').textContent = summary.accepted + '件'
    $(key + 'stats').replaceChildren(
      node('span', summary.minGapMs === null ? '—' : figure(summary.minGapMs / 1000) + '秒'),
      node('span', summary.gapsUnder10s + '回'), node('span', summary.peak30s + '件'))
    $(key + 'track').replaceChildren(...events.map(event => {
      const tick = document.createElement('i')
      tick.style.left = percent(event.timeMs)
      if (event.accepted) tick.className = 'accepted'
      return tick
    }))
  }
  const t = run.totals
  $('#totals').textContent = '共通 ' + t.both + '　1か月前だけ ' + t.earlierOnly + '　前日だけ ' + t.recentOnly + '　両見送り ' + t.neither
  update(true)
}

const percent = ms => 100 * ms / clip.durationMs + '%'
function update(force = false) {
  if (!run) return
  const ms = position()
  $('#clock').textContent = clock(ms)
  $('#absolute').textContent = '配信 ' + clock(clip.startMs + ms, false)
  $('#seek').value = ms
  $('#seek').setAttribute('aria-valuetext', clock(ms))
  $('#cursor').style.left = percent(ms)
  const index = run.comparison.findLastIndex(event => event.timeMs <= ms)
  // Previous excludes the current observation exactly at its timestamp.
  const exact = run.comparison[index]?.timeMs === ms
  if (force || selected !== index || exact !== atObservation) navigation()
  atObservation = exact
  if (!force && selected === index) return
  selected = index
  const point = run.comparison[selected]
  $('#event-time').textContent = point ? '直近の判定　' + clock(point.timeMs) : '最初の判定の前'
  $('#outcome').textContent = point ? outcomes[point.outcome] +
    (point.sameExperience === null ? '' : point.sameExperience ? '・同じ経験が首位' : '・異なる経験が首位') : ''
  const event = run.earlier.events[index]
  const speech = clip.speech[event?.speechIndex] ??
    (event && clip.speech.findLast(s => s.availableMs <= event.timeMs && event.timeMs - s.availableMs < 4000))
  $('#speech').textContent = speech ? speech.text : 'この位置の転写はありません'
  $('#speech-time').textContent = speech ? '部分転写 ' + clock(speech.startMs, false) : '一部のみ転写'
  for (const side of sides) showCard(side, run[side].events[selected])
}

function navigation() {
  for (const dir of [-1, 1]) $(dir === -1 ? '#prev' : '#next').disabled = !target(dir)
}
function target(dir) {
  const filter = $('#filter').value
  const match = point => filter === 'all' || point.outcome === filter || (filter === 'either' && point.outcome !== 'neither')
  const ms = position()
  return dir < 0 ? run.comparison.findLast(p => p.timeMs < ms && match(p))
    : run.comparison.find(p => p.timeMs > ms && match(p))
}
function move(dir) {
  const point = target(dir)
  if (point) seek(point.timeMs)
}

function showCard(side, event) {
  const card = $('#' + side)
  const excerpt = card.querySelector('.excerpt')
  const source = card.querySelector('.source span')
  const top = event?.contributors[0]
  card.classList.toggle('active', !!event?.accepted)
  card.querySelector('.verdict').textContent = event ? (event.accepted ? '反応' : '見送り · ' + reasons[event.reason]) : '未判定'
  const gap = event?.sinceAcceptedMs
  const score = card.querySelector('.score')
  const { threshold } = run[side].settings
  score.textContent = event
    ? '合計 ' + figure(event.score) + '　閾値 ' + figure(threshold) +
      (gap == null ? '　前回の反応なし' : '　前回から ' + figure(gap / 1000) + '秒') : ''
  if (event) {
    const meter = node('div', '')
    meter.className = 'meter'
    meter.style.setProperty('--threshold', threshold * 100 + '%')
    event.contributors.forEach((candidate, i) => {
      const segment = node('span', '')
      segment.style.width = candidate.contribution * 100 + '%'
      segment.title = (i + 1) + '位の寄与 +' + figure(candidate.contribution)
      meter.append(segment)
    })
    score.append(meter)
  }
  card.querySelector('button').disabled = !event || !(top || event.skipped.length)
  source.textContent = ''
  excerpt.textContent = !event ? 'タイムラインの印を選んでください。' : top ? '一節を読み込み中…' : '寄与した経験はありません。'
  if (!top) return
  const view = run[side]
  const stillSelected = () => run[side].events[selected] === event
  loadSource(view, top).then(data => {
    if (!stillSelected()) return
    excerpt.textContent = data.excerpt
    source.textContent = '首位 +' + figure(top.contribution) + '　' + data.date + ' · ' + data.path.split('/')[0]
  }).catch(() => {
    if (stillSelected()) excerpt.textContent = 'この版の一節を読み込めませんでした。'
  })
}

function details(side) {
  video.pause()
  const view = run[side]
  const event = view.events[selected]
  const { reason, frameMs, speechIndex, contributors, skipped } = event
  $('#detail-title').textContent = labels[side] + '　' + clock(event.timeMs) + '　' +
    (event.accepted ? '反応' : '見送り · ' + reasons[reason])
  const speech = clip.speech[speechIndex]
  $('#explanation').textContent = [
    speech && '発声 ' + clock(speech.startMs) + '〜' + clock(speech.endMs),
    frameMs !== null && '参照画面 ' + clock(frameMs),
    '慣れの前 ' + figure(event.unadjustedScore) + ' → 合計 ' + figure(event.score),
    '閾値 ' + figure(view.settings.threshold), '最小間隔 ' + view.settings.minIntervalMs / 1000 + '秒',
  ].filter(Boolean).join('　')
  const all = [...contributors, ...skipped]
  const buttons = all.map((candidate, i) => {
    const label = candidate.reason ? excluded[candidate.reason] : '寄与 +' + figure(candidate.contribution)
    const button = node('button', (i + 1) + '　' + label)
    const twin = candidate.duplicateOf && all.findIndex(c => c.id === candidate.duplicateOf) + 1
    button.append(node('small', '得点 ' + figure(candidate.score) + (twin ? '　代表は ' + twin + ' 番' : '')))
    if (candidate.experienceId.startsWith('annotated-')) button.append(node('small', '人手で対応を確認'))
    button.onclick = () => {
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === button))
      showRecord(view, candidate, button)
    }
    return button
  })
  $('#candidates').replaceChildren(...buttons)
  $('#details').showModal()
  $('#candidates').scrollTop = 0
  buttons[0].click()
}

async function showRecord(view, candidate, button) {
  const record = $('#record')
  const active = () => button.isConnected && button.getAttribute('aria-pressed') === 'true'
  record.textContent = '読み込み中…'
  record.scrollTop = 0
  try {
    const data = await loadSource(view, candidate)
    if (!active()) return
    const original = node('p', data.before)
    original.append(node('mark', data.text), data.after)
    const raw = typeof candidate.raw === 'number' ? figure(candidate.raw)
      : '意味 ' + figure(candidate.raw.semantic) + '・画面 ' + figure(candidate.raw.visual)
    const prior = candidate.lastExposureMs === null ? '初回' : '前回の寄与 ' + clock(candidate.lastExposureMs)
    record.replaceChildren(
      node('h3', '本人向けの一節'), node('p', data.excerpt),
      node('small', data.path + '　' + data.startLine + '〜' + data.endLine + ' 行　' + kinds[data.kind]),
      node('small', '類似度 ' + raw + '　標準得点 ' + figure(candidate.standardScore) +
        '　強さ ' + figure(candidate.normalized) + ' → ' + figure(candidate.score) +
        '（慣れ ' + figure(candidate.penalty * 100) + '% ・' + prior + '）'),
      node('h3', '原文の前後 · 色のついた部分が照合範囲'), original,
      node('small', '経験 ' + data.experienceId + '　候補 ' + data.id),
      node('small', '日記の版 ' + data.commit + '　保存 ' + view.committedAt))
  } catch {
    if (active()) record.textContent = 'この版の原文を読み込めませんでした。'
  }
}

const tracks = $('.tracks')
function nearest(event) {
  const { left, width } = tracks.getBoundingClientRect()
  const ms = (event.clientX - left) / width * clip.durationMs
  return run.comparison.reduce((near, p) => Math.abs(p.timeMs - ms) < Math.abs(near.timeMs - ms) ? p : near)
}
tracks.onclick = event => seek(nearest(event).timeMs)
tracks.onpointermove = event => {
  const point = nearest(event)
  const preview = $('#preview')
  preview.textContent = clock(point.timeMs) + '　' + outcomes[point.outcome]
  preview.style.left = percent(point.timeMs)
  preview.hidden = false
}
tracks.onpointerleave = () => { $('#preview').hidden = true }

function toggle() {
  if (video.paused) video.play().catch(error => {
    if (error.name !== 'AbortError') status('動画を再生できません。', true)
  })
  else video.pause()
}
let raf
function animate() {
  update()
  if (!video.paused) raf = requestAnimationFrame(animate)
}
function transport() {
  $('#play').setAttribute('aria-label', video.paused ? '再生' : '一時停止')
  $('#play-icon').setAttribute('d', video.paused ? 'M5 3L17 10 5 17Z' : 'M4 3H8V17H4Z M12 3H16V17H12Z')
  cancelAnimationFrame(raf)
  animate()
}
video.onplay = video.onpause = transport
video.ontimeupdate = video.onseeked = () => update()
video.onerror = () => status('動画の読み込みに失敗しました。', true)
video.onclick = $('#play').onclick = toggle
$('#seek').oninput = event => seek(+event.target.value)
$('#speed').onchange = event => { video.playbackRate = parseFloat(event.target.value) }
$('#prev').onclick = () => move(-1)
$('#next').onclick = () => move(1)
$('#filter').onchange = navigation
document.onkeydown = event => {
  if ($('dialog[open]') || $('main').inert || event.target.matches('input,select,button') ||
      event.ctrlKey || event.altKey || event.metaKey) return
  if (event.code === 'Space') toggle()
  else if (event.code === 'ArrowLeft') move(-1)
  else if (event.code === 'ArrowRight') move(1)
  else return
  event.preventDefault()
}
for (const side of sides) $('#' + side + ' button').onclick = () => details(side)
for (const button of document.querySelectorAll('.close')) button.onclick = () => button.closest('dialog').close()
$('#help').onclick = () => { video.pause(); $('#guide').showModal() }
for (const select of document.querySelectorAll('header select')) select.onchange = select.id === 'mode' ? calculate : load
const adjustments = document.querySelectorAll('.adjustments input')
for (const slider of adjustments) slider.oninput = calculate
$('#reset').onclick = () => {
  for (const slider of adjustments) slider.value = slider.defaultValue
  calculate()
}
load()
