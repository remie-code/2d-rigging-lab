import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsFromSnapshot, mergeSettingsSnapshot, mergeStreamPrepSnapshot } from "./ui/app.mjs";
import { emptyFeed, feedAfterSseEvent } from "./ui/rows.mjs";
import { emptyGlance, glanceAfterSseEvent } from "./view-logic/glance-timeline.mjs";
import { formatClock } from "./view-logic/format-time.mjs";

test("直感と音声・OCR の版が独立し、場の途中の変更と古い保存応答が交差しても最新の値を保つ", () => {
  const latest = settingsFromSnapshot({
    stream: { phase: "open" }, selfFire: { enabled: false },
    visualIntuition: { stream: false, discord: true }, visualIntuitionRevision: 5,
    streamPrep: { ocrEnabled: false }, streamPrepRevision: 2
  });
  const old = settingsFromSnapshot({
    visualIntuition: { stream: true, discord: true }, visualIntuitionRevision: 4,
    streamPrep: { ocrEnabled: true }, streamPrepRevision: 3
  });
  const merged = mergeSettingsSnapshot(latest, old);
  assert.deepEqual(merged.visualIntuition, latest.visualIntuition);
  assert.equal(merged.visualIntuitionRevision, 5);
  assert.equal(merged.streamPrep.ocrEnabled, true);
  const fromPost = mergeStreamPrepSnapshot(latest, {
    visualIntuition: { stream: false, discord: false }, visualIntuitionRevision: 6
  });
  assert.deepEqual(fromPost, { ...latest, visualIntuition: { stream: false, discord: false }, visualIntuitionRevision: 6 });
  assert.deepEqual(mergeStreamPrepSnapshot(fromPost, latest), fromPost);
  assert.deepEqual(mergeSettingsSnapshot(fromPost, settingsFromSnapshot(null)).visualIntuition, fromPost.visualIntuition);
});

test("画面の直感と視線の設定はそれぞれの最新版を保ち、明示した OFF を遅着した応答で戻さない", () => {
  const previous = settingsFromSnapshot({
    visualIntuition: { stream: true, discord: true }, visualIntuitionRevision: 8,
    screenGaze: { stream: true, discord: true }, screenGazeRevision: 2
  });
  const saved = { screenGaze: { stream: false, discord: true }, screenGazeRevision: 3 };
  const afterPost = mergeStreamPrepSnapshot(previous, saved);
  assert.deepEqual(afterPost, { ...previous, ...saved });
  const afterSse = mergeSettingsSnapshot(afterPost, {
    ...previous, visualIntuition: { stream: true, discord: false }, visualIntuitionRevision: 9
  });
  assert.deepEqual(afterSse.screenGaze, saved.screenGaze);
  assert.equal(afterSse.screenGazeRevision, 3);
  assert.equal(afterSse.visualIntuition.discord, false);
  assert.deepEqual(mergeStreamPrepSnapshot(afterSse, previous), afterSse);
  assert.deepEqual(mergeSettingsSnapshot(afterSse, settingsFromSnapshot(null)).screenGaze, saved.screenGaze);
});

const visual = (feed, event) => feedAfterSseEvent(feed, "visualIntuition", event, 90000);

test("直感の経過は場・起点とともにログだけに追加し、会話・コメント・発話中の表示には触れない", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "vad", { type: "speechStart" }, 1000);
  const glance = emptyGlance();
  for (const [kind, expected] of [
    ["started", "画面の変化"], ["ready", "保留"], ["merged", "統合"], ["suppressed", "慣れ"],
    ["unavailable", "画像が足りず"], ["expired", "失効"], ["reset", "リセット"],
    ["thinking", "単独で思考"], ["joined", "通常の応答に合流"], ["response-wait", "手動の応答"],
    ["human-wait", "350 ms"], ["completed", "沈黙を選択"]
  ]) {
    const data = { kind, atMs: 1500, venue: "stream", startTick: 0, cause: "manual", reason: "intentional-silence" };
    if (["thinking", "joined", "human-wait"].includes(kind)) data.waitMs = 350;
    assert.equal(glanceAfterSseEvent(glance, "visualIntuition", data, 90000), glance);
    feed = visual(feed, data);
    const row = feed.rows.at(-1);
    assert.equal(row.kind, "intuition-marker");
    assert.equal(row.timeText, formatClock(1500));
    assert.equal(row.failure, undefined);
    assert.match(row.text, /配信 ・ 起点 #0/);
    assert.ok(row.text.includes(expected), row.text);
    if ("waitMs" in data) assert.match(row.text, /350 ms/);
  }
  assert.equal(feed.rows[0].kind, "speaking");
  assert.equal(visual(feed, { kind: "unknown" }), feed);
  assert.equal(visual(feed, null), feed);
});

test("本人の沈黙、抑止、失効、中断、発話を失敗として扱わない", () => {
  for (const [result, expected] of [
    [{ fired: true }, "発話"], [{ reason: "intentional-silence" }, "沈黙を選択"],
    [{ reason: "intuition-muted" }, "発話を抑止"], [{ reason: "intuition-stale" }, "失効"],
    [{ reason: "turn-interrupted" }, "応答を中断"], [{ reason: "killed-inflight" }, "中断"]
  ]) {
    const [row] = visual(emptyFeed(), { kind: "completed", venue: "discord", startTick: 43, ...result }).rows;
    assert.ok(row.text.includes(expected));
    assert.match(row.text, /Discord ・ 起点 #43/);
    assert.equal(row.failure, undefined);
  }
});

test("観測・応答・再生の失敗を区別し、表示とコピーの対象は固定文言だけにする", () => {
  for (const [result, expected] of [
    [{ kind: "failed" }, "観測に失敗"], [{ reason: "empty-reply" }, "応答が空"],
    [{ reason: "error" }, "応答に失敗"], [{ reason: "PRIVATE" }, "応答に失敗"],
    [{ reason: "speech-playback-failed" }, "再生に失敗"]
  ]) {
    const [row] = visual(emptyFeed(), {
      kind: "completed", venue: "PRIVATE", message: "PRIVATE", atMs: "PRIVATE", startTick: "PRIVATE",
      title: "PRIVATE", jpegBase64: "PRIVATE", replyText: "PRIVATE", ...result
    }).rows;
    assert.match(row.failure, /直感/);
    assert.ok(row.safeCause.includes(expected));
    assert.equal(row.atMs, 90000);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
  }
});

test("再開通知なしで観測が回復・再失敗したときも、両方の発生日時をエラー履歴に残す", () => {
  // visual-experience の観測では正常なフレーム自体はイベントにならない。
  const events = [
    { kind: "failed", atMs: 1_000_000 },
    { kind: "failed", atMs: 1_002_100 },
    { kind: "reset", atMs: 1_002_100, keepExperience: true }
  ];
  for (const venue of ["stream", "discord"]) {
    const feed = events.reduce((f, e) => feedAfterSseEvent(f, "visualIntuition", { venue, ...e }, e.atMs), emptyFeed());
    const failures = feed.rows.filter(row => row.failure);
    assert.deepEqual(failures.map(row => row.atMs), [1_000_000, 1_002_100]);
    assert.notEqual(failures[0].id, failures[1].id);
    assert.match(feed.rows.at(-1).text, /観測を中断/);
  }
});
