// @ts-check
// このログに窓名、画像、応答本文、例外メッセージは残さない。
/** @param {any} event */
export function intuitionCompletion(event) {
  if (event.fired === true) return { text: "発話" };
  switch (event.reason) {
    case "intentional-silence": return { text: "沈黙を選択" };
    case "intuition-muted": return { text: "発話を抑止" };
    case "intuition-stale": return { text: "画像が失効したため中止" };
    case "killed":
    case "killed-inflight":
    case "disposed":
    case "barge-in": return { text: "中断" };
    case "turn-interrupted": return { text: "モデルが応答を中断" };
    case "ng-blocked": return { text: "NG 判定で発話を停止" };
    case "busy": return { text: "ほかの応答中のため見送り" };
    case "empty-reply": return { text: "応答が空です", failure: "直感の応答" };
    case "progressive-delivery-failed":
    case "speech-playback-failed": return { text: "再生に失敗", failure: "直感の発話" };
    case "ears-not-running": return { text: "聞き取りが停止中", failure: "直感の応答" };
    default: return { text: "応答に失敗", failure: "直感の応答" };
  }
}

/** @param {any} event @returns {{ text: string; failure?: string } | null} */
function stage(event) {
  switch (event?.kind) {
    case "started": return { text: "画面の変化に気づいた" };
    case "ready": return { text: "確定・思考を保留" };
    case "merged": return { text: "保留中の直感に統合" };
    case "suppressed": return { text: "慣れにより見送り" };
    case "unavailable": return { text: "画像が足りず見送り" };
    case "expired": return { text: "保留中の画像が失効" };
    case "reset": return { text: event.keepExperience ? "観測を中断・慣れは保持" : "観測と慣れをリセット" };
    case "failed": return { text: "画面の観測に失敗", failure: "直感の観測" };
    case "thinking": return { text: "単独で思考開始" };
    case "joined": return { text: "通常の応答に合流して思考開始" };
    case "response-wait": return { text: event.cause === "manual" ? "手動の応答が思考終了を待機" : "通常の応答が思考終了を待機" };
    case "human-wait": return { text: "人の発言から思考終了まで" };
    case "completed": return intuitionCompletion(event);
    default: return null;
  }
}

/** @param {any} event */
export function visualIntuitionLogView(event) {
  const entry = stage(event);
  if (!entry) return null;
  const venue = event.venue === "stream" ? "配信" : event.venue === "discord" ? "Discord" : "";
  const origin = Number.isSafeInteger(event.startTick) && event.startTick >= 0 ? "起点 #" + event.startTick : "";
  const wait = Number.isSafeInteger(event.waitMs) && event.waitMs >= 0
    ? (event.kind === "human-wait" ? "" : "待ち ") + event.waitMs + " ms" : "";
  const text = [venue, origin, entry.text, wait].filter(Boolean).join(" ・ ");
  return {
    whoText: "直感", markerText: "·", text,
    ...(entry.failure && { failure: entry.failure, safeCause: entry.text })
  };
}
