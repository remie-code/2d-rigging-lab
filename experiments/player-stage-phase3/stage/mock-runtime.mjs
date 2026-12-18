import assert from 'node:assert/strict';
import { createConnection } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { wire } from './wire.mjs';

const { PROBE_PORT, PROBE_SESSION, PROBE_TOKEN } = process.env;
const socket = createConnection({ host: '127.0.0.1', port: Number(PROBE_PORT) });
socket.setTimeout(5000, () => socket.destroy(new Error('Stage timed out')));
const peer = wire(socket, PROBE_SESSION);
let configured = false;
let enabled = false;
try {
  peer.send('hello', { token: PROBE_TOKEN });
  for await (const message of peer.messages()) {
    if (!configured) {
      assert.equal(message.type, 'configure');
      configured = true;
      peer.send('ready', { enabled });
    } else if (message.type === 'output') {
      assert.equal(typeof message.enabled, 'boolean');
      enabled = message.enabled;
      peer.send('outputState', { enabled });
    } else if (message.type === 'input') {
      // Slow consumer. Echo only for this probe so the test can check both values.
      await delay(40);
      peer.send('inputAck', { inputSeq: message.seq, observed: message.snapshot });
    } else {
      assert.equal(message.type, 'stop');
      assert.equal(enabled, false);
      peer.send('stopped');
      break;
    }
  }
} finally {
  // EOF also releases the mock output and terminates the child without a stop.
  enabled = false;
  socket.end();
}
