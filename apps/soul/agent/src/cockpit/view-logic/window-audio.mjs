// @ts-check

/**
 * @param {boolean | undefined} enabled
 * @param {boolean | null | undefined} supported
 * @param {string | null | undefined} targetTitle
 * @param {string} [targetNotice]
 */
export function windowAudioToggleView(enabled, supported, targetTitle, targetNotice) {
  const checked = enabled === true;
  const preferenceText = typeof enabled === "boolean" ? (checked ? "ON" : "OFF") : "設定を確認中";
  const supportText = supported === true ? "" : supported === false
    ? "現在のモデルでは聞けません。対応モデルは GPT-6.3 Astra です。"
    : "モデルが対応しているか確認できません。対応モデルは GPT-6.3 Astra です。";
  return {
    checked,
    available: typeof enabled === "boolean",
    preferenceText,
    supportText,
    targetText: targetNotice || (targetTitle?.trim() ? "" : "見る窓が未選択です。窓を選ぶまで音は取得されません。")
  };
}
