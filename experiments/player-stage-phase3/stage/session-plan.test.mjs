import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import { exerciseStatic } from './session-plan.mjs';

// The sender and the independent inspection service have separate failure
// paths. These doubles never open a graphics device, window or named sender.
function simulation({ inspectResult, conflictCode = 'OUTPUT_CONFLICT', wrongImage = 0 } = {}) {
  const name = 'RiggingLab-Stage-test-' + randomUUID();
  const captureDirectory = path.resolve('synthetic-captures');
  const events = [];
  const captures = [];
  let size = { width: 1080, height: 1920 };
  let pan = { x: 0, y: 0 };
  let visible = true;
  let enabled = false;
  let occupied = false;
  let revision = 0;

  const runtime = {
    async setOutput(value) {
      if (value && occupied) {
        events.push('conflict');
        throw Object.assign(new Error('synthetic output failure'), { code: conflictCode });
      }
      events.push(value ? 'on' : 'off');
      enabled = value;
    },
    async setPreview(value) { visible = value; },
    async setView(view, nextRevision) {
      assert.ok(nextRevision > revision);
      revision = nextRevision;
      pan = { ...view.pan };
    },
    async setFrame(frame) {
      assert.equal(enabled, false);
      assert.deepEqual(frame, {
        logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280,
      });
      size = { width: frame.pixelWidth, height: frame.pixelHeight };
      events.push('resize');
    },
  };

  async function inspect() {
    const result = enabled || occupied
      ? { state: 'present', name, ...size, dxgiFormat: 28 }
      : { state: 'absent', name };
    const reported = inspectResult ? inspectResult(result) : result;
    events.push(reported.state);
    return reported;
  }

  const receiver = {
    async capture(label, { width, height, referencePng }) {
      assert.equal(enabled, true);
      assert.deepEqual({ width, height }, size);
      events.push('capture');
      captures.push({ label, referencePng, visible, pan, height });
      const moved = captures.length === wrongImage ? !pan.x : Boolean(pan.x);
      return { sha256: (moved ? 'b' : 'a').repeat(64) };
    },
    async expectAbsent() {
      assert.equal(enabled || occupied, false);
      events.push('receiver-absent');
    },
    async occupy({ width, height }) {
      assert.deepEqual({ width, height }, size);
      assert.equal(enabled || occupied, false);
      events.push('occupy');
      occupied = true;
      return {
        async assertAlive() {
          assert.equal(occupied, true);
          events.push('alive');
        },
        async stop() {
          assert.equal(occupied, true);
          occupied = false;
          events.push('release');
        },
      };
    },
  };
  const run = () => exerciseStatic({
    runtime, receiver, inspect, name, captureDirectory, signal: new AbortController().signal,
    record() {}, wait: async () => {},
  });
  return { run, events, captures, captureDirectory, isSending: () => enabled };
}

test('checks every grant, capture and release; verifies the other sender survives the collision', async () => {
  const { run, events, captures, captureDirectory, isSending } = simulation();
  await run();
  const grant = ['absent', 'on', 'present'];
  const capture = ['present', 'capture'];
  const stop = ['off', 'absent', 'receiver-absent'];
  assert.deepEqual(events, [
    ...grant, ...capture, ...capture, ...stop,
    ...grant, ...capture, ...stop,
    ...grant, ...capture, ...stop,
    'resize', 'absent', 'occupy', 'alive', 'present', 'conflict', 'alive', 'present', 'release', 'absent',
    ...grant, ...capture,
  ]);
  assert.equal(isSending(), true); // The caller tests shutdown with a live sender.
  const reference = i => path.join(captureDirectory, 'sender-' + i + '.png');
  assert.deepEqual(captures.map(({ visible, pan, height, referencePng }) =>
    [visible, pan.x, pan.y, height, referencePng]), [
    [true, 0, 0, 1920, reference(1)],
    [false, 230, 90, 1920, undefined],
    [false, 230, 90, 1920, reference(2)],
    [true, 0, 0, 1920, reference(3)],
    [true, 0, 0, 1280, reference(4)],
  ]);
});

test('never starts on an occupied name', async () => {
  const { run, events } = simulation({
    inspectResult: result => ({ ...result, state: 'present', width: 1080, height: 1920, dxgiFormat: 28 }),
  });
  await assert.rejects(run(), { code: 'ERR_ASSERTION' });
  assert.deepEqual(events, ['present']);
});

test('does not re-enable output if inspection still sees the released sender', async () => {
  let retained;
  const { run, events } = simulation({
    inspectResult(result) {
      if (result.state === 'present') retained = result;
      return retained ?? result;
    },
  });
  await assert.rejects(run(), { code: 'ERR_ASSERTION' });
  assert.deepEqual(events.slice(-2), ['off', 'present']);
  assert.equal(events.filter(event => event === 'on').length, 1);
});

for (const [field, value] of [['name', 'renamed'], ['width', 1], ['height', 1], ['dxgiFormat', 87]]) {
  test('rejects an independently reported ' + field + ' mismatch before capturing', async () => {
    const { run, events, captures } = simulation({
      inspectResult: result => result.state === 'present' ? { ...result, [field]: value } : result,
    });
    await assert.rejects(run(), { code: 'ERR_ASSERTION' });
    assert.deepEqual(events.slice(0, 3), ['absent', 'on', 'present']);
    assert.equal(captures.length, 0);
  });
}

for (const [index, title] of [[2, 'unchanged pan'], [3, 'changed hidden framing'], [4, 'failed restoration']]) {
  test('detects ' + title + ' from the captured hashes', async () => {
    const { run, captures } = simulation({ wrongImage: index });
    await assert.rejects(run(), { code: 'ERR_ASSERTION' });
    assert.equal(captures.length, index);
  });
}

test('distinguishes an unrelated output failure from a collision and releases the test occupant', async () => {
  const { run, events } = simulation({ conflictCode: 'OUTPUT_FAILED' });
  await assert.rejects(run(), { code: 'ERR_ASSERTION' });
  assert.deepEqual(events.slice(-2), ['conflict', 'release']);
});
