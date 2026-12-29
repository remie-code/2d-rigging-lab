import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { Server } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { clips, createCatalog } from './catalog.mjs'

const host = '127.0.0.1'
const file = path => new URL('../../' + path, import.meta.url)
const assets = new Map([
  ['/', ['recall/web/index.html', 'text/html']],
  ['/recall/web/app.mjs', ['recall/web/app.mjs', 'text/javascript']],
  ['/recall/web/style.css', ['recall/web/style.css', 'text/css']],
  ['/recall/web/model.mjs', ['recall/web/model.mjs', 'text/javascript']],
  ['/engine/replay.mjs', ['engine/replay.mjs', 'text/javascript']],
  ['/memory/contributions.mjs', ['memory/contributions.mjs', 'text/javascript']],
])

class LoopbackServer extends Server {
  listen(port, address = host, callback) {
    if (address !== host || !Number.isInteger(port)) throw new Error('Use a loopback port')
    return super.listen(port, host, callback)
  }
}

function localRequest(req) {
  const authority = host + ':' + req.socket.localPort
  const origin = 'http://' + authority
  const h = req.headers
  if (req.socket.remoteAddress !== host || h.host !== authority) return false
  // A link in another application can open the static shell as a top-level
  // document. Only the resulting same-origin page can load the data.
  if (req.method === 'GET' && req.url === '/' &&
      h['sec-fetch-mode'] === 'navigate' && h['sec-fetch-dest'] === 'document') return true
  return (h.origin === undefined || h.origin === origin) &&
    (h.referer === undefined || h.referer.startsWith(origin + '/')) &&
    [undefined, 'none', 'same-origin'].includes(h['sec-fetch-site'])
}

function send(res, status, text = '', type = 'text/plain') {
  res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Content-Length': Buffer.byteLength(text) })
  res.end(text)
}

export function byteRange(range, size) {
  const parts = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!parts || (!parts[1] && !parts[2])) return null
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]))
  const end = parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1
  return start <= end ? { start, end } : null
}

async function video(req, res, clipId) {
  const path = file('tmp/stimuli/' + clipId + '/replay.mp4')
  const { size } = await stat(path)
  const range = req.headers.range
  res.setHeader('Accept-Ranges', 'bytes')
  const bytes = range === undefined ? { start: 0, end: size - 1 } : byteRange(range, size)
  if (!bytes) {
    res.setHeader('Content-Range', 'bytes */' + size)
    return send(res, 416)
  }
  const { start, end } = bytes
  if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  res.writeHead(range ? 206 : 200, { 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1 })
  if (req.method === 'HEAD') return res.end()
  await pipeline(createReadStream(path, bytes), res)
}

async function serve(req, res, catalog) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "connect-src 'self'; media-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (!localRequest(req)) return send(res, 403)
  if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405)

  // Match the raw request target. No URL decoding, normalization or static root.
  const path = req.url
  if (path === '/favicon.ico') return send(res, 204)
  if (assets.has(path)) {
    const [name, type] = assets.get(path)
    return send(res, 200, await readFile(file(name)), type)
  }
  const movie = /^\/video\/([a-z0-9-]+)$/.exec(path)
  if (movie && clips.has(movie[1])) return video(req, res, movie[1])
  const clip = /^\/api\/clip\/([a-z0-9-]+)$/.exec(path)
  const cue = /^\/api\/cue\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(path)
  const source = /^\/api\/source\/([a-z0-9-]+)\/([a-z0-9-]+)\/(0|[1-9]\d*)$/.exec(path)
  const route = clip ?? cue ?? source
  if (!route || !clips.has(route[1])) return send(res, 404)
  const data = await catalog(route[1])
  if (clip) return send(res, 200, data.clip, 'application/json')
  const detail = cue ? data.cue(cue[2]) : data.source(source[2], Number(source[3]))
  if (!detail) return send(res, 404)
  send(res, 200, JSON.stringify(detail), 'application/json')
}

export function createServer(catalog = createCatalog()) {
  return new LoopbackServer((req, res) => {
    serve(req, res, catalog).catch(() => {
      if (res.destroyed || res.headersSent) res.destroy()
      else send(res, 500, 'Local material unavailable')
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = 43782
  createServer().listen(port, host, () => console.log('http://' + host + ':' + port + '/'))
}
