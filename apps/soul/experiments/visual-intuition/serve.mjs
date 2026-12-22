import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { sources } from './sources.mjs'

const files = new Set([
  '/index.html', '/viewer.css', '/viewer.mjs', '/sources.mjs', '/detector.mjs',
  '/experience.mjs', '/habituation.mjs', '/comparison.mjs',
])
for (const name of Object.keys(sources)) {
  for (const file of ['manifest.json', 'analysis.json', 'replay.mp4']) files.add('/tmp/' + name + '/' + file)
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || !(match[1] || match[2])) return
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  if (start <= end) return { start, end }
}

export function serve(port = 4178) {
  const server = createServer(async (req, res) => {
    const fail = code => res.writeHead(code).end()
    if (req.headers.host !== '127.0.0.1:' + server.address().port) return fail(403)
    if (!['GET', 'HEAD'].includes(req.method)) return fail(405)
    if (req.url === '/favicon.ico') return res.writeHead(204).end()
    const path = req.url === '/' ? '/index.html' : req.url
    if (!files.has(path)) return fail(404)
    try {
      const file = new URL('.' + path, import.meta.url)
      const { size } = await stat(file)
      const type = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', json: 'application/json', mp4: 'video/mp4' }
      res.setHeader('Content-Type', type[path.split('.').pop()])
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'")
      res.setHeader('Accept-Ranges', 'bytes')
      const range = req.headers.range
      const part = range ? byteRange(range, size) : { start: 0, end: size - 1 }
      if (!part) {
        res.setHeader('Content-Range', 'bytes */' + size)
        return fail(416)
      }
      const { start, end } = part
      if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
      res.writeHead(range ? 206 : 200, { 'Content-Length': end - start + 1 })
      if (req.method === 'HEAD') return res.end()
      await pipeline(createReadStream(file, part), res)
    } catch (error) {
      if (!res.headersSent) fail(error.code === 'ENOENT' ? 404 : 500)
      else res.destroy()
    }
  })
  return server.listen(port, '127.0.0.1')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  serve().on('listening', () => console.log('http://127.0.0.1:4178/'))
}
