import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createChannelServerDouble } from "../src/test-support/ws-double.mjs";

const script = fileURLToPath(new URL("./verify-stage3d-speech.mjs", import.meta.url));
const token = "private-fixture-token";
function run(venue, scenario, url) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script, venue, scenario], { windowsHide: true, timeout: 30000 },
      (error, out, err) => {
        if ((out + err).includes(token)) return reject(new Error("Channel token disclosed"));
        resolve({ code: error?.code ?? 0, out, err });
      });
    child.stdin.end(url + "\n");
  });
}

test("rejects a non-loopback address before starting the fixture and omits the URL on failure", async () => {
  const result = await run("stream", "normal", "ws://127.0.0.1:1@example.invalid:9012/channel?token=" + token);
  assert.equal(result.code, 1);
  assert.equal(result.out, "");
  assert.doesNotMatch(result.err, /example\.invalid/);
});

test("a rejected mouth release cannot be reported as a successful cut", async t => {
  const peer = createChannelServerDouble({ onSet: () => ({ result: "rejected" }) });
  t.after(() => peer.close());
  const result = await run("stream", "interrupt", await peer.listen() + "?token=" + token);
  assert.equal(result.code, 1);
  assert.match(result.out, /"op":"set","result":"rejected"/);
  assert.doesNotMatch(result.out, /"event":"done"/);
});

test("Cockpit speaks twice, interrupts, kills, and speaks again through an empty catalog", { concurrency: true }, async t => {
  await Promise.all(["stream", "discord"].map(venue => t.test(venue, async t => {
    const peer = createChannelServerDouble({
      supportedKinds: ["intent.set", "intent.envelope", "intent.speech", "intent.speechStream", "intent.motion"],
      bodyRevision: 3, speechMotions: { performances: {}, attentionTargets: {}, pairs: [] }
    });
    t.after(() => peer.close());
    const result = await run(venue, "all", await peer.listen() + "?token=" + token);
    assert.equal(result.code, 0, result.err + result.out);
    const logs = result.out.trim().split("\n").map(line => JSON.parse(line));
    const events = event => logs.filter(entry => entry.event === event);
    assert.equal(logs.at(-1).event, "done");
    assert.ok(logs.every((entry, i) => entry.venue === venue && entry.atMs >= (logs[i - 1]?.atMs ?? 0)));
    const sentences = events("sentence");
    assert.deepEqual(sentences.map(s => [s.generation, s.sectionIndex]), [[1, 0], [1, 1], [2, 0], [3, 0], [4, 0], [5, 0]]);
    assert.equal(new Set(sentences.map(s => s.playbackId)).size, 6);
    assert.deepEqual(events("fire").map(f => [f.op, f.result, f.reason]), [
      ["normal", true, undefined], ["interrupt", false, "barge-in"], ["retry", true, undefined],
      ["kill", false, "killed-inflight"], ["retry", true, undefined]
    ]);
    assert.deepEqual(events("control-result").map(e => [e.op, e.result]), [["interrupt", true], ["kill", true]]);
    assert.deepEqual(events("reply").map(r => r.requestId), peer.received.map(r => r.id));
    assert.ok(events("reply").every(r => r.result === "accepted"));
    assert.equal(peer.received.length, 20);
    for (const sentence of sentences) {
      const { playbackId, generation } = sentence;
      const stream = peer.received.filter(r => r.payload.utteranceId === playbackId);
      assert.deepEqual(stream.map(r => r.payload.op), ["open", "append", "end"]);
      const timeline = stream[1].payload.timeline;
      assert.deepEqual(timeline, logs[0].timeline);
      assert.deepEqual(timeline.filter(m => m.s > 0).map(m => m.vowel), ["a", "i", "u", "e", "o"]);
      assert.ok(timeline.every((m, i) => m.s >= 0 && m.s <= 1 && m.timeMs > (timeline[i - 1]?.timeMs ?? -1)));
      assert.equal(timeline.at(-1).s, 0);
      const interrupted = generation === 2 || generation === 4;
      const playback = events("player").filter(e => e.playbackId === playbackId);
      assert.deepEqual(playback.map(e => e.op), ["started", interrupted ? "stopped" : "ended"]);
      if (interrupted) {
        const delta = playback[1].atMs - playback[0].atMs;
        assert.ok(delta >= 950 && delta < 2000, String(delta));
        const release = events("request").find(r => r.playbackId === playbackId && r.kind === "intent.set");
        assert.deepEqual(peer.received.find(r => r.id === release.requestId).payload,
          { slotId: "mouth-open", value: 0, ttlMs: 400 });
        assert.ok(sentences.find(s => s.generation === generation + 1).atMs - release.atMs >= 400);
      }
    }
  })));
});
