import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const executable = fileURLToPath(new URL('out/probe.exe', import.meta.url))
const id = 'RiggingLab-test-' + randomUUID()
const output = fileURLToPath(new URL('out/' + id + '.rgba', import.meta.url))
const processes = []

// Odd width requires removing the padding of a typical D3D11 staging texture.
// Include transparent, partial alpha and CR/LF/EOF bytes for binary stdin.
const pixels = Buffer.from([
    0, 0, 0, 0, 13, 10, 26, 64, 250, 17, 0, 255,
    17, 62, 1, 65, 29, 31, 120, 128, 0, 17, 250, 255,
])

function startSender(name, input) {
    const child = spawn(executable, ['send', name, '3', '2'], { windowsHide: true })
    const done = once(child, 'close')
    let errors = ''
    child.stderr.on('data', b => { errors += b })
    child.stdin.on('error', () => {}) // Early process exit is checked below.
    const timer = setInterval(() => {
        if (child.stdin.writable && !child.stdin.writableNeedDrain) child.stdin.write(input)
    }, 16)
    processes.push(async () => {
        clearInterval(timer)
        child.stdin.end()
        const [code] = await done
        assert.equal(code, 0, errors)
    })
    return Promise.race([
        once(child.stdout, 'data').then(([data]) => assert.equal(JSON.parse(data).name, name)),
        done.then(() => { throw new Error('Sender exited: ' + errors) }),
    ])
}

function checkFailure(args, input, pattern) {
    const result = spawnSync(executable, args, { input, windowsHide: true, timeout: 5000 })
    assert.equal(result.status, 1, String(result.error))
    assert.match(result.stderr.toString(), pattern)
}

async function receive(name, expected) {
    const child = spawn(executable, ['receive', name, output, '3000'], { windowsHide: true })
    let stdout = '', stderr = ''
    child.stdout.on('data', b => { stdout += b })
    child.stderr.on('data', b => { stderr += b })
    const [code] = await once(child, 'close')
    assert.equal(code, 0, stderr)
    const result = JSON.parse(stdout.trim().split('\n').at(-1))
    assert.deepEqual([result.name, result.width, result.height], [name, 3, 2])
    assert.deepEqual(readFileSync(output), expected)
    unlinkSync(output)
    console.log(result)
}

try {
    await startSender(id, pixels)
    const second = pixels.subarray(12)
    const other = Buffer.concat([second, pixels.subarray(0, 12)])
    await startSender(id + '-B', other)
    checkFailure(['send', id, '3', '2'], pixels, /already in use/)
    checkFailure(['receive', id + '-missing', output, '150'], undefined, /Timed out/)
    assert(!existsSync(output))
    checkFailure(['send', id + '-bad', '3', '2'], second, /Incomplete/)
    await receive(id, pixels)
    await receive(id + '-B', other)
    await receive(id, pixels)
} finally {
    await Promise.all(processes.map(close => close()))
}
