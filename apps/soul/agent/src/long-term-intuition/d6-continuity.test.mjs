import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createFireOrchestrator } from "../mind/fire-orchestrator.mjs";
import { createLongTermThinking } from "../mind/long-term-thinking.mjs";
import { prepareVisionInput } from "../mind/vision-input.mjs";
import { createLongTermMatcher } from "./matcher.mjs";
import { createLongTermRuntime } from "./runtime.mjs";

const scope = { venue: "stream", roleId: "fixture", generation: 1 };
const place = { roleId: scope.roleId, dir: "fixture" };
const passage = { date: "2026-01-01", source: "fixture.md#L1-L2:S1-S6",
  excerpt: "雨が降る。雲が晴れる。虹が出る。空を見る。手を振る。家に帰る。" };
const match = start => ({ ok: true, candidates: [{
  experienceId: String(start).repeat(64), fragmentId: "f".repeat(64),
  revision: "a".repeat(64), sentenceStart: start, z: 8, similarity: .8
}] });

test("8時間の模擬会話で毎時の中断後に8件を待ち、隣の窓との慣れを繰り返し回復する", async t => {
  let now = 0, seq = 0, checks = 0, deliveries = 0;
  const matcher = createLongTermMatcher({
    ...scope, place, now: () => now, threshold: .7,
    index: {
      match(_, { utterances }) {
        assert.deepEqual(utterances.map(u => u.seq), Array.from({ length: 8 }, (_, i) => seq - 7 + i));
        checks++;
        return match(seq % 2);
      },
      readPassage: () => passage
    },
    onOccurrence: () => { deliveries++; }
  });
  t.after(() => matcher.close());
  for (let hour = 0; hour < 8; hour++) {
    for (let i = 0; i < 348; i++, seq++) {
      now = hour * 3_600_000 + i * 10_000;
      const result = await matcher.observe({ ...scope, seq, appendedAtMs: now,
        speaker: ["you", "soul", "viewer"][i % 3], text: "発言" + seq });
      // With z=8, even a five-sentence overlap stays below .70 through
      // 30s. At 40s the exact window still falls short. At 50s it switches.
      const step = (i - 7) % 5;
      const expected = i < 7 ? "insufficient-input" : step === 0 ? "accepted"
        : step === 1 && i % 3 === 1 ? "self-loop" : "habituation";
      assert.equal(result.reason, expected, "seq=" + seq);
      assert.equal(result.count, Math.min(i + 1, 8));
    }
  }
  assert.equal(checks, 8 * 341);
  assert.equal(deliveries, 8 * 69);
});

test("8発言で届いた一節と視覚を一度だけ合流し、無言検索後も通常会話を続ける", async t => {
  const now = () => 50_000;
  const buffer = createTranscriptBuffer({ nowImpl: now });
  const inputs = [], requests = [], events = [], standalone = [];
  const runtime = createLongTermRuntime({
    now, createIndex: () => ({
      refresh: () => ({ ok: true }), needsRefresh: () => false,
      match: () => match(0), readPassage: () => passage, isCurrent: () => true, close() {}
    })
  });
  const thinking = createLongTermThinking({
    ...scope, nowImpl: now, busy: () => false, judging: () => false, canSpeak: () => false,
    isActive: item => !item || runtime.isActive(item), isCurrent: runtime.isCurrent,
    onDiagnostic: e => events.push(e), fire: opts => standalone.push(opts)
  });
  const orch = createFireOrchestrator({
    nowImpl: now, getBuffer: () => buffer, body: false,
    getRecallScope: () => ({ ...scope, isCurrent: () => true, canSpeak: () => false }),
    onRecallRequest: request => requests.push(request),
    session: { async ask(content, { visionInput }) {
      const { input, included } = prepareVisionInput(content, visionInput);
      visionInput?.onDispatch(included);
      inputs.push(input);
      return { replyText: inputs.length === 1 ? "<recall 虹の記録>" : "<silent>" };
    } }
  });
  t.after(() => { runtime.close(); thinking.close(); orch.dispose(); });
  runtime.start({ ...scope, place, buffer, threshold: .7, onOccurrence: thinking.offer });
  await nextTurn();
  const say = text => buffer.append({ speaker: "you", text, startMs: 0, endMs: 1 });
  for (let i = 0; i < 8; i++) say("合成発言" + i);
  await nextTurn();
  const options = thinking.merge({
    cause: { type: "visual-intuition" }, intuitionOnly: true, canSpeakForIntuition: () => false,
    intuition: { isCurrent: () => true, frames: [0, 1, 2].map(i => ({
      tick: i, width: 320, height: 180, capturedAtMs: now() + (i - 2) * 1000,
      offsetMs: (i - 2) * 1000, jpegBase64: Buffer.from("frame" + i).toString("base64")
    })) }
  });
  assert.equal(options.longTerm?.excerpt, passage.excerpt);
  const result = await orch.fire(options);
  options.longTerm.settled(result);
  assert.equal(result.reason, "intentional-silence");
  assert.equal(inputs[0].filter(block => block.type === "image").length, 3);
  assert.ok(inputs[0].some(block => block.text?.includes(passage.excerpt)));
  assert.deepEqual(requests.map(r => r.request), ["虹の記録"]);
  assert.equal(requests[0].recallContext.canSpeak(), false);
  assert.equal(buffer.size(), 8);
  say("それでどうなった？");
  await nextTurn();
  const normal = thinking.merge({ cause: { type: "manual", vision: false } });
  assert.equal(normal.longTerm, undefined);
  assert.equal((await orch.fire(normal)).reason, "intentional-silence");
  assert.equal(inputs.length, 2);
  assert.match(inputs[1], /それでどうなった？/);
  assert.ok(!inputs[1].includes(passage.excerpt));
  assert.equal(events.filter(e => e.kind === "received" && e.mode === "merged").length, 1);
  assert.deepEqual(standalone, []);
});
