import { past, now, reasons, time, pointAt, calculate, evidence } from './model.mjs'

const $ = (sel, root = document) => root.querySelector(sel)
const video = $('video'), clip = $('#clip'), dialog = $('dialog'), main = $('main')
const number = n => n.toFixed(3)
const node = (tag, text, cls = '') => {
  const el = document.createElement(tag)
  el.textContent = text
  el.className = cls
  return el
}
async function json(path) {
  const response = await fetch(path)
  if (!response.ok) throw Error('資料を開けませんでした（' + response.status + '）')
  return response.json()
}
let data, index = -1, loading = 0, viewId = 0
const cache = new Map()
const sides = ['#left', '#right'].map((id, i) => {
  const root = $(id)
  root.append($('#condition').content.cloneNode(true))
  const side = {root, past:$('.past', root), now:$('.now', root), candidate:$('.candidate', root)}
  for (const [selector, labels] of [[side.past, past], [side.now, now]]) {
    for (const [key, title] of Object.entries(labels)) selector.add(new Option(key + '　' + title, key))
    selector.onchange = () => refresh(false, side)
  }
  side.past.value = i ? 'C' : 'B'
  side.now.value = 'III'
  side.candidate.onchange = () => detail(side)
  return side
})
function preset(left, right, a, b) {
  sides[0].past.value = left
  sides[1].past.value = right
  sides[0].now.value = a
  sides[1].now.value = b
  refresh()
}
$('#bc').onclick = () => preset('B','C', sides[0].now.value, sides[0].now.value)
$('#soul').onclick = () => preset(sides[0].past.value, sides[0].past.value, 'II','III')
$('#screen').onclick = () => preset(sides[0].past.value, sides[0].past.value, 'III','IV')

function settings() {
  for (const el of document.querySelectorAll('input')) {
    const unit = ['interval', 'half'].includes(el.id) ? ' 秒' : ''
    $('output', el.parentElement).value = unit ? el.value + unit : (+el.value).toFixed(2)
  }
  return {sensitivity:1 - $('#threshold').value, minIntervalMs:$('#interval').value * 1000,
    habituation:+$('#habit').value, halfLifeMs:$('#half').value * 1000}
}
function refresh(controlsOnly = false, changed = null) {
  if (!data) return
  const options = settings()
  for (const s of sides) {
    if (changed && s !== changed) continue
    s.key = s.past.value + '-' + s.now.value
    s.run = calculate(data.result.points, s.key, options)
    if (controlsOnly) verdict(s)
    else render(s)
  }
  for (const [i, button] of [...$('#points').children].entries()) {
    const states = sides.map(s => s.run[i].accepted)
    button.lastChild.textContent = states.map(x => x ? '●' : '○').join(' ')
    button.lastChild.title = ['左', '右'].map((name, j) => name + (states[j] ? ' 採用' : ' 見送り')).join(' ／ ')
  }
}
$('#settings').oninput = () => refresh(true)
$('#reset').onclick = () => { HTMLFormElement.prototype.reset.call($('#settings')); refresh(true) }
window.addEventListener('resize', () => {
  for (const box of document.querySelectorAll('.events')) box.scrollTop = box.scrollHeight
})

function render(s) {
  const events = $('.events', s.root)
  const p = data.inputs.points[index]
  events.replaceChildren()
  $('.stamp', s.root).textContent = p ? time(p.availableMs) + '　部分転写' : ''
  if (!p) events.textContent = '最初の発言を待っています'
  else for (const e of p.inputs[s.now.value].events) {
    const speaker = {you:'配信者', soul:'チャッピー', screen:'画面'}[e.speaker]
    const row = node('div', '', e.speaker)
    const stamp = e.speaker === 'screen' && !e.missing ? time(e.fromMs) + ' → ' + time(e.endMs) : time(e.availableMs)
    row.append(node('small', speaker + (e.partial ? '（部分）' : '') + '　' + stamp +
      (e.missingFrames ? '　欠測 ' + e.missingFrames + ' 枚' : '')), node('div', e.text))
    events.append(row)
  }
  $('.events', s.root).setAttribute('aria-label', '現在の入力 ' + events.children.length + '件')
  events.scrollTop = events.scrollHeight
  s.candidate.replaceChildren()
  s.candidate.disabled = !p
  if (p) for (const c of data.result.points[index].conditions[s.key].candidates)
    s.candidate.add(new Option(c.rank + ' 位　得点 ' + number(c.score), c.rank))
  detail(s)
  verdict(s)
}

function verdict(s) {
  const box = $('.decision', s.root), e = s.run[index]
  const total = s.run.filter(x => x.accepted).length
  box.replaceChildren(node('small', '制御後　録画全体で ' + total + ' / ' + s.run.length + ' 件採用'))
  if (!e) return
  const row = node('div', '', 'bar')
  const why = node('button','寄与の内訳')
  why.onclick = () => {
    const body = openDialog(s.key + '　発生の判定')
    body.append(node('p', '慣れを適用する前 ' + number(e.unadjustedScore) + ' → 適用後 ' + number(e.score) +
      '　しきい値 ' + $('#threshold').value), node('p', '直近の採用から ' +
      (e.sinceAcceptedMs === null ? '初回' : time(e.sinceAcceptedMs)) + '　' + reasons[e.reason]))
    for (const c of e.contributors) {
      const button = node('button', c.rank + ' 位の候補を見る')
      button.onclick = () => { dialog.close(); s.candidate.value = c.rank; detail(s) }
      body.append(button, node('p', c.experienceId + '　正規化 ' + number(c.normalized) + '　慣れによる減衰率 ' +
        number(c.penalty) + '　寄与 ' + number(c.contribution)))
    }
  }
  row.append(node('strong', (e.accepted ? '採用' : '見送り · ' + reasons[e.reason]) + '　' + number(e.score),
    e.accepted ? 'accepted' : ''), why)
  box.append(row)
}

async function detail(s) {
  const box = $('.detail', s.root)
  const id = s.request = Symbol()
  box.scrollTop = 0
  if (index < 0) { box.textContent = '判定前'; return }
  const point = data.result.points[index], c = point.conditions[s.key].candidates[s.candidate.value - 1]
  const url = '/api/cue/' + clip.value + '/' + encodeURIComponent(c.experienceId)
  box.textContent = '読み込み中…'
  try {
    if (!cache.has(url)) cache.set(url, json(url))
    const cue = await cache.get(url)
    if (s.request !== id) return
    box.replaceChildren(node('small', c.experienceId + '　会話の標準得点 ' + number(c.conversationZ)))
    const ranks = point.bce[s.now.value].find(r => r.experienceId === c.experienceId)
    if (ranks) box.append(node('div', ['B','C','E'].map(k => k + ' ' + ranks[k].rank + '位').join('　'), 'ranks'))
    if (c.visual) {
      const v = c.visual
      box.append(node('small', '画像との類似度 ' + number(v.before) + ' → ' + number(v.after) +
        '　加算 ' + number(v.contribution)))
    }
    for (const item of evidence(cue, c)) {
      const title = node('div', '', 'bar')
      const read = node('button','原文と前後 ↗')
      read.onclick = () => openSource(c.experienceId, item.sourceIndex)
      title.append(node('strong', item.method + '　' + item.description), read)
      box.append(title, node('small', (item.raw == null ? '' : '類似度 ' + number(item.raw) + '　標準得点 ' +
        number(item.z) + '　') + item.source.path.split('/').at(-1) + '　' + item.source.startLine + '–' +
        item.source.endLine + ' 行'), node('p', item.text))
    }
  } catch (err) {
    cache.delete(url)
    if (s.request === id) box.textContent = err.message
  }
}
function openDialog(title) {
  video.pause()
  viewId++
  $('#title').textContent = title
  const body = $('.content')
  body.replaceChildren()
  dialog.showModal()
  body.scrollTop = 0
  return body
}
async function openSource(experience, source) {
  const body = openDialog('日記原文')
  const id = viewId
  body.textContent = '読み込み中…'
  try {
    const doc = await json('/api/source/' + clip.value + '/' + encodeURIComponent(experience) + '/' + source)
    if (viewId !== id) return
    $('#title').textContent = doc.path + '　' + doc.startLine + '–' + doc.endLine + ' 行'
    body.replaceChildren(...doc.lines.map((line,i) => {
      const row = node('div', '', 'line')
      row.append(node('small', i + 1), node(i + 1 >= doc.startLine && i + 1 <= doc.endLine ? 'mark' : 'span', line))
      return row
    }))
    body.scrollTop = $('mark',body).parentElement.offsetTop - body.clientHeight * .2
  } catch (err) { if (viewId === id) body.textContent = err.message }
}
$('#close').onclick = () => dialog.close()
$('#help').onclick = () => {
  const body = openDialog('比較の見方')
  for (const text of [
    '録画は両側で共通です。配信者の発言を選ぶと、その言葉が使える時点に止まります。発言欄の左と右の ● は採用、○ は見送りです。転写の空白が無音とは限りません。',
    '左右で過去と現在を選びます。Ⅰは最新の発言、Ⅱ〜Ⅳは直近30秒。Ⅳは変化の大きい前後の映像と日記原文の類似度差を使います。',
    'Aは日記本文、Bは経験から読み取った流れ、CとDは仮説です。EはB・Cの標準得点を平均して再標準化します。B・C・Eいずれかの上位5件に入る経験には3方式の順位を表示します。',
    '制御前の得点は相対的な強さで、確率ではありません。発生の判定は上位30経験から最大3件の寄与を集めます。下の設定を変えると、録画の先頭から両条件の履歴を計算し直します。'
  ]) body.append(node('p', text))
}
function sync() {
  if (!data) return
  const ms = Math.floor(video.currentTime * 1000 + 1e-6)
  $('#clock').textContent = time(ms)
  const next = pointAt(data.result.points, ms)
  if (next === index) return
  index = next
  for (const [i, b] of [...$('#points').children].entries()) b.setAttribute('aria-current', i === index)
  const selected = $('#points').children[index]
  if (selected) $('#points').scrollTop = selected.offsetTop - $('#points').clientHeight / 2
  $('#prev').disabled = index < 0
  $('#next').disabled = index === data.result.points.length - 1
  sides.forEach(render)
}
function jump(i) {
  video.pause()
  video.currentTime = (data.result.points[i]?.availableMs ?? 0) / 1000
  sync()
}
$('#prev').onclick = () => jump(index - 1)
$('#next').onclick = () => jump(index + 1)
$('#rate').onchange = () => { video.playbackRate = parseFloat($('#rate').value) }
for (const event of ['timeupdate','seeked','seeking','pause','ended']) video.addEventListener(event, sync)
video.onplay = () => {
  function frame() {
    if (video.paused) return
    sync()
    requestAnimationFrame(frame)
  }
  frame()
}
async function load(id, at = 0) {
  const revision = ++loading
  video.pause()
  data = null
  cache.clear()
  main.inert = true
  $('#status').hidden = false
  $('#status').textContent = '録画を読み込んでいます…'
  clip.value = id
  try {
    const meta = new Promise((resolve,reject) => {
      video.onloadedmetadata = resolve
      video.onerror = () => reject(Error('映像を再生できません'))
    })
    video.src = '/video/' + id
    const [bundle] = await Promise.all([json('/api/clip/' + id), meta])
    if (revision !== loading) return
    data = bundle
    video.playbackRate = parseFloat($('#rate').value)
    $('#points').replaceChildren(...data.inputs.points.map((point,i) => {
      const button = node('button','')
      button.append(node('time', time(point.availableMs)), node('span',point.inputs.I.events[0].text),node('small',''))
      button.onclick = () => jump(i)
      return button
    }))
    $('#count').textContent = data.inputs.points.length + ' 件　左 / 右'
    main.hidden = false
    main.inert = false
    $('#status').hidden = true
    index = -1
    refresh()
    jump(data.result.points[at] ? at : 0)
  } catch (err) {
    if (revision === loading) {
      $('#status').textContent = err.message + '。再読み込みしてください。'
      main.hidden = true
    }
  }
}
clip.onchange = () => load(clip.value)
$('#jump').onclick = () => clip.value === 'elden' ? jump(2) : load('elden', 2)
function openExample() {
  if (dialog.open) dialog.close()
  const params = new URLSearchParams(location.hash.slice(1))
  const selected = [...clip.options].find(o => o.value === params.get('clip'))?.value ?? 'elden'
  for (const [i, name] of ['left','right'].entries()) {
    const [a,b] = (params.get(name) ?? '').split('-')
    if (Object.hasOwn(past,a) && Object.hasOwn(now,b)) {
      sides[i].past.value = a
      sides[i].now.value = b
    }
  }
  const initial = params.has('point') ? Number(params.get('point')) : selected === 'elden' ? 2 : 0
  load(selected, initial)
}
window.addEventListener('hashchange', openExample)
openExample()
