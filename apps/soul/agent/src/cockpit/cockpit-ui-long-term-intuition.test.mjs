import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsFromSnapshot, mergeSettingsSnapshot, mergeStreamPrepSnapshot } from "./ui/app.mjs";
import { emptyFeed, feedAfterSseEvent } from "./ui/rows.mjs";
import { emptyGlance, glanceAfterSseEvent } from "./view-logic/glance-timeline.mjs";
import { longTermIntuitionStatusText, thresholdText, validLongTermPreference } from "./view-logic/long-term-intuition.mjs";

test("長期的直観の設定と状態の版は共通。遅れた保存応答は起動完了を巻き戻さない", () => {
  const post = {
    longTermIntuition: { stream: { enabled: true, threshold: 0.925 }, discord: { enabled: false, threshold: 0 } },
    longTermIntuitionStatus: { stream: { state: "preparing" }, discord: { state: "stopped", reason: "disabled" } },
    longTermIntuitionRevision: 11
  };
  const other = settingsFromSnapshot({
    streamPrep: { ocrEnabled: false }, streamPrepRevision: 12,
    visualIntuition: { stream: false, discord: true }, visualIntuitionRevision: 10
  });
  const saved = mergeStreamPrepSnapshot(other, post);
  assert.deepEqual(saved, { ...other, ...post });
  const ready = settingsFromSnapshot({
    ...saved, longTermIntuitionRevision: 12,
    longTermIntuitionStatus: { ...post.longTermIntuitionStatus, stream: { state: "ready", device: "cuda" } }
  });
  assert.deepEqual(mergeSettingsSnapshot(saved, ready), ready);
  assert.deepEqual(mergeStreamPrepSnapshot(ready, post), ready);
  assert.deepEqual(mergeSettingsSnapshot(ready, saved), ready);
  assert.deepEqual(mergeSettingsSnapshot(ready, other), ready);
  const changed = mergeStreamPrepSnapshot(ready, { visualIntuition: { stream: true, discord: true }, visualIntuitionRevision: 11 });
  assert.equal(changed.longTermIntuitionStatus, ready.longTermIntuitionStatus);
  assert.equal(changed.visualIntuition.stream, true);
});

test("閾値は 0 と 1 を含み、初期表示の桁に丸めずに編集できる", () => {
  assert.equal(thresholdText(0.7), "0.70");
  assert.equal(thresholdText(0.9), "0.90");
  for (const threshold of [0, 1, 0.925, 0.911110023, 1e-8]) {
    assert.equal(Number(thresholdText(threshold)), threshold);
    assert.equal(validLongTermPreference({ enabled: false, threshold }), true);
  }
  for (const threshold of [-0.1, 1.1, NaN, Infinity, "0.925", null]) {
    assert.equal(validLongTermPreference({ enabled: false, threshold }), false);
  }
  assert.equal(validLongTermPreference({ enabled: "true", threshold: 0.9 }), false);
});

test("稼働状態は設定 ON と独立。準備中、稼働、CPU 代替、停止、故障を区別する", () => {
  for (const [status, expected] of [
    [{ state: "preparing" }, "準備中"], [{ state: "ready", device: "cuda" }, "稼働中（GPU）"],
    [{ state: "degraded", device: "cpu" }, "稼働中（CPU 代替）"],
    [{ state: "stopped", reason: "disabled" }, "停止（設定 OFF）"],
    [{ state: "stopped", reason: "memory-unavailable" }, "停止（記憶を利用できません）"],
    [{ state: "failed", reason: "index-failed" }, "故障（索引の更新に失敗）"],
    [{ state: "failed", reason: "PRIVATE" }, "故障"], [undefined, "状態を確認中"]
  ]) assert.equal(longTermIntuitionStatusText(status), expected);
  const disconnected = { state: "stopped", reason: "venue-closed" };
  assert.equal(longTermIntuitionStatusText(disconnected, "stream"), "停止（場が閉じています）");
  assert.match(longTermIntuitionStatusText(disconnected, "discord"), /VC 未接続/);
  assert.match(add(emptyFeed(), { kind: "status", venue: "discord", ...disconnected }).rows[0].text, /VC 未接続/);
});

const add = (feed, data) => feedAfterSseEvent(feed, "longTermIntuition", data, 1000);

test("候補、発生しなかった理由、受領前の保留と破棄、本人の受領、検索、発声をログで区別する", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "vad", { type: "speechStart" }, 0);
  const glance = emptyGlance();
  for (const [event, expected] of [
    [{ kind: "observation", reason: "insufficient-input" }, "発言が不足"],
    [{ kind: "observation", reason: "insufficient-input", count: 7 }, "会話待ち（発言が不足） ・ 7/8 発言"],
    [{ kind: "observation", count: 8 }, "照合開始 ・ 8/8 発言"],
    [{ kind: "candidate", rank: 1, similarity: 0.53, score: 0.4 }, "候補 #1 ・ 類似度 0.530 ・ スコア 0.400"],
    [{ kind: "skipped", reason: "below-threshold", threshold: 0.925 }, "発生なし（閾値未満） ・ 閾値 0.925"],
    [{ kind: "skipped", reason: "self-loop" }, "本人の発言による循環"],
    [{ kind: "occurred", occurrenceId: 7 }, "直観 #7 ・ 直観が発生"],
    [{ kind: "pending", reason: "busy" }, "保留"],
    [{ kind: "discarded", reason: "expired" }, "破棄（期限切れ）"],
    [{ kind: "received", mode: "standalone" }, "本人が一節を受領（単独）"],
    [{ kind: "received", mode: "merged" }, "本人が一節を受領（合流）"],
    [{ kind: "recall", phase: "requested", requestId: 0 }, "検索 #0 ・ 検索を依頼"],
    [{ kind: "recall", phase: "started" }, "検索開始"],
    [{ kind: "recall", phase: "found" }, "検索結果あり"],
    [{ kind: "recall", phase: "not-found" }, "検索結果なし"],
    [{ kind: "recall", phase: "deferred", silent: true }, "受け渡しを予約"],
    [{ kind: "recall", phase: "received", fireId: 4 }, "応答 #4 ・ 本人が検索結果を受領"],
    [{ kind: "speech", phase: "silent" }, "発声なし（沈黙）"],
    [{ kind: "speech", phase: "muted" }, "発声なし（抑止）"],
    [{ kind: "speech", phase: "spoken" }, "発声あり"],
    [{ kind: "speech", phase: "interrupted" }, "応答を中断"]
  ]) {
    const data = { venue: "discord", generation: 0, atMs: 90, ...event };
    assert.equal(glanceAfterSseEvent(glance, "longTermIntuition", data, 1000), glance);
    feed = add(feed, data);
    const row = feed.rows.at(-1);
    assert.equal(row.kind, "intuition-marker");
    assert.equal(row.atMs, 90);
    assert.equal(row.failure, undefined);
    assert.match(row.text, /Discord ・ 世代 #0/);
    assert.ok(row.text.includes(expected), row.text);
  }
  assert.equal(feed.rows[0].kind, "speaking");
  for (const invalid of [null, { kind: "PRIVATE" }, { kind: "speech", phase: "PRIVATE" }]) {
    assert.equal(add(feed, invalid), feed);
  }
});

test("エラー履歴とコピーには定型文と数値だけが残り、依頼・本文・例外や不正な番号が混入しない", () => {
  for (const [event, expected] of [
    [{ kind: "index", state: "failed", reason: "index-failed" }, "索引の更新に失敗"],
    [{ kind: "worker", state: "failed", reason: "worker-timeout" }, "タイムアウト"],
    [{ kind: "discarded", reason: "failed" }, "処理に失敗"],
    [{ kind: "recall", phase: "failed" }, "検索に失敗"],
    [{ kind: "speech", phase: "failed" }, "応答に失敗"],
    [{ kind: "speech", phase: "empty-reply" }, "応答が空"]
  ]) {
    const [row] = add(emptyFeed(), {
      venue: "stream", atMs: Infinity, message: "PRIVATE", request: "PRIVATE", excerpt: "PRIVATE",
      result: "PRIVATE", reason: "PRIVATE", roleId: "PRIVATE", generation: "PRIVATE", seq: "PRIVATE",
      requestId: "PRIVATE", fireId: "PRIVATE", threshold: "PRIVATE", score: "PRIVATE", ...event
    }).rows;
    assert.match(row.failure, /長期的直観/);
    assert.ok(row.safeCause.includes(expected));
    assert.match(row.text, /配信/);
    assert.equal(row.atMs, 1000);
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE/);
  }
});
