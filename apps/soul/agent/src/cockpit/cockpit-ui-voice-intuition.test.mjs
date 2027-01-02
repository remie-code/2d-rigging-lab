import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsFromSnapshot, mergeSettingsSnapshot, mergeStreamPrepSnapshot } from "./ui/app.mjs";
import { emptyFeed, feedAfterSseEvent } from "./ui/rows.mjs";
import { emptyGlance, glanceAfterSseEvent } from "./view-logic/glance-timeline.mjs";
import { formatClock } from "./view-logic/format-time.mjs";

test("声の直感は独立した版を持ち、古い応答で値も状態も巻き戻さない", () => {
  const latest = settingsFromSnapshot({
    voiceIntuition: { stream: "high", discord: "standard" }, voiceIntuitionRevision: 5,
    voiceIntuitionStatus: { state: "ready", connected: true },
    visualIntuition: { stream: true, discord: true }, visualIntuitionRevision: 2
  });
  const old = settingsFromSnapshot({
    voiceIntuition: { stream: "off", discord: "standard" }, voiceIntuitionRevision: 4,
    voiceIntuitionStatus: { state: "learning", connected: false },
    visualIntuition: { stream: false, discord: true }, visualIntuitionRevision: 3
  });
  const merged = mergeSettingsSnapshot(latest, old);
  assert.deepEqual(merged.voiceIntuition, latest.voiceIntuition);
  assert.deepEqual(merged.voiceIntuitionStatus, latest.voiceIntuitionStatus);
  assert.equal(merged.voiceIntuitionRevision, 5);
  assert.equal(merged.visualIntuition.stream, false);

  const saved = { voiceIntuition: { stream: "low", discord: "standard" }, voiceIntuitionRevision: 6 };
  const fromPost = mergeStreamPrepSnapshot(latest, saved);
  assert.deepEqual(fromPost, { ...latest, ...saved });
  assert.deepEqual(mergeStreamPrepSnapshot(fromPost, latest), fromPost);
  assert.deepEqual(mergeSettingsSnapshot(fromPost, settingsFromSnapshot(null)).voiceIntuition, saved.voiceIntuition);
  // 保存応答と同じ版の snapshot は状態を持って届く。
  const status = { state: "learning", connected: true };
  assert.deepEqual(mergeSettingsSnapshot(fromPost, settingsFromSnapshot({ ...saved, voiceIntuitionStatus: status })).voiceIntuitionStatus, status);
});

const voice = (feed, event) => feedAfterSseEvent(feed, "voiceIntuition", event, 90000);

test("声の直感の経過は場とともにログだけに出す", () => {
  const glance = emptyGlance();
  for (const [event, expected] of [
    [{ kind: "marked", strength: 2.345 }, "いつもと違う声に気づいた ・ 強さ 2.35"],
    [{ kind: "marked" }, "いつもと違う声に気づいた"],
    [{ kind: "words", outcome: "heard" }, "その一言を聞き取った"],
    [{ kind: "words", outcome: "discarded" }, "その一言は咳と判定"],
    [{ kind: "words", outcome: "lost" }, "その一言を聞き取れなかった"],
    [{ kind: "ready" }, "確定・思考を保留"],
    [{ kind: "joined" }, "通常の応答に合流して思考開始"],
    [{ kind: "thinking" }, "思考開始"],
    [{ kind: "completed", fired: true }, "発話"],
    [{ kind: "completed", fired: false, reason: "intentional-silence" }, "沈黙を選択"],
    [{ kind: "completed", fired: false, reason: "intuition-stale" }, "失効したため中止"],
    [{ kind: "expired" }, "時間が過ぎて失効"],
    [{ kind: "dropped" }, "見送り"]
  ]) {
    for (const [venue, label] of [["stream", "配信"], ["discord", "Discord"]]) {
      const data = { venue, atMs: 1500, ...event };
      assert.equal(glanceAfterSseEvent(glance, "voiceIntuition", data, 90000), glance);
      const [row] = voice(emptyFeed(), data).rows;
      assert.equal(row.kind, "intuition-marker");
      assert.equal(row.timeText, formatClock(1500));
      assert.equal(row.text, label + " ・ 声 ・ " + expected);
      assert.equal(row.failure, undefined);
    }
  }
  const feed = emptyFeed();
  for (const event of [null, {}, { kind: "unknown" }, { kind: "words", outcome: "PRIVATE" }]) assert.equal(voice(feed, event), feed);
});

test("応答の失敗はエラーとして残し、言葉や例外の文面は載せない", () => {
  for (const event of [
    { kind: "marked", strength: "PRIVATE" }, { kind: "words", outcome: "heard" },
    { kind: "dropped", reason: "PRIVATE" }, { kind: "completed", reason: "PRIVATE" }
  ]) {
    const [row] = voice(emptyFeed(), {
      venue: "PRIVATE", atMs: "PRIVATE", text: "PRIVATE", title: "PRIVATE", message: "PRIVATE", speakerId: "PRIVATE", ...event
    }).rows;
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
    assert.equal(row.atMs, 90000);
    assert.equal(row.failure, event.kind === "completed" ? "直感の応答" : undefined);
  }
});
