import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const watch = fileURLToPath(new URL('out/watch.exe', import.meta.url))
const probe = fileURLToPath(new URL('out/probe.exe', import.meta.url))
const name = 'RiggingLab-watch-' + randomUUID()
const options = { windowsHide: true, timeout: 10000 }
const children = new Set()

function run(exe, args) {
    const child = spawn(exe, args, options)
    children.add(child)
    let errors = ''
    child.stderr.on('data', chunk => { errors += chunk })
    const done = once(child, 'close').then(([code]) => {
        children.delete(child)
        return { code, errors }
    })
    return { child, done }
}

async function sender(id, width, height, pixels) {
    const { child, done } = run(probe, ['send', id, String(width), String(height)])
    child.stdin.on('error', () => {}) // Inspect the child exit code on failure.
    child.stdin.write(pixels)
    const ready = await Promise.race([once(child.stdout, 'data'), done])
    assert(Array.isArray(ready), ready.errors)
    assert.equal(JSON.parse(ready[0]).name, id)
    return {
        write: data => child.stdin.write(data),
        async end() {
            child.stdin.end()
            const { code, errors } = await done
            assert.equal(code, 0, errors)
        },
    }
}

const records = []
async function expectRecord(i, pixels, connection, width, height) {
    const deadline = performance.now() + 1750
    while (!records[i] && performance.now() < deadline) await delay(10)
    const row = records[i]
    assert(row, 'No update at index ' + i)
    assert.deepEqual([row.name, row.connection, row.width, row.height], [name, connection, width, height])
    assert.equal(row.head, pixels.subarray(0, 32).toString('hex'))
    assert.equal(row.tail, pixels.subarray(-32).toString('hex'))
    assert.equal(row.zero, !pixels.some(Boolean))
    if (i > 0) {
        assert(row.elapsedMs > records[i - 1].elapsedMs)
        assert(row.poll > records[i - 1].poll)
    }
}

try {
    const bad = spawnSync(watch, [name, '0'], options)
    assert.equal(bad.status, 1)
    const { child, done } = run(watch, [name, '5000'])
    createInterface({ input: child.stdout }).on('line', line => records.push(JSON.parse(line)))
    const other = await sender(name + '-B', 11, 2, Buffer.alloc(88, 255))
    await delay(175)
    assert.equal(records.length, 0)
    const zero = Buffer.alloc(88)
    const first = await sender(name, 11, 2, zero)
    await expectRecord(0, zero, 1, 11, 2)
    const pixels = Buffer.from(Array.from({ length: 88 }, (_, i) => i))
    first.write(pixels)
    await expectRecord(1, pixels, 1, 11, 2)
    first.write(pixels)
    const interior = Buffer.from(pixels)
    interior[42] ^= 255
    first.write(interior)
    await delay(180)
    assert.equal(records.length, 2, 'Repeated markers must be suppressed')
    const tail = Buffer.from(pixels)
    tail[87] ^= 127
    first.write(tail)
    await expectRecord(2, tail, 1, 11, 2)
    await first.end()
    await delay(200)
    // Same markers on reconnect must appear again. Width < 8 spans multiple rows.
    const second = await sender(name, 2, 11, tail)
    await expectRecord(3, tail, 2, 2, 11)
    const head = Buffer.from(tail)
    head[0] ^= 63
    second.write(head)
    await expectRecord(4, head, 2, 2, 11)
    await second.end()
    await other.end()
    const { code, errors } = await done
    assert.equal(code, 0, errors)
    assert.equal(records.length, 5)
    console.table(records.map(({ connection, poll, elapsedMs, zero }) => ({ connection, poll, elapsedMs, zero })))
} finally {
    for (const child of children) child.kill()
}
