import { experienceConfig } from './experience.mjs'

const $ = id => document.getElementById(id)
const { beforeTicks, windowTicks, stepMs } = experienceConfig

// Decode the same relative tick on both sides, then paint the two frames together.
// The main player is untouched. Repeated seeks are local to these two decoders.
export function compare(src, result, item, time, adjusted) {
  const dialog = $('comparison')
  const current = document.createElement('video')
  const past = document.createElement('video')
  const targets = [$('currentFrame'), $('pastFrame')]
  const slider = $('moment')
  const used = result.experiences[item.matchedIndex]
  const origin = result.experiences[item.groupIndex]
  let match, timer, generation = 0, playing = true
  $('pairError').hidden = true
  $('currentStart').textContent = '直感 ' + time(item.startTick)
  $('comparisonSummary').textContent = '確定 ' + time(item.confirmedTick) + '　・　' + item.count + '回目　'
    + item.strength.toFixed(3) + ' → ' + adjusted(item.adjustedStrength, 3) + (item.retained ? '　残る' : '　見送り')
    + (used ? '　｜　照合元 ' + time(used.startTick) + '　・　初回 ' + time(origin.startTick) : '　｜　照合元なし')
  for (const video of [current, past]) {
    video.muted = true
    video.preload = 'auto'
    video.src = src
  }

  function seek(video, tick) {
    return new Promise((resolve, reject) => {
      video.onseeked = resolve
      video.onerror = reject
      video.currentTime = tick * stepMs / 1000
    })
  }

  async function paint(offset) {
    clearTimeout(timer)
    const id = ++generation
    const started = performance.now()
    try {
      await Promise.all([seek(current, item.startTick + offset), seek(past, match.startTick + offset)])
      if (id !== generation) return
      for (const [i, video] of [current, past].entries()) {
        const frame = targets[i]
        frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height)
      }
      $('currentTime').textContent = time(item.startTick + offset)
      $('pastTime').textContent = time(match.startTick + offset)
      $('relative').textContent = (offset > 0 ? '+' : '') + (offset / 10).toFixed(1) + ' 秒'
      slider.value = offset
      if (playing) {
        const next = offset + 1 === windowTicks ? -beforeTicks : offset + 1
        timer = setTimeout(() => paint(next), Math.max(0, stepMs - (performance.now() - started)))
      }
    } catch {
      if (id === generation) $('pairError').hidden = false
    }
  }

  function setPlaying(value) {
    playing = value
    $('pausePair').textContent = value ? '一時停止' : 'ループ再生'
    clearTimeout(timer)
  }
  function select(index) {
    match = item.matches[index]
    for (const [i, button] of Array.from($('matches').children).entries()) {
      button.setAttribute('aria-pressed', i === index)
    }
    $('pastStart').textContent = '直感 ' + time(match.startTick) + (match.index === item.matchedIndex ? '　照合元' : '')
    for (const frame of targets) frame.getContext('2d').clearRect(0, 0, frame.width, frame.height)
    $('currentTime').textContent = $('pastTime').textContent = '読み込み中'
    setPlaying(true)
    paint(-beforeTicks)
  }

  $('matches').replaceChildren()
  for (const [i, candidate] of item.matches.entries()) {
    const button = document.createElement('button')
    button.textContent = (i + 1) + '　' + time(candidate.startTick)
    if (candidate.index === item.matchedIndex) {
      const tag = document.createElement('b')
      tag.textContent = '照合元'
      button.append(tag)
    }
    const score = document.createElement('span')
    score.textContent = '類似度 ' + candidate.similarity.toFixed(6)
    button.append(score)
    button.onclick = () => select(i)
    $('matches').append(button)
  }
  $('pausePair').onclick = () => {
    setPlaying(!playing)
    if (playing) paint(Number(slider.value))
  }
  $('atStart').onclick = () => {
    setPlaying(false)
    paint(0)
  }
  slider.oninput = () => {
    setPlaying(false)
    paint(Number(slider.value))
  }
  $('back').onclick = () => dialog.close()
  dialog.onclose = () => {
    ++generation
    clearTimeout(timer)
    for (const video of [current, past]) {
      video.onerror = video.onseeked = null
      video.removeAttribute('src')
      video.load()
    }
  }
  dialog.showModal()
  select(0)
}
