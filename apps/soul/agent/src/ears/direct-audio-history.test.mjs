import assert from "node:assert/strict";
import { test } from "node:test";
import { createDirectAudioHistory } from "./direct-audio-history.mjs";

test("direct audio: snapshots copy PCM, retain late arrivals and acknowledge only successful boundaries", () => {
  let time = 1000;
  const history = createDirectAudioHistory({ sampleRate: 1000, now: () => time });
  const other = createDirectAudioHistory({ sampleRate: 1000, now: () => time });
  history.configure({ enabled: true });
  other.configure({ enabled: true });
  time = 1020;
  const speech = Buffer.alloc(40, 1);
  history.pushSpeaker(speech, "A", null);
  const first = history.snapshot();
  speech.fill(0);
  first.segments[0].pcm.fill(0);
  assert.deepEqual(first.segments[0].pcm, Buffer.alloc(40, 1));
  assert.equal(history.isCurrent(first), true);
  assert.equal(other.isCurrent(first), false);
  assert.equal(other.acknowledge(first), false);
  assert.equal(history.snapshot().segments.length, 1);

  time = 1025;
  history.pushSpeaker(Buffer.alloc(40, 2), "B", "B name");
  history.nameSpeaker("A", "A name");
  const withLateArrival = history.snapshot();
  assert.deepEqual(withLateArrival.segments.map(({ speakerId, speakerName, startMs, endMs }) =>
    [speakerId, speakerName, startMs, endMs]), [["A", "A name", 1000, 1020], ["B", "B name", 1005, 1025]]);
  assert.equal(first.segments[0].speakerName, null);
  assert.equal(history.acknowledge(first), true);
  assert.equal(history.acknowledge(first), false);
  const increment = history.snapshot();
  assert.equal(increment.startMs, 1020);
  assert.deepEqual(increment.segments.map(({ speakerId, startMs }) => [speakerId, startMs]), [["B", 1005]]);
  assert.equal(history.acknowledge(increment), true);
  assert.equal(history.acknowledge(withLateArrival), false);
  assert.equal(history.snapshot().segments.length, 0);
  history.configure({ enabled: false });
  assert.equal(history.snapshot(), null);
  history.configure({ enabled: true });
  assert.equal(history.isCurrent(increment), false);
  assert.equal(history.acknowledge(increment), false);
});

test("direct audio: the default retains over two minutes and a shorter configured window keeps the newest PCM", () => {
  let time = 1000;
  const history = createDirectAudioHistory({ sampleRate: 1000, continuous: true, now: () => time });
  history.configure({ enabled: true });
  assert.deepEqual(history.snapshot(), { startMs: 1000, endMs: 1000, availableFromMs: 1000, retentionLimited: false, segments: [] });
  time = 121_000;
  const pcm = Buffer.alloc(240_000);
  pcm.writeInt16LE(123, 0);
  pcm.writeInt16LE(456, pcm.length - 2);
  history.pushStream(pcm);
  const full = history.snapshot();
  assert.deepEqual(full.segments[0].pcm, pcm);
  assert.equal(full.retentionLimited, false);

  history.configure({ enabled: true, maxDurationMs: 3000 });
  const clipped = history.snapshot();
  assert.equal(clipped.retentionLimited, true);
  assert.equal(clipped.availableFromMs, 118_000);
  assert.equal(clipped.segments[0].startMs, 118_000);
  assert.deepEqual(clipped.segments[0].pcm, pcm.subarray(-6000));
  time += 3000;
  assert.equal(history.snapshot().segments.length, 0);
  assert.equal(history.acknowledge(clipped), true);
  assert.equal(history.snapshot().retentionLimited, false);
  history.configure({ enabled: false });
});

test("direct audio: growing retention cannot recover the portion already pruned", () => {
  let time = 1000;
  const history = createDirectAudioHistory({ sampleRate: 1000, continuous: true, now: () => time });
  history.configure({ enabled: true, maxDurationMs: 100 });
  time = 1100;
  history.pushStream(Buffer.alloc(200));
  time = 1106;
  assert.equal(history.snapshot().availableFromMs, 1006);
  history.configure({ enabled: true, maxDurationMs: 1000 });
  const afterGrowth = history.snapshot();
  assert.equal(afterGrowth.availableFromMs, 1006);
  assert.equal(afterGrowth.segments[0].startMs, 1006);
  assert.equal(afterGrowth.retentionLimited, true);
  assert.equal(afterGrowth.segments[0].pcm.length, 188);
  history.configure({ enabled: false });
});

test("direct audio: first PCM is clipped at enable and at each new capture epoch", () => {
  for (const continuous of [true, false]) {
    let time = 1000;
    const history = createDirectAudioHistory({ sampleRate: 1000, continuous, now: () => time });
    const beforeEpoch = Buffer.alloc(30, 9);
    const afterEpoch = Buffer.alloc(10, 1);
    const push = () => {
      const pcm = Buffer.concat([beforeEpoch, afterEpoch]);
      if (continuous) history.pushStream(pcm);
      else history.pushSpeaker(pcm, "speaker", null);
    };
    history.configure({ enabled: true });
    for (const reset of [() => {}, () => history.reset(), () => {
      history.configure({ enabled: false });
      push();
      history.configure({ enabled: true });
    }]) {
      reset();
      const epochStart = time;
      time += 5;
      push();
      const snapshot = history.snapshot();
      assert.equal(snapshot.availableFromMs, epochStart);
      assert.equal(snapshot.segments[0].startMs, epochStart);
      assert.deepEqual(snapshot.segments[0].pcm, afterEpoch);
      assert.equal(snapshot.retentionLimited, false);
      time += 95;
    }
    history.configure({ enabled: false });
  }
});

test("direct audio: speaker clocks absorb consecutive arrival jitter and batches while retaining missing packets", () => {
  let time = 1000;
  const history = createDirectAudioHistory({ sampleRate: 1000, speakerJitterMs: 15, now: () => time });
  history.configure({ enabled: true });
  const speakerA = Array.from({ length: 150 }, (_, index) => Buffer.alloc(40, index));
  const speakerB = Buffer.alloc(40, 200);
  for (const [index, packet] of speakerA.entries()) {
    // Positive jitter accumulates on the receipt clock. Some packets arrive together.
    time += [32, 20, 32, 20, 20, 0][index % 6];
    history.pushSpeaker(packet, "A", null);
    if (index >= 5 && index < 15) history.pushSpeaker(speakerB, "B", null);
  }
  time += 40;
  history.pushSpeaker(Buffer.alloc(40, 250), "A", null);

  const snapshot = history.snapshot();
  assert.deepEqual(snapshot.segments.map(({ speakerId, startMs, endMs }) => [speakerId, startMs, endMs]),
    [["A", 1012, 4012], ["B", 1104, 1304], ["A", 4120, 4140]]);
  assert.deepEqual(snapshot.segments[0].pcm, Buffer.concat(speakerA));
  assert.deepEqual(snapshot.segments[1].pcm, Buffer.alloc(400, 200));
  assert.deepEqual(snapshot.segments[2].pcm, Buffer.alloc(40, 250));

  time += 25;
  const next = Buffer.alloc(40, 251);
  history.pushSpeaker(next, "A", null);
  assert.equal(history.acknowledge(snapshot), true);
  history.configure({ enabled: true, maxDurationMs: 15 });
  const retained = history.snapshot();
  assert.equal(retained.retentionLimited, true);
  assert.deepEqual(retained.segments.map(({ startMs, endMs }) => [startMs, endMs]), [[4150, 4160]]);
  assert.deepEqual(retained.segments[0].pcm, next.subarray(20));

  history.configure({ enabled: false });
  history.configure({ enabled: true });
  assert.equal(history.isCurrent(retained), false);
  assert.deepEqual(history.snapshot().segments, []);
  history.configure({ enabled: false });
});

test("direct audio: prolonged late arrivals re-anchor before fresh PCM expires", () => {
  let time = 1000;
  const history = createDirectAudioHistory({ sampleRate: 1000, speakerJitterMs: 15, now: () => time });
  history.configure({ enabled: true, maxDurationMs: 1000 });
  const regular = Buffer.alloc(40, 200);
  for (let elapsed = 4; elapsed <= 9600; elapsed += 4) {
    time = 1000 + elapsed;
    if (elapsed % 20 === 0) history.pushSpeaker(regular, "regular", null);
    if (elapsed % 32 !== 0) continue;
    const late = Buffer.alloc(40, (elapsed / 32) % 200);
    history.pushSpeaker(late, "late", null);
    const segments = history.snapshot().segments;
    const latest = segments.filter(({ speakerId }) => speakerId === "late").at(-1);
    assert.ok(latest.endMs >= time - 500 && latest.endMs <= time);
    assert.deepEqual(latest.pcm.subarray(-40), late);
    if (elapsed > 1000) {
      const regularSegments = segments.filter(({ speakerId }) => speakerId === "regular");
      assert.equal(regularSegments.length, 1);
      assert.ok(latest.startMs < regularSegments[0].endMs && regularSegments[0].startMs < latest.endMs);
    }
  }
  history.configure({ enabled: false });
});
