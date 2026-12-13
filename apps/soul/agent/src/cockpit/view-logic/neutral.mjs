// @ts-check
// 注意と参加は独立。耳が稼働していても、必ずしも会話の聞き手ではない。
const attention = { game: "ゲーム画面", partner: "相方", viewers: "視聴者", none: "指定なし" };
const focus = { focused: "集中", normal: "通常", relaxed: "リラックス" };
const participation = { listening: "聞き手", speaking: "話し手", neither: "待機" };
const delivery = {
  accepted: "受理済み", pending: "確認中", undelivered: "未確認",
  unsupported: "非対応", rejected: "拒否", bodyless: "体なし"
};
const events = { decision: "文脈判定", state: "状態", delivery: "送達", gesture: "仕草開始", clear: "解除" };

/** @param {Record<string, string>} labels @param {unknown} key */
function label(labels, key) {
  return typeof key === "string" && Object.hasOwn(labels, key) ? labels[key] : null;
}

/** @param {any} neutral 受理は状態通知への応答。実際に仕草が始まったかはログで確認する。 */
export function neutralView(neutral) {
  const context = neutral?.context;
  const target = label(attention, context?.attention);
  const level = label(focus, context?.focus);
  const role = label(participation, context?.participation);
  if (!target || !level || !role) return null;
  return { target, level, role, receipt: label(delivery, neutral.delivery) ?? delivery.undelivered };
}

/** @param {any} diagnostic 判定結果・送達と、Player が通知した仕草の開始を別々に記録する。 */
export function neutralLogView(diagnostic) {
  const whoText = label(events, diagnostic?.event);
  if (!whoText || typeof diagnostic.message !== "string" || !diagnostic.message.trim()) return null;
  return { whoText, markerText: "·", text: diagnostic.message };
}
