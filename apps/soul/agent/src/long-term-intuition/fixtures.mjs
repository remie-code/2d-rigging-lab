// Synthetic input for tests only. The occurrence is supplied to exercise delivery
// independently of model rankings or the operating threshold.
export function createLongTermIntuitionFixture({ venue = "stream", roleId = "fixture", generation = 1 } = {}) {
  const scope = { venue, roleId, generation };
  const discord = venue === "discord";
  const utterances = [
    { ...scope, seq: 0, appendedAtMs: 1000, speaker: "you", text: "紙の船を浮かべてみよう。",
      ...(discord ? { speakerId: "speaker-1" } : {}) },
    { ...scope, seq: 1, appendedAtMs: 3000, speaker: "soul", text: "風が出てきたね。" },
    { ...scope, seq: 2, appendedAtMs: 3000, speaker: discord ? "you" : "viewer", text: "向こう岸まで届いた！",
      ...(discord ? { speakerId: "speaker-2" } : {}) }
  ];
  const passage = { date: "2026-01-01", source: "2026-01-01.md#L1-L1", excerpt: "葉っぱを川に流した。橋の先まで進んだ。" };
  const experience = {
    roleId, experienceId: "a".repeat(64), revision: "b".repeat(64),
    fragments: [{ fragmentId: "c".repeat(64), ...passage }]
  };
  const last = utterances.at(-1);
  const occurrence = {
    ...scope, occurrenceId: 1, seq: last.seq, observedAtMs: last.appendedAtMs, matchedAtMs: last.appendedAtMs + 50,
    experienceId: experience.experienceId, revision: experience.revision, ...experience.fragments[0]
  };
  return { scope, utterances, experience, occurrence };
}
