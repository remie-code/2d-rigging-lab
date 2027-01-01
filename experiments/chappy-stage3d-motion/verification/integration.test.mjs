// node --test experiments/chappy-stage3d-motion/verification/integration.test.mjs
// Real Cockpit HTTP and loopback WS. The peer emulates the Player's catalog gap
// while switching bodies. Neither the Discord connection nor audio is live.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runStage3dSpeech } from "../../../apps/soul/agent/src/test-support/stage3d-speech.mjs";
import { createChannelServerDouble } from "../../../apps/soul/agent/src/test-support/ws-double.mjs";

const supportedKinds = ["intent.set", "intent.envelope", "intent.speech", "intent.speechStream", "intent.motion"];
const empty = { performances: {}, attentionTargets: {}, pairs: [] };
function catalog(performanceId) {
  return {
    performances: { [performanceId]: "頷く" },
    attentionTargets: { partner: "相手" },
    pairs: [{ performanceId, attentionTargetId: "partner", clipId: performanceId + "-partner" }]
  };
}

for (const venue of ["stream", "discord"]) {
  for (const mode of ["interrupt", "kill"]) {
    const [from, to] = mode === "interrupt" ? ["nod-2d", "nod-3d"] : ["nod-3d", "nod-2d"];
    test(venue + " " + mode + " during " + from + " → empty → " + to, async t => {
      const events = [], choices = [];
      let playing = false, oldPlay, gap = false;
      function update(bodyRevision, speechMotions) {
        peer.sendServerEvent({ v: 1, kind: "server.capabilities",
          payload: { protocol: 1, supportedKinds, bodyRevision, speechMotions } });
      }
      function switchWhilePlaying() {
        if (!playing || !oldPlay || gap) return;
        gap = true;
        update(2, empty);
      }
      const peer = createChannelServerDouble({
        supportedKinds, bodyRevision: 1, speechMotions: catalog(from),
        onMotion(payload, message) {
          if (payload.op === "play" && payload.bodyRevision === 1) {
            oldPlay = message.id;
            switchWhilePlaying();
            return { result: "pending" };
          }
          return { result: "accepted" };
        },
        onSet() {
          // Restore only when Cockpit has sent mouth release. Deliver the old
          // play ACK after the replacement catalog, before accepting release.
          if (gap) {
            update(3, catalog(to));
            peer.sendServerEvent({ v: 1, replyTo: oldPlay, result: "accepted" });
          }
          return { result: "accepted" };
        }
      });
      t.after(() => peer.close());
      await runStage3dSpeech(await peer.listen() + "?token=fixture", venue, mode, event => {
        events.push(event);
        if (event.event === "player" && event.generation === 1) {
          playing = event.op === "started";
          switchWhilePlaying();
        }
      }, {
        async judge({ questions }) {
          const ids = questions[0].choices.map(choice => choice.value);
          choices.push(ids);
          return { answers: {
            speech_sentence_performance: { type: "choice", choice: ids[0] },
            speech_sentence_attention: { type: "choice", choice: "partner" }
          } };
        }
      });
      assert.equal(gap, true);
      assert.equal(peer.acceptedConnectionCount(), 1);
      // The first reply contains two sentences. The unplayed second one may
      // already be judged when the first begins, but must never reach play.
      assert.ok(choices.length === 2 || choices.length === 3);
      for (const ids of choices.slice(0, -1)) assert.deepEqual(ids, [from, "none"]);
      assert.deepEqual(choices.at(-1), [to, "none"]);
      const payloads = kind => peer.received.filter(m => m.kind === kind).map(m => m.payload);
      assert.deepEqual(payloads("intent.motion").map(p => [p.bodyRevision, p.op, p.performanceId]), [
        [1, "begin", undefined], [1, "play", from],
        [3, "begin", undefined], [3, "play", to], [3, "end", undefined]
      ]);
      assert.deepEqual(payloads("intent.set"), [{ slotId: "mouth-open", value: 0, ttlMs: 400 }]);
      const playback = events.filter(e => e.event === "player");
      assert.deepEqual(playback.map(e => [e.generation, e.op]), [
        [1, "started"], [1, "stopped"], [2, "started"], [2, "ended"]
      ]);
      assert.notEqual(playback[0].playbackId, playback[2].playbackId);
      assert.deepEqual(payloads("intent.speechStream").map(p => [p.utteranceId, p.op]),
        [playback[0], playback[2]].flatMap(e => ["open", "append", "end"].map(op => [e.playbackId, op])));
    });
  }
}
