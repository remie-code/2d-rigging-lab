import assert from "node:assert/strict";
import test from "node:test";
import { neutralView } from "./view-logic/neutral.mjs";
import { emptyFeed, feedAfterSseEvent } from "./ui/rows.mjs";

const context = { attention: "game", focus: "focused", participation: "listening" };

test("注目先・集中度・会話は独立し、受理が確定した場合だけ受理済みとする", () => {
  for (const [delivery, receipt] of [
    ["accepted", "受理済み"], ["pending", "確認中"], ["rejected", "拒否"],
    ["unsupported", "非対応"], ["bodyless", "体なし"], ["undelivered", "未確認"],
    ["connected", "未確認"], [undefined, "未確認"], ["constructor", "未確認"]
  ]) {
    assert.deepEqual(neutralView({ context, delivery }), { target: "ゲーム画面", level: "集中", role: "聞き手", receipt });
  }
  assert.deepEqual(neutralView({ context: { attention: "none", focus: "relaxed", participation: "neither" } }),
    { target: "指定なし", level: "リラックス", role: "待機", receipt: "未確認" });
});

test("状態の消失、古いサーバー、不完全な三軸では受理表示を出さない", () => {
  for (const bad of [null, undefined, {}, { ...context, participation: "__proto__" }, { ...context, attention: ["game"] }]) {
    assert.equal(neutralView({ context: bad, delivery: "accepted" }), null);
  }
  assert.equal(neutralView(null), null);
  assert.equal(neutralView(undefined), null);
});

test("判断・送達・仕草開始の観測は発声中の行を取り除かず、未知のイベントを開始扱いしない", () => {
  let feed = feedAfterSseEvent(emptyFeed(), "vad", { type: "speechStart" }, 100);
  const append = (event, message) => feedAfterSseEvent(feed, "diagnostic", { type: "neutral", event, message }, 200);
  for (const [event, who, message] of [
    ["decision", "文脈判定", "ゲーム画面・集中"], ["state", "状態", "聞き手"],
    ["delivery", "送達", "受理済み"], ["gesture", "仕草開始", "glance"], ["clear", "解除", "場を終了"]
  ]) {
    feed = append(event, message);
    const row = feed.rows.at(-1);
    assert.deepEqual([row.kind, row.whoText, row.text], ["neutral-marker", who, message]);
  }
  assert.equal(feed.rows[0].kind, "speaking");
  assert.equal(feed.rows.length, 6);
  assert.equal(append("unknown", "glance"), feed);
  assert.equal(append("gesture", {}), feed);
});
