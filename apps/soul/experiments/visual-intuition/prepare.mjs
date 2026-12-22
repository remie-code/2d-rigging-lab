import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crop, frameTimes, masks, observation, replay, sources } from './sources.mjs'

const root = fileURLToPath(new URL('./tmp/', import.meta.url))
const quiet = ['-hide_banner', '-loglevel', 'error', '-xerror', '-nostdin']
const size = replay.width + 'x' + replay.height

// Decode a local full archive or an excerpt. Keep the original relative PTS
// (including variable frame rate); never use fps rounding to choose a picture.
async function local(input, start, origin, scratch) {
  if (!Number.isSafeInteger(origin) || origin < 0 || origin > start) throw new Error('Bad origin seconds')
  const seek = Math.max(0, start - origin - 1)
  const base = (seek + origin) * 1e6
  const { streams, format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file',
    '-select_streams', 'v:0', '-show_entries', 'stream=display_aspect_ratio,duration:format=duration',
    '-of', 'json', input], { encoding: 'utf8' }))
  if (streams[0]?.display_aspect_ratio !== '16:9') throw new Error('Expected a 16:9 broadcast recording')
  const length = Number(streams[0].duration ?? format.duration)
  const available = Math.round(length * 1e6) - (start - origin) * 1e6
  if (!(available > 0)) throw new Error('No samples or unknown recording duration')
  execFileSync('ffmpeg', [...quiet, '-protocol_whitelist', 'file', '-ss', String(seek), '-i', input,
    '-map', '0:v:0', '-t', String(start - origin - seek + 300), '-vf', 'scale=' + size + ',setsar=1',
    '-fps_mode', 'passthrough', '-enc_time_base', '1:1000000', '-frame_pts', '1',
    '-pix_fmt', 'yuvj420p', '-q:v', '2', '-threads', '2', join(scratch, '%d.jpg')])
  const pts = (await readdir(scratch)).map(file => base + Number(file.slice(0, -4))).sort((a, b) => a - b)
  const times = frameTimes(start, Math.min(300, available / 1e6), pts)
  while (times.length && times.at(-1) === null) times.pop()
  return { times, file: i => join(scratch, (times[i] - base) + '.jpg'), source: { kind: 'local', origin } }
}

async function captured(input, id, start) {
  const data = JSON.parse(await readFile(join(input, 'capture.json'), 'utf8'))
  if (data.id !== id || data.start !== start || data.duration !== 30 || !Array.isArray(data.samples)
    || data.samples.length > 300) throw new Error('Unexpected capture source or range')
  const times = Array.from({ length: 300 }, (_, i) => {
    const sample = data.samples[i]
    if (sample == null) return null
    const now = start * 1e6 + i * 100000
    const pts = Math.round(sample.pts * 1e6)
    if (!Number.isFinite(sample.pts) || now < pts || now - pts >= 100000) throw new Error('Invalid sample PTS')
    return pts
  })
  return { times, file: i => join(input, i + '.jpg'), source: { kind: 'watch' } }
}

async function encode({ times, file }, output) {
  const black = execFileSync('ffmpeg', [...quiet, '-f', 'lavfi', '-i', 'color=black:s=' + size,
    '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-'])
  async function* frames() {
    for (let i = 0; i < times.length; i++) yield times[i] === null ? black : await readFile(file(i))
  }
  // Intra only. No future pictures or lookahead can change an earlier sample.
  const encoder = spawn('ffmpeg', [...quiet, '-f', 'image2pipe', '-framerate', '10', '-c:v', 'mjpeg', '-i', '-',
    '-vf', 'scale=' + size + ',setsar=1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '1',
    '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '16', '-movflags', '+faststart', output],
  { stdio: ['pipe', 'ignore', 'inherit'] })
  const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)])
  if (code !== 0) throw new Error('Replay encoding failed')
}

export async function prepare(name, inputPath, origin = 0, output = join(root, name)) {
  if (!Object.hasOwn(sources, name)) throw new Error('Unknown recording')
  const { id, start } = sources[name]
  const input = resolve(inputPath)
  const isCapture = (await stat(input)).isDirectory()
  await mkdir(root, { recursive: true })
  const scratch = await mkdtemp(join(root, 'decode-'))
  try {
    const batch = isCapture ? await captured(input, id, start) : await local(input, start, origin, scratch)
    const { times, source } = batch
    if (!times.some(t => t !== null)) throw new Error('No samples in requested interval')
    const staging = join(scratch, 'output')
    await mkdir(staging)
    const video = join(staging, 'replay.mp4')
    const gray = join(staging, 'frames.gray')
    await encode(batch, video)
    // Derive the observations from the exact replay the user sees.
    const filters = [
      `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`,
      `scale=${observation.width}:${observation.height}:flags=area`,
      'format=gray',
      ...masks.map(r => `drawbox=${20*r.x}:${20*r.y}:${20*r.width}:${20*r.height}:black:fill`),
    ]
    execFileSync('ffmpeg', [...quiet, '-i', video, '-vf', filters.join(','), '-pix_fmt', 'gray', '-f', 'rawvideo', gray])
    if ((await stat(gray)).size !== times.length * observation.width * observation.height) {
      throw new Error('Unexpected frame count')
    }
    const manifest = {
      name, id, source, startMs: start * 1000, durationMs: times.length * 100, stepMs: 100,
      replay, crop, observation, masks, ptsUs: times,
    }
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2))
    await rename(staging, output)
    return manifest
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , name, path, origin = '0'] = process.argv
  if (!name || !path) throw new Error('prepare.mjs NAME CAPTURE_DIR_OR_VIDEO [FILE_START_SECONDS]')
  const m = await prepare(name, path, Number(origin))
  console.log(m.name, m.startMs, m.durationMs, 'ms, missing:', m.ptsUs.filter(t => t === null).length)
}
