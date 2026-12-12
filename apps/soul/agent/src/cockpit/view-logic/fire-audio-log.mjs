// @ts-check

const NO_AUDIO_TEXT = new Map([
  ["disabled", "設定がオフ"],
  ["unsupported-model", "モデルが音声入力に未対応"],
  ["not-available", "受音履歴を取得できなかった"],
  ["empty", "送る音声がなかった"],
  ["persistent-thread", "会話が永続スレッドを使用"],
  ["thread-persistence-unknown", "一時スレッドか確認できなかった"],
  ["preparation-failed", "音声を準備できなかった"],
  ["invalidated", "送信前に場・接続・設定が変わった"],
  ["unreported", "送信状況の通知がなかった"],
  ["inference-failed", "推論開始時にエラー"]
]);

const OUTCOME_TEXT = new Map([
  ["invalidated", "送信後に受音履歴が無効になった"],
  ["acknowledge-failed", "送信後に履歴の区切りを更新できなかった"],
  ["inference-failed", "送信後に推論が失敗"],
  ["unreported", "送信後に履歴の更新を確認できなかった"]
]);

/**
 * Project passive traces onto the public diagnostic wire format.
 * @param {any} trace
 */
export function fireAudioDiagnostic(trace) {
  const { event, status, fireId } = trace ?? {};
  if (!Number.isSafeInteger(fireId) || fireId <= 0) return null;
  if (event === "llm.audio.outcome" && OUTCOME_TEXT.has(status)) {
    return { type: "fireAudioOutcome", fireId, status };
  }
  if (event !== "llm.audio.input") return null;
  if (NO_AUDIO_TEXT.has(status)) return { type: "fireAudioInput", fireId, status };
  if (status !== "sent") return null;
  const { seconds, speakerCount, retentionLimited } = trace;
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isSafeInteger(speakerCount) || speakerCount < 0) return null;
  return { type: "fireAudioInput", fireId, status, seconds, speakerCount, retentionLimited: retentionLimited === true };
}

/** @param {any} diagnostic */
export function fireAudioLogText(diagnostic) {
  const { type, status, seconds, speakerCount, retentionLimited } = diagnostic ?? {};
  if (type === "fireAudioOutcome") return OUTCOME_TEXT.get(status) ?? null;
  if (type !== "fireAudioInput") return null;
  if (status === "sent" && Number.isFinite(seconds) && Number.isSafeInteger(speakerCount)) {
    const duration = seconds > 0 && seconds < 0.1 ? "0.1秒未満" : `${seconds.toFixed(1)}秒`;
    return `音声を送信（合計${duration}、${speakerCount}人${retentionLimited ? "、保持上限で一部省略" : ""}）`;
  }
  if (status === "unreported" || status === "inference-failed") return `音声の送信未確認（${NO_AUDIO_TEXT.get(status)}）`;
  const reason = NO_AUDIO_TEXT.get(status);
  return reason ? `音声未送信（${reason}）` : null;
}
