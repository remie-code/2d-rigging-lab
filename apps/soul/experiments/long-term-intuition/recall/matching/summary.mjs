import { contexts, keys, methods } from './rank.mjs'

function bump(counts, key, amount = 1) {
  counts[key] = (counts[key] ?? 0) + amount
}

const top = row => row.candidates[0].experienceId
const accepted = row => row.event.accepted ? row.event.contributors[0].experienceId : null

export function summarize(clips) {
  const points = clips.flatMap(c => c.result.points)
  const bce = {}, soul = {}, vision = {}, conditions = {}
  for (const c of contexts) {
    const counts = { B: 0, C: 0, both: 0, neither: 0, BRetained: 0, CRetained: 0, bothRetained: 0,
      dropped: 0, sameWinnerBC: 0, winnerFromB: 0, winnerFromC: 0, winnerFromBoth: 0, winnerFromNeither: 0 }
    for (const p of points) {
      for (const r of p.bce[c]) {
        counts[r.membership]++
        if (!r.inE) counts.dropped++
        else if (r.membership !== 'neither') counts[r.membership + 'Retained']++
      }
      const [b, d, e] = ['B', 'C', 'E'].map(m => top(p.conditions[m + '-' + c]))
      if (b === d) counts.sameWinnerBC++
      counts[e === b ? e === d ? 'winnerFromBoth' : 'winnerFromB' :
        e === d ? 'winnerFromC' : 'winnerFromNeither']++
    }
    bce[c] = counts
  }
  for (const m of methods) {
    const changes = (rows, left, right) => {
      const out = { observed: rows.length, topChanged: 0, top5SetChanged: 0, acceptedChanged: 0,
        leftOnly: 0, rightOnly: 0, bothDifferent: 0, neither: 0, bothSame: 0 }
      for (const p of rows) {
        const a = p.conditions[m + '-' + left], b = p.conditions[m + '-' + right]
        if (top(a) !== top(b)) out.topChanged++
        const first = new Set(a.candidates.slice(0, 5).map(r => r.experienceId))
        if (b.candidates.slice(0, 5).some(r => !first.has(r.experienceId))) out.top5SetChanged++
        if (a.event.accepted !== b.event.accepted) out.acceptedChanged++
        const x = accepted(a), y = accepted(b)
        out[x ? y ? x === y ? 'bothSame' : 'bothDifferent' : 'leftOnly' : y ? 'rightOnly' : 'neither']++
      }
      return out
    }
    soul[m] = { present: changes(points.filter(p => p.hasSoul), 'II', 'III'),
      absent: changes(points.filter(p => !p.hasSoul), 'II', 'III') }
    vision[m] = changes(points, 'III', 'IV')
  }
  for (const key of keys) {
    const reasons = {}, topDiaries = {}, acceptedDiaries = {}, cueCounts = {}
    for (const { result, past, sources } of clips) {
      const map = new Map(past.experiences.map(e => [e.experienceId, e]))
      const fields = key[0] === 'E' ? ['B', 'C'] : [key[0]]
      for (const k of fields) {
        const counts = cueCounts[k] ??= { pool: {}, winners: {} }
        for (const e of map.values()) {
          if (result.excluded.some(x => x.experienceId === e.experienceId)) continue
          bump(counts.pool, e[k].length)
        }
      }
      for (const p of result.points) {
        const { event, candidates } = p.conditions[key]
        bump(reasons, event.reason)
        const first = candidates[0]
        for (const k of fields) bump(cueCounts[k].winners, map.get(first.experienceId)[k].length)
        const diaries = ({ experienceId: id, semantic }) => new Set(fields.map(k =>
          map.get(id).sources[sources.sourceIndices[id][k][semantic[k].index]].path))
        for (const path of diaries(first)) bump(topDiaries, path)
        if (event.accepted) {
          const paths = new Set(event.contributors.flatMap(r => [...diaries(candidates[r.rank - 1])]))
          for (const path of paths) bump(acceptedDiaries, path)
        }
      }
    }
    conditions[key] = { reasons, cueCounts, topDiaries, acceptedDiaries }
  }
  return { observed: points.length, bce, soul, vision, conditions }
}
