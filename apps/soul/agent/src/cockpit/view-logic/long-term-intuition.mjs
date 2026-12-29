// @ts-check
// 画面・エラー詳細・コピーには定型文と数値だけを渡す。検索の依頼文や例外は引用しない。
const reasons = new Map(Object.entries({
  disabled: "設定 OFF", "venue-closed": "場が閉じています", killed: "キル中",
  "memory-unavailable": "記憶を利用できません", "gpu-unavailable": "GPU を利用できません",
  "worker-unavailable": "照合処理に接続できません", "worker-timeout": "照合がタイムアウト",
  "model-unavailable": "モデルを利用できません", "invalid-input": "入力が不正",
  "index-failed": "索引の更新に失敗", "index-rebuilt": "索引を再作成", "stale-source": "原文を変更",
  "insufficient-input": "発言が不足", "no-candidates": "候補なし", "zero-variance": "候補に差なし",
  "below-threshold": "閾値未満", habituation: "慣れ", interval: "間隔不足", duplicate: "重複",
  "self-loop": "本人の発言による循環", expired: "期限切れ", "venue-changed": "場の変更",
  "role-changed": "ロールの変更", interrupted: "中断", failed: "処理に失敗"
}));

/** @param {any} status @param {string} [venue] */
export function longTermIntuitionStatusText(status, venue = status?.venue) {
  const reason = venue === "discord" && status?.reason === "venue-closed"
    ? "場が閉じているか VC 未接続" : reasons.get(status?.reason);
  const detail = reason ? "（" + reason + "）" : "";
  switch (status?.state) {
    case "preparing": return "準備中";
    case "ready": return status.device === "cuda" ? "稼働中（GPU）" : status.device === "cpu" ? "稼働中（CPU）" : "稼働中";
    case "degraded": return "稼働中（CPU 代替）";
    case "stopped": return "停止" + detail;
    case "failed": return "故障" + detail;
    default: return "状態を確認中";
  }
}

const searches = new Map(Object.entries({
  requested: "検索を依頼", queued: "検索待ち", started: "検索開始", dropped: "検索依頼を破棄",
  found: "検索結果あり", "not-found": "検索結果なし", failed: "検索に失敗",
  avoided: "検索結果を次回に持ち越し", deferred: "検索結果の受け渡しを予約",
  received: "本人が検索結果を受領", discarded: "検索を破棄"
}));
const speech = new Map(Object.entries({
  spoken: "発声あり", silent: "発声なし（沈黙）", muted: "発声なし（抑止）",
  interrupted: "応答を中断", failed: "応答に失敗", "empty-reply": "応答が空"
}));

/** @param {number} value */
export function thresholdText(value) {
  if (!Number.isFinite(value) || value < 0 || value > 1) return "";
  return Number(value.toFixed(2)) === value ? value.toFixed(2) : String(value);
}

/** @param {string} label @param {number} value */
function id(label, value) {
  return Number.isSafeInteger(value) && value >= 0 ? label + " #" + value : "";
}

/** @param {any} value */
export function validLongTermPreference(value) {
  return typeof value?.enabled === "boolean" && thresholdText(value.threshold) !== "";
}

/** @param {any} event */
function stage(event) {
  const reason = reasons.get(event?.reason);
  const detail = reason ? "（" + reason + "）" : "";
  switch (event?.kind) {
    case "settings": return event.enabled === true ? "設定 ON" + detail : event.enabled === false ? "設定 OFF" : "";
    case "status": return longTermIntuitionStatusText(event);
    case "worker": return "照合処理 " + longTermIntuitionStatusText(event);
    case "index": return "日記の索引 " + longTermIntuitionStatusText(event);
    case "observation": {
      const label = event.reason === "insufficient-input" ? "会話待ち" + detail : "照合開始";
      return Number.isSafeInteger(event.count) && event.count >= 0 && event.count <= 8
        ? label + " ・ " + event.count + "/8 発言" : label;
    }
    case "candidate": return id("候補", event.rank) || "候補";
    case "skipped": return "発生なし" + detail;
    case "occurred": return "直観が発生";
    case "pending": return "応答中のため保留";
    case "received": return "本人が一節を受領" +
      (event.mode === "merged" ? "（合流）" : event.mode === "standalone" ? "（単独）" : "");
    case "discarded": return "破棄" + detail;
    case "recall": return searches.get(event.phase);
    case "speech": return speech.get(event.phase);
    default: return null;
  }
}

/** @param {any} event */
export function longTermIntuitionLogView(event) {
  const label = stage(event);
  if (!label) return null;
  const venue = event.venue === "stream" ? "配信" : event.venue === "discord" ? "Discord" : "";
  const threshold = thresholdText(event.threshold);
  const text = [
    venue, id("世代", event.generation), id("発言", event.seq), id("直観", event.occurrenceId),
    id("検索", event.requestId), id("応答", event.fireId), label,
    Number.isFinite(event.similarity) && "類似度 " + event.similarity.toFixed(3),
    Number.isFinite(event.score) && "スコア " + event.score.toFixed(3),
    threshold && "閾値 " + threshold,
    Number.isFinite(event.durationMs) && event.durationMs >= 0 && Math.round(event.durationMs) + " ms"
  ].filter(Boolean).join(" ・ ");
  const failed = event.state === "failed" || event.reason === "failed" ||
    event.phase === "failed" || event.phase === "empty-reply";
  return {
    whoText: "長期", markerText: "·", text,
    ...(failed && { failure: "長期的直観・" + label, safeCause: text })
  };
}
