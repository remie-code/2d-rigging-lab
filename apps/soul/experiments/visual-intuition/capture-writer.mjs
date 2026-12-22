import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { replay } from './sources.mjs'

const prefix = 'data:image/jpeg;base64,'
const maxBytes = 1024 * 1024

// Canvas emits a baseline JPEG. Inspect segment lengths before reading the
// SOF so dimensions embedded inside EXIF or arbitrary text cannot qualify.
function validHeader(bytes) {
  if (bytes.length < 12 || bytes.length > maxBytes || bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false
  let sized = false
  for (let p = 2; p + 4 <= bytes.length; ) {
    if (bytes[p] !== 0xff) return false
    const marker = bytes[p + 1]
    const size = bytes.readUInt16BE(p + 2)
    if (size < 2 || p + 2 + size >= bytes.length - 2) return false
    if (marker === 0xc0) {
      if (sized || size !== 17 || bytes[p + 4] !== 8 || bytes.readUInt16BE(p + 5) !== replay.height ||
        bytes.readUInt16BE(p + 7) !== replay.width || bytes[p + 9] !== 3) return false
      sized = true
    } else if (marker === 0xda) return sized
    else if (marker >= 0xc1 && marker <= 0xcf && marker !== 0xc4) return false
    p += 2 + size
  }
  return false
}

export function captureWriter(path, start, samples) {
  const claimed = new Set()
  return async (tick, pts, width, data) => {
    if (!Number.isInteger(tick) || tick < 0 || tick >= 300) throw new Error('Invalid capture tick')
    if (claimed.has(tick)) throw new Error('Duplicate capture tick')
    const lagUs = start * 1e6 + tick * 100000 - Math.round(pts * 1e6)
    if (!Number.isFinite(pts) || lagUs < 0 || lagUs >= 100000 ||
      !Number.isInteger(width) || width < 1 || width > 8192) throw new Error('Invalid capture metadata')
    if (typeof data !== 'string' || data.length > prefix.length + 4 * Math.ceil(maxBytes / 3) ||
      !data.startsWith(prefix)) throw new Error('Invalid JPEG data URL')
    const payload = data.slice(prefix.length)
    const bytes = Buffer.from(payload, 'base64')
    if (bytes.toString('base64') !== payload || !validHeader(bytes)) throw new Error('Invalid JPEG')
    claimed.add(tick)
    await writeFile(join(path, tick + '.jpg'), bytes, { flag: 'wx' })
    samples[tick] = { pts, width }
  }
}
