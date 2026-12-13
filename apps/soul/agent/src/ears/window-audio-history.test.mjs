import assert from "node:assert/strict";
import { test } from "node:test";

import { createWindowAudioHistory } from "./window-audio-history.mjs";

test("窓のステレオ PCM は開始前を切り、実際の無音と欠損の時間差を保つ", () => {
  const timeOriginMs = 1_800_000_000_000;
  let now = 100;
  const history = createWindowAudioHistory({ sampleRate: 1000, channels: 2, now: () => now, timeOriginMs });
  history.configure({ enabled: true, maxDurationMs: 25 });
  const packet = (end, duration, value) => ({
    pcm: Buffer.alloc(duration * 4, value), endedAtMs: timeOriginMs + end
  });
  now = 106;
  const firstPacket = packet(105, 10, 12);
  history.pushPcm(firstPacket);
  firstPacket.pcm.fill(99);
  now = 115;
  history.pushPcm(packet(115, 10, 0));
  now = 130;
  history.pushPcm(packet(130, 5, 3));
  assert.equal(history.pushPcm({ pcm: Buffer.alloc(2), endedAtMs: timeOriginMs + 130 }), false);
  const beforeAcknowledgement = history.snapshot();
  assert.equal(beforeAcknowledgement.retentionLimited, true);
  assert.deepEqual(beforeAcknowledgement.segments.map(({ startMs, endMs, channels, pcm }) =>
    ({ startMs, endMs, channels, pcm })), [
    { startMs: 105, endMs: 115, channels: 2, pcm: Buffer.alloc(40) },
    { startMs: 125, endMs: 130, channels: 2, pcm: Buffer.alloc(20, 3) },
  ]);

  now = 134;
  history.pushPcm(packet(134, 4, 4));
  assert.equal(history.acknowledge(beforeAcknowledgement), true);
  assert.deepEqual(history.snapshot().segments[0].pcm, Buffer.alloc(16, 4));
  history.reset();
  assert.equal(history.isCurrent(beforeAcknowledgement), false);
  assert.equal(history.acknowledge(beforeAcknowledgement), false);
  assert.equal(history.snapshot().segments.length, 0);
  history.configure({ enabled: false });
});
