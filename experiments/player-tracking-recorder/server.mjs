import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { steps, archive, Recorder } from './recorder.mjs'
import {
  IFACIALMOCAP_DEFAULT_UDP_PORT as port,
  IFACIALMOCAP_UDP_START_REQUEST_V2 as request,
} from '../../apps/runtime-player/src/main/controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-udp-start-request.ts'

export function listen(rec, address, receivePort, targetPort, clock = () => performance.now()) {
  const udp = createSocket('udp4')
  let status = '接続準備中', peer = '', error = '', listening = false
  function guard(fn) {
    try { fn() } catch (e) {
      rec.stop()
      error = '保存失敗。中止しました。' + e.message
    }
  }
  udp.on('error', e => {
    listening = false
    rec.stop()
    status = 'UDP ' + receivePort + ' を使用できません。Player を終了して再起動してください。' + e.code
  })
  udp.on('message', (bytes, from) => {
    if (!peer || peer === from.address) guard(() => rec.receive(clock(), bytes))
  })
  udp.bind(receivePort, address, () => {
    status = 'UDP ' + udp.address().port
    listening = true
  })
  const timer = setInterval(() => {
    const now = clock()
    guard(() => rec.tick(now))
    rec.signal(now)
  }, 50)

  const ips = Object.values(networkInterfaces()).flat()
    .filter(n => n.family === 'IPv4' && !n.internal).map(n => n.address)
  const server = createServer((req, res) => {
    const host = '127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'")
    if (req.headers.host !== host) return res.writeHead(403).end()
    try {
      const [path, arg] = req.url.split('?')
      if (['/', '/ui.mjs', '/replay.mjs'].includes(path)) {
        res.setHeader('Content-Type', path === '/' ? 'text/html; charset=utf-8' : 'text/javascript')
        return res.end(readFileSync(join(import.meta.dirname, path === '/' ? 'index.html' : path)))
      }
      if (req.method !== 'POST' || req.headers.origin !== 'http://' + host ||
          req.headers['x-recorder'] !== '1') return res.writeHead(403).end()
      const now = clock()
      if (path === '/exit') {
        if (rec.take) throw Error('収録を中止してから終了してください')
        shutdown()
        server.close()
        res.setHeader('Connection', 'close')
        return res.end(JSON.stringify({ closed:true }))
      }
      if (path === '/connect') {
        if (!listening || rec.take || !isIPv4(arg)) throw Error('iPhone の IPv4 を確認してください')
        peer = arg
        rec.recent = []
        rec.last = rec.lastValid = -Infinity
        udp.send(request, targetPort, peer, e => {
          status = e ? '送信失敗 ' + e.message : peer + ' に開始要求を送信済み'
        })
      } else if (path === '/start') {
        if (!listening) throw Error(status)
        rec.start(now, arg === undefined ? undefined : Number(arg))
        error = ''
      } else if (path === '/stop') rec.stop()
      else if (path === '/read' && /^[0-6]$/.test(arg)) {
        return res.end(JSON.stringify(rec.store.read(Number(arg))))
      } else if (path !== '/state') return res.writeHead(404).end()
      let active
      guard(() => { active = rec.tick(now) })
      res.end(JSON.stringify({ steps, active, results: rec.results, signal: rec.signal(now),
        status, listening, error, ips }))
    } catch (e) {
      res.writeHead(400).end(e.message)
    }
  })
  server.listen(0, '127.0.0.1')
  function shutdown() {
    server.off('close', shutdown)
    clearInterval(timer)
    udp.close()
  }
  server.once('close', shutdown)
  return { server, udp }
}

if (import.meta.main) {
  const dir = join(import.meta.dirname, 'recordings')
  const { server } = listen(new Recorder(archive(dir, 'live')), '0.0.0.0', port, port)
  server.once('listening', () => {
    const url = 'http://127.0.0.1:' + server.address().port
    console.log('収録画面', url, '\n保存先', dir, '\n終了するには Ctrl+C')
    execFile('explorer.exe', [url], () => {})
  })
}
