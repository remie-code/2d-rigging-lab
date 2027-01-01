// Optional CPU integration suite. Run via ./packages/stage3d-format/Tests~/test.ps1 -Distribution.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [mono, tests] = process.argv.slice(2)
const directory = import.meta.dirname
const repo = resolve(directory, '../../..')
const app = join(repo, 'apps/runtime-player')
const source = pathToFileURL(join(app, 'src/main/')).href
// Only resolve the player's relative TS imports while loading the production approval functions.
const hook = registerHooks({
  resolve(name, context, next) {
    const local = context.parentURL?.startsWith(source) && /^\.\/[\w-]+$/.test(name)
    return next(local ? name + '.ts' : name, context)
  }
})
const { loadStage3dMotionAssets, playableStage3dMotion } =
  await import(source + 'controllers/autonomous/control-channel/stage3d-motion-assets.ts')
const { prepareApproval, parseCapabilities } = await import(source + 'stage/three-d/autonomous-approval.ts')
hook.deregister()

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const files = dir => readdirSync(dir).filter(name => name.endsWith('.json'))
const assets = join(app, 'assets')
const motions = join(assets, 'stage3d-motions')
const profiles = join(motions, 'profiles')
const profileName = files(profiles).find(name => read(join(profiles, name)).modelId === 'chappy-33-lite')
assert(profileName, 'Missing distributed model calibration')
const profile = join(profiles, profileName)
const original = read(profile)
const scratch = mkdtempSync(join(directory, 'local/dist-'))
const input = join(scratch, 'input.json')
const copy = join(scratch, 'stage3d-motions')

async function load(root) {
  const reports = []
  const library = await loadStage3dMotionAssets(root, line => reports.push(line))
  assert.deepEqual(reports, [])
  const { pages, issue } = await prepareApproval(library.approval, original)
  assert.equal(issue, undefined)
  const ids = kind => library.approval[kind].map(item => item.id).sort()
  const clips = new Map()
  for (const kind of ['speech', 'neutral']) {
    const dir = join(library.approval.root, kind)
    assert.deepEqual(ids(kind), files(dir).map(file => basename(file, '.json')).sort())
    for (const id of ids(kind)) clips.set(kind + '/' + id, read(join(dir, id + '.json')))
  }
  return { pages, ids, clips }
}

function check(label, data, { roles = 22, fingers = true, legs = true, contact = true, changed = '' } = {}) {
  const { pages, clips } = data
  writeFileSync(input, JSON.stringify({ pages, roles, fingers, profile }))
  const results = JSON.parse(execFileSync(mono, [tests, '--distribution', directory, input],
    { encoding: 'utf8' }).replace(/^\uFEFF/, ''))
  assert.equal(results.length, pages.length)
  const accepted = { speech: [], neutral: [] }
  const timings = []
  let model
  for (const [index, page] of pages.entries()) {
    const result = results[index]
    const final = index === pages.length - 1
    const caps = parseCapabilities({ capabilities: result.capabilities, final }, page, final)
    const { speechIds, neutralIds, ...pageModel } = caps
    if (model) assert.deepEqual(pageModel, model, 'Model capabilities changed across pages')
    model = pageModel
    const n = page.speech.length + page.neutral.length
    timings.push(n + ' in ' + result.elapsedMs + 'ms')
    assert.deepEqual([caps.fingers, caps.legs, caps.chinRight, caps.gaze, caps.profileIssue],
      [fingers, legs, contact && fingers, roles !== 7, undefined], label)
    for (const role of ['Startled', 'WrySmile', 'MouthFlat']) assert.equal(caps.faceRoles.includes(role), roles === 22)
    for (const kind of ['speech', 'neutral']) {
      const expected = page[kind].map(({ id }) => id).filter(id => {
        const key = kind + '/' + id
        return key !== changed && playableStage3dMotion(clips.get(key), caps)
      })
      assert.deepEqual([...(kind === 'speech' ? speechIds : neutralIds)].sort(), expected.sort(), label + ' ' + kind)
      accepted[kind].push(...expected)
    }
    for (const { id, kind, expressions } of result.targets) {
      const clip = clips.get((kind === 'speech' ? 'speech/' : 'neutral/') + id)
      assert.equal(clip.kind, kind)
      const used = ['Startled', 'WrySmile'].filter(role =>
        roles === 22 && clip.tracks.some(track => track.target === 'face.' + role))
      assert.deepEqual(expressions, used, label + ' expression tracks ' + id)
    }
    assert.equal(result.issues.length, page.speech.length + page.neutral.length - result.targets.length)
  }
  const elapsed = results.reduce((total, result) => total + result.elapsedMs, 0)
  console.log(label + ': ' + accepted.speech.length + ' speech / ' + accepted.neutral.length +
    ' neutral, C# load ' + elapsed + ' ms. Requests: ' + timings.join(', '))
  return accepted
}

try {
  const distribution = await load(assets)
  const full = check('all capabilities', distribution)
  for (const kind of ['speech', 'neutral']) assert.deepEqual(full[kind].sort(), distribution.ids(kind))
  check('19 shapes', distribution, { roles: 19 })
  check('7 shapes', distribution, { roles: 7 })
  check('without fingers', distribution, { fingers: false })

  // Only modify a disposable copy. Keep all clips byte-for-byte intact during capability checks.
  for (const kind of ['speech', 'neutral']) {
    mkdirSync(join(copy, kind), { recursive: true })
    for (const id of distribution.ids(kind)) {
      copyFileSync(join(motions, kind, id + '.json'), join(copy, kind, id + '.json'))
    }
  }
  mkdirSync(join(copy, 'profiles'))
  const copiedProfile = join(copy, 'profiles', basename(profile))
  for (const key of ['legs', 'contacts']) {
    const partial = { ...original }
    delete partial[key]
    writeFileSync(copiedProfile, JSON.stringify(partial))
    check('without ' + key, await load(scratch), { legs: key !== 'legs', contact: key !== 'contacts' })
  }
  writeFileSync(copiedProfile, readFileSync(profile))
  const before = await load(scratch)
  const sample = before.ids('speech')[0]
  const path = join(copy, 'speech', sample + '.json')
  const extra = { ...read(path), id: 'format-test-added' }
  const extraPath = join(copy, 'speech', extra.id + '.json')
  writeFileSync(extraPath, JSON.stringify(extra), { flag: 'wx' })
  writeFileSync(path, readFileSync(path, 'utf8') + '\n')
  const stale = check('edited and inserted after approval', before, { changed: 'speech/' + sample })
  assert(!stale.speech.includes(extra.id) && !stale.speech.includes(sample))
  const refreshed = check('fresh approval', await load(scratch))
  assert.deepEqual(refreshed.speech.sort(), [...full.speech, extra.id].sort())
  const catalog = read(join(repo, 'experiments/chappy-stage3d-motion/catalog/takes.json'))
  for (const { clipId } of catalog) assert(full.speech.includes(clipId), 'Missing distributed speech: ' + clipId)
  const neutralIds = files(join(assets, 'neutral-motions')).map(file => basename(file, '.json'))
  for (const id of [...neutralIds, 'cinema-chin', 'cinema-lean', 'cinema-rest']) {
    assert(full.neutral.includes(id), 'Missing distributed neutral pose or gesture: ' + id)
  }
  console.log('PASS: distributed approvals, capability filters, and reload boundaries')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
