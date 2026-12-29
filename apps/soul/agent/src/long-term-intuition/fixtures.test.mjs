import assert from "node:assert/strict";
import test from "node:test";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { observeLongTermConversation } from "../mind/long-term-conversation.mjs";
import { longTermIntuitionDiagnostic } from "./diagnostics.mjs";
import { createLongTermIntuitionFixture } from "./fixtures.mjs";

for (const venue of ["stream", "discord"]) {
  test(venue + " の合成入力が正本の購読結果と一致する", async t => {
    const { scope, utterances } = createLongTermIntuitionFixture({ venue, generation: 9, roleId: "other" });
    let now = 0;
    const buffer = createTranscriptBuffer({ nowImpl: () => now });
    const received = [];
    t.after(observeLongTermConversation({ ...scope, buffer, onUtterance: item => received.push(item) }));
    for (const { appendedAtMs, speaker, text, speakerId } of utterances) {
      now = appendedAtMs;
      buffer.append({ startMs: 0, endMs: 0, speaker, text,
        speakerId: speaker === "soul" ? scope.roleId : speakerId && "raw-" + speakerId });
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(received, utterances);
  });
}

test("合成の経験・版・断片の識別子は互いに異なり、日記索引の参照形式を満たす", () => {
  const { occurrence } = createLongTermIntuitionFixture();
  const ids = [occurrence.experienceId, occurrence.revision, occurrence.fragmentId];
  for (const id of ids) assert.match(id, /^[a-f0-9]{64}$/);
  assert.equal(new Set(ids).size, 3);
});

test("発生の一節を原文に辿れるが、診断に残すのは発生の時刻と場内の番号だけ", () => {
  const { scope, utterances, experience, occurrence } = createLongTermIntuitionFixture();
  assert.equal(occurrence.roleId, experience.roleId);
  assert.equal(occurrence.experienceId, experience.experienceId);
  assert.equal(occurrence.revision, experience.revision);
  assert.equal(occurrence.observedAtMs, utterances.at(-1).appendedAtMs);
  for (const key of ["fragmentId", "date", "source", "excerpt"]) assert.equal(occurrence[key], experience.fragments[0][key]);
  assert.deepEqual(longTermIntuitionDiagnostic({ kind: "occurred", atMs: occurrence.matchedAtMs, ...occurrence }), {
    kind: "occurred", atMs: 3050, venue: scope.venue, generation: scope.generation,
    occurrenceId: 1, seq: 2, observedAtMs: 3000, matchedAtMs: 3050
  });
});
