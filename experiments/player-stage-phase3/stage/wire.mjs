import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';

// One UTF-8 JSON object per line. Each peer numbers its own messages.
export function wire(socket, session) {
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  let sent = 0;
  let received = 0;
  return {
    send(type, fields = {}) {
      const message = { ...fields, v: 1, session, seq: ++sent, type };
      socket.write(JSON.stringify(message) + '\n', 'utf8');
      return message.seq;
    },
    async *messages() {
      for await (const line of lines) {
        const message = JSON.parse(line);
        assert.equal(message.v, 1);
        assert.equal(message.session, session, 'wrong session');
        assert.equal(message.seq, ++received, 'out-of-order message');
        assert.equal(typeof message.type, 'string');
        yield message;
      }
    },
  };
}
