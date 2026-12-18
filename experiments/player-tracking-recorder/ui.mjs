import { at, replay } from './replay.mjs'
const el = id => document.getElementById(id)
let previous, take, cancel, busy = false, closed = false
async function api(path) {
  const res = await fetch('/' + path, { method: 'POST', headers: { 'X-Recorder': '1' } })
  if (!res.ok) throw Error(await res.text())
  return res.json()
}

function show(frame) {
  el('raw').textContent = frame ?
    frame.ms.toFixed(3) + ' ms\n' + new TextDecoder().decode(Uint8Array.from(atob(frame.raw), c => c.charCodeAt(0))) :
    'この時刻までのデータがありません'
}
el('ms').oninput = () => { cancel?.(); show(at(take.frames, el('ms').valueAsNumber)) }
el('pause').onclick = () => cancel?.()
el('play').onclick = () => {
  cancel?.()
  cancel = replay(take, frame => {
    el('ms').value = frame.ms
    show(frame)
  }, () => el('loop').checked, () => {})
}

function render({ steps, results, signal, active, status, error, ips, listening }) {
  el('status').textContent = status
  el('ips').textContent = 'PC の送信先候補 ' + ips.join(' / ') + '　UDP 49983'
  el('signal').textContent = signal.label + ' · ' + signal.hz + ' Hz'
  el('signal').className = signal.ready ? '' : 'bad'
  if (error) el('error').textContent = error
  const pending = results.filter(r => !r?.ok).length
  el('connect').disabled = !!active || !listening
  el('start').disabled = !!active || !signal.ready || !pending || !listening
  el('start').textContent = results.some(Boolean) ? '残りの区間を収録' : '収録を開始'
  el('stop').disabled = !active
  el('exit').disabled = !!active
  el('cue').className = active && !active.preparing ? 'live' : ''
  el('phase').textContent = active ? (active.index + 1) + ' / 7　' + (active.preparing ? '準備' : '収録中') :
    '完了 ' + (7 - pending) + ' / 7'
  el('action').textContent = active ? steps[active.index][0] :
    !pending ? '全区間を保存・読み戻しました' : !signal.ready ? '受信を確認してください' : '準備ができたら開始してください'
  el('seconds').textContent = active ? Math.ceil(active.remaining / 1000) + ' 秒' : ''
  if (active) { el('setup').open = false; el('review').hidden = true; cancel?.() }
  const key = JSON.stringify([results, !!active, signal.ready, listening])
  if (key === previous) return
  previous = key
  el('list').replaceChildren()
  steps.forEach(([name, sec], i) => {
    const row = document.createElement('article')
    const desc = document.createElement('div')
    const info = document.createElement('small')
    const r = results[i]
    desc.textContent = (i + 1) + '. ' + name + '　' + sec + ' 秒'
    info.textContent = !r ? '未収録' : !r.count ? '空の区間' :
      (r.ok ? '完了' : '要確認') + ' · ' + r.count + ' 件 · 最大 ' + r.maxMs.toFixed(1) +
      ' ms · 100 ms 超 ' + r.gaps + ' 回 · 不正 ' + r.invalid + ' 件'
    if (r && !r.ok) info.className = 'bad'
    desc.append(info)
    row.append(desc)
    function button(text, path, disabled) {
      const b = document.createElement('button')
      b.textContent = text
      b.disabled = !!active || disabled
      b.onclick = () => command(path + '?' + i)
      row.append(b)
    }
    if (r?.count) button('確認・再生', 'read', false)
    if (r && !r.ok) button('再収録', 'start', !signal.ready || !listening)
    el('list').append(row)
  })
}

async function command(path) {
  if (busy) return
  busy = true
  el('error').textContent = ''
  try {
    const response = await api(path)
    if (response.closed) {
      closed = true
      cancel?.()
      document.body.textContent = '収録ツールを終了しました。このタブを閉じてください。'
    } else if (path.startsWith('read')) {
      cancel?.()
      take = response
      el('review').hidden = false
      el('title').textContent = '区間 ' + (take.index + 1) + ' の受信データ'
      el('ms').max = take.durationMs
      el('ms').value = take.frames[0].ms
      show(take.frames[0])
      el('review').scrollIntoView({ block: 'nearest' })
    } else {
      render(response)
      if (path === 'start' || path.startsWith('start?')) window.scrollTo(0, 0)
    }
  } catch (e) { el('error').textContent = e.message }
  finally { busy = false }
}
el('start').onclick = () => command('start')
el('stop').onclick = () => command('stop')
el('exit').onclick = () => command('exit')
el('connect').onclick = () => command('connect?' + encodeURIComponent(el('ip').value.trim()))
async function poll() {
  try {
    const state = await api('state')
    if (!busy && !closed) render(state)
  } catch { if (!closed) el('error').textContent = '収録ツールと通信できません。起動状態を確認してください。' }
  if (!closed) setTimeout(poll, 120)
}
poll()
