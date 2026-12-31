import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { BARGE_IN_NOTE, KILL_NOTE } from "./barge-in.mjs";
import { PROGRESSIVE_INTERRUPTION_NOTE } from "./fire-orchestrator.mjs";
import { observeLongTermConversation } from "./long-term-conversation.mjs";
import { NG_BLOCKED_NOTE } from "./ng-words.mjs";

const stream = { venue: "stream", roleId: "alpha", generation: 1 };
const say = (buffer, text, fields) => buffer.append({ startMs: 10, endMs: 25, text, ...fields });

test("場・ロール・世代を確定できないときは購読を始めない", () => {
  const buffer = createTranscriptBuffer();
  for (const invalid of [
    { venue: "offline" }, { roleId: " " }, { generation: -1 }, { generation: { value: 1 } }, { onUtterance: null }
  ]) {
    assert.throws(() => observeLongTermConversation({ ...stream, buffer, onUtterance() {}, ...invalid }), TypeError);
  }
});

test("購読後の確定発言だけを正本の seq と壁時計で渡す。破棄、ゲーム、出来事、名前は渡さない", async () => {
  let now = 5000;
  const buffer = createTranscriptBuffer({ nowImpl: () => now });
  say(buffer, "過去");
  const seen = [];
  const stop = observeLongTermConversation({ ...stream, buffer, onUtterance: row => seen.push(row) });
  say(buffer, "  ");
  buffer.discard({ startMs: 1, endMs: 2, text: "咳", reason: "cough", speech: 0.2 });
  say(buffer, "入室", { speaker: "event" });
  say(buffer, "配信者", { startMs: 0, endMs: 0, displayName: "名前", speakerId: "private" });
  buffer.addGameScreen({
    text: "画面", displayOrder: 0, startedAt: 1, lastSeenAt: 2, closedAt: 3, closeReason: "disappeared"
  });
  say(buffer, "本人", { speaker: "soul", speakerId: "alpha" });
  now = 5100;
  say(buffer, "コメント", { speaker: "viewer", displayName: "視聴者名", speakerId: "hidden" });
  assert.deepEqual(seen, []);
  await nextTurn();
  assert.deepEqual(seen, [
    { ...stream, seq: 2, appendedAtMs: 5000, speaker: "you", text: "配信者" },
    { ...stream, seq: 4, appendedAtMs: 5000, speaker: "soul", text: "本人" },
    { ...stream, seq: 5, appendedAtMs: 5100, speaker: "viewer", text: "コメント" }
  ]);
  assert.ok(seen.every(Object.isFrozen));
  assert.deepEqual(buffer.stats(), { appended: 6, discarded: 2 });
  stop();
});

test("本人の発声済み部分だけを残す。人の引用は制御と解釈せず、正本を書き換えない", async () => {
  const buffer = createTranscriptBuffer();
  const seen = [];
  const stop = observeLongTermConversation({ ...stream, buffer, onUtterance: row => seen.push(row.text) });
  const soul = { speaker: "soul" };
  for (const note of [NG_BLOCKED_NOTE, BARGE_IN_NOTE, KILL_NOTE, PROGRESSIVE_INTERRUPTION_NOTE,
    "<silent>", "<recall 探し物>", "<local_task 調査>", "<recall 未完"]) {
    say(buffer, note, soul);
  }
  say(buffer, "別の本人", { ...soul, speakerId: "beta" });
  say(buffer, "👋", { ...soul, spoken: false });
  say(buffer, "先頭" + BARGE_IN_NOTE, soul);
  say(buffer, "途中" + KILL_NOTE, soul);
  say(buffer, "一文。\n" + PROGRESSIVE_INTERRUPTION_NOTE, soul);
  say(buffer, "聞いた。<recall 回想><local_task 資料>続き。", soul);
  say(buffer, "<recall という書き方>");
  say(buffer, KILL_NOTE, { speaker: "viewer" });
  await nextTurn();
  assert.deepEqual(seen, ["先頭", "途中", "一文。", "聞いた。続き。", "<recall という書き方>", KILL_NOTE]);
  assert.equal(buffer.last(3)[0].text, "聞いた。<recall 回想><local_task 資料>続き。");
  stop();
});

test("Discord の話者は世代内だけで区別し、購読時の場とロールを固定する", async () => {
  const buffer = createTranscriptBuffer({ nowImpl: () => 12 });
  const seen = [];
  const options = { ...stream, venue: "discord", buffer, onUtterance: row => seen.push(row) };
  const stop = observeLongTermConversation(options);
  const person = speakerId => say(buffer, "声", { speakerId, displayName: "同じ名前" });
  person("id-A");
  person("id-B");
  Object.assign(options, { ...stream, generation: 2, roleId: "beta" });
  person("id-A");
  await nextTurn();
  assert.deepEqual(seen, ["speaker-1", "speaker-2", "speaker-1"].map((speakerId, seq) => ({
    ...stream, venue: "discord", seq, appendedAtMs: 12, speaker: "you", text: "声", speakerId
  })));
  person("未通知");
  stop();
  stop();
  const stopNext = observeLongTermConversation({ ...options, venue: "discord" });
  person("id-B");
  await nextTurn();
  assert.equal(seen.length, 4);
  assert.deepEqual(seen.at(-1), {
    venue: "discord", roleId: "beta", generation: 2, seq: 4, appendedAtMs: 12,
    speaker: "you", text: "声", speakerId: "speaker-1"
  });
  stopNext();
});

test("追記の途中で世代を交代しても同じ行を再通知せず、通知途中の解除でも残りを止める", async () => {
  const buffer = createTranscriptBuffer();
  const seen = [];
  let stop = observeLongTermConversation({ ...stream, buffer, onUtterance: row => seen.push(row) });
  buffer.onAppend(({ seq }) => {
    if (seq !== 0) return;
    stop();
    stop = observeLongTermConversation({
      ...stream, generation: 2, buffer,
      onUtterance: row => { seen.push(row); stop(); }
    });
  });
  say(buffer, "切替時");
  say(buffer, "次の場");
  say(buffer, "未通知");
  await nextTurn();
  say(buffer, "解除後");
  await nextTurn();
  assert.deepEqual(seen.map(row => [row.generation, row.seq, row.text]), [[2, 1, "次の場"]]);
});

test("入れ子の追記でも同時刻は seq 順。同期例外、拒否、未完了は正本・後続の購読者や発言を止めない", async () => {
  const buffer = createTranscriptBuffer({ nowImpl: () => 100 });
  const seen = [], other = [];
  const pending = Promise.withResolvers();
  buffer.onAppend(({ seq }) => { if (seq === 0) say(buffer, "入れ子"); });
  const stop = observeLongTermConversation({
    ...stream, buffer,
    onUtterance: ({ seq }) => {
      seen.push(seq);
      if (seq === 0) return pending.promise;
      if (seq === 1) throw new Error("同期");
      if (seq === 2) return Promise.reject(new Error("非同期"));
    }
  });
  buffer.onAppend(({ seq }) => other.push(seq));
  say(buffer, "先頭");
  say(buffer, "三番目");
  say(buffer, "最後");
  assert.deepEqual(other, [1, 0, 2, 3]);
  assert.deepEqual(seen, []);
  await nextTurn();
  assert.deepEqual(seen, [0, 1, 2, 3]);
  stop();
  pending.reject(new Error("解除後の遅着"));
  await nextTurn();
});
