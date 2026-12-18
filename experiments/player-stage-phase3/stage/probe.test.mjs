import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { wire } from './wire.mjs';

const runtime = fileURLToPath(new URL('./mock-runtime.mjs', import.meta.url));
const options = { timeout: 10000 };

async function launch(t, fault) {
  const session = randomUUID();
  const token = randomUUID();
  const server = createServer();
  let child, socket, exit;
  t.after(async () => {
    socket?.destroy();
    server.close();
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const connected = once(server, 'connection', { signal: t.signal });
  child = spawn(process.execPath, [runtime], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      PROBE_PORT: String(server.address().port),
      PROBE_SESSION: fault === 'session' ? randomUUID() : session,
      PROBE_TOKEN: fault === 'token' ? randomUUID() : token,
    },
  });
  exit = once(child, 'exit');
  [socket] = await Promise.race([connected, exit.then(() => assert.fail('child exited before hello'))]);
  server.close();
  const peer = wire(socket, session);
  const messages = peer.messages();
  async function receive(type) {
    const { value } = await messages.next();
    assert.equal(value?.type, type);
    return value;
  }
  async function start() {
    const hello = await receive('hello');
    assert.equal(hello.token, token, 'wrong token');
    peer.send('configure');
    assert.equal((await receive('ready')).enabled, false);
    await output(true);
  }
  async function output(enabled) {
    peer.send('output', { enabled });
    assert.equal((await receive('outputState')).enabled, enabled);
  }
  return { child, socket, exit, start, output, receive, send: peer.send };
}

function inputQueue(stage) {
  let inFlight, latest;
  function offer(snapshot) {
    if (inFlight !== undefined) latest = snapshot;
    else inFlight = stage.send('input', { snapshot });
  }
  async function acknowledge() {
    const ack = await stage.receive('inputAck');
    assert.equal(ack.inputSeq, inFlight);
    inFlight = undefined;
    if (latest !== undefined) {
      offer(latest);
      latest = undefined;
    }
    return ack.observed;
  }
  return { offer, acknowledge };
}

test('ready is silent, slow input retains only first and latest, output stops before exit', options, async t => {
  const stage = await launch(t);
  await stage.start();
  const queue = inputQueue(stage);
  const snapshot = i => ({ observation: { frame: i }, calibration: { name: '正面', offset: -i } });
  for (let i = 1; i <= 100; i++) queue.offer(snapshot(i));
  assert.deepEqual(await queue.acknowledge(), snapshot(1));
  assert.deepEqual(await queue.acknowledge(), snapshot(100));
  await stage.output(false);
  stage.send('stop');
  await stage.receive('stopped');
  assert.deepEqual(await stage.exit, [0, null]);
});

for (const fault of ['session', 'token']) {
  test(`reject wrong ${fault} before configure`, options, async t => {
    const stage = await launch(t, fault);
    await assert.rejects(stage.start(), new RegExp(`wrong ${fault}`));
    stage.socket.end();
    assert.deepEqual(await stage.exit, [0, null]);
  });
}

test('Stage observes child death and loss of connection', options, async t => {
  const stage = await launch(t);
  await stage.start();
  const closed = new Promise(resolve => stage.socket.once('close', resolve));
  assert.ok(stage.child.kill('SIGKILL'));
  assert.notDeepEqual(await stage.exit, [0, null]);
  await closed;
});

test('Runtime exits on Stage disconnect while output is enabled', options, async t => {
  const stage = await launch(t);
  await stage.start();
  stage.socket.end();
  assert.deepEqual(await stage.exit, [0, null]);
});
