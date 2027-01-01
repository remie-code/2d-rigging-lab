import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export const takes = JSON.parse(readFileSync(new URL("../catalog/takes.json", import.meta.url)));
export const representatives = takes.filter(take => [10, 11, 19, 34, 45, 47].includes(take.id));
export const pairsFor = selected => selected.flatMap(({ performanceId, targets, clipId }) =>
  targets.map(attentionTargetId => ({ performanceId, attentionTargetId, clipId })));
export const pairs = pairsFor(representatives);
assert.equal(pairs.length, 8);

export function catalogScenes(fast) {
  const actions = takes.flatMap(({id, performanceId, targets, clipId}) =>
    targets.map(attentionTargetId => ({take: id, performanceId, attentionTargetId, clipId,
      durationMs: fast ? 420 : 1300})));
  assert.equal(new Set(actions.map(a => a.clipId)).size, 52);
  assert.equal(new Set(actions.map(a => a.performanceId)).size, 44);
  assert.equal(actions.length, 63);
  return Array.from({length: 7}, (_, i) => ({
    name: "catalog-" + (i+1), actions: actions.slice(9*i, 9*i+9)
  }));
}

// D's reference films use absolute frame boundaries on a 30 fps clock.
const films = [
  ["think-e3", [[45, 108], [19, 360]]],
  ["turn-think", [[10, 108], [45, 360]]],
  ["lean-startle", [[11, 108], [34, 360]]],
  ["wry", [[47, 219]]],
  ["rise-e3", [[45, 66], [19, 330]]],
  ["release-e3", [[45, 181], [19, 420]]],
  ["third", [[45, 108], [19, 150], [34, 360, "viewers"]]],
  ["repeat", [[47, 48, "viewers"]]],
  ["repeat-again", [[47, 75, "viewers"]]]
];
export function scenes(fast) {
  return films.map(([name, entries]) => ({
    name, actions: entries.map(([take, end, target], index) => {
      const { performanceId, targets, clipId } = representatives.find(row => row.id === take);
      const start = entries[index - 1]?.[1] ?? 0;
      const durationMs = fast ? 420 : Math.round((end-start) * 1000 / 30);
      return { take, performanceId, attentionTargetId: target ?? targets[0], clipId, durationMs };
    })
  }));
}

function connect(url) {
  const ws = new WebSocket(url);
  const queue = [];
  let pending;
  ws.onmessage = e => {
    const row = JSON.parse(e.data);
    if (pending) pending(row);
    else queue.push(row);
  };
  const receive = () => new Promise((resolve, reject) => {
    if (queue.length) return resolve(queue.shift());
    const timeout = setTimeout(() => reject(new Error("No Channel response")), 5000);
    pending = row => { pending = null; clearTimeout(timeout); resolve(row); };
  });
  let seq = 0;
  async function request(kind, payload, rejection) {
    const id = "proof-" + ++seq;
    ws.send(JSON.stringify({ v: 1, id, kind, payload }));
    const reply = await receive();
    assert.equal(reply.replyTo, id);
    assert.equal(reply.result, rejection ? "rejected" : "accepted");
    if (rejection) assert.equal(reply.error.code, rejection);
  }
  return { receive, request, close: () => ws.close() };
}

export async function beforeSelection(url, record, full = false) {
  const expected = full ? pairsFor(takes) : pairs;
  const early = connect(url);
  const hello = await early.receive();
  assert.equal(hello.kind, "server.hello");
  assert.deepEqual(hello.payload.speechMotions.pairs, []);
  return async () => {
    let update;
    do {
      update = await early.receive();
      assert.equal(update.kind, "server.capabilities");
      record("body-change", { revision: update.payload.bodyRevision, pairCount: update.payload.speechMotions.pairs.length });
    } while (!update.payload.speechMotions.pairs.length);
    const { bodyRevision, speechMotions } = update.payload;
    assert(bodyRevision > hello.payload.bodyRevision);
    const sorted = list => list.map(p => [p.performanceId, p.attentionTargetId, p.clipId]).sort();
    assert.deepEqual(sorted(speechMotions.pairs), sorted(expected));
    assert.equal(Object.keys(speechMotions.performances).length, full ? 44 : 5);
    const begin = { op: "begin", generation: 1, sectionIndex: 0 };
    await early.request("intent.motion", begin, "invalidPayload");
    await early.request("intent.motion", { ...begin, bodyRevision: hello.payload.bodyRevision }, "invalidPayload");
    record("capabilities", { bodyRevision, pairs: speechMotions.pairs, rejectedLegacyAfterSwap: true });

    // Keep both sockets open while the newer one takes ownership of the timeline.
    const current = connect(url);
    const fresh = await current.receive();
    assert.equal(fresh.payload.bodyRevision, bodyRevision);
    if (full) assert(fresh.payload.supportedKinds.includes("intent.neutral"));
    assert.deepEqual(sorted(fresh.payload.speechMotions.pairs), sorted(expected));
    await current.request("intent.motion", begin);
    await current.request("intent.motion", { ...begin, op: "cancel" });
    const open = { op: "open", utteranceId: "new" };
    const timeline = [0, 400].map(timeMs => ({ timeMs, vowel: "a", s: .9 }));
    await early.request("intent.speechStream", { ...open, utteranceId: "old" });
    await current.request("intent.speechStream", open);
    await current.request("intent.speechStream", { ...open, op: "append", timeline });
    record("new-owner");
    await early.request("intent.speechStream", { ...open, utteranceId: "late" }, "invalidPayload");
    await early.request("intent.speech", { timeline }, "invalidPayload");
    await early.request("intent.set", { slotId: "mouth-open", value: 0, ttlMs: 400 });
    await early.request("intent.speechStream", { ...open, op: "end" });
    early.close();
    await delay(120);
    await current.request("intent.speechStream", {
      ...open, op: "append", timeline: [600, 850].map(timeMs => ({ timeMs, vowel: "o", s: .95 }))
    });
    await current.request("intent.speechStream", { ...open, op: "end" });
    await delay(1150);
    current.close();
    record("owner-survived");
  };
}
