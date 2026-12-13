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

const WINDOW_NO_AUDIO_TEXT = new Map([
  ["target-missing", "対象の窓が見つからなかった"],
  ["capture-failed", "対象の窓の音を取得できなかった"]
]);

/** @param {unknown} status @param {boolean} windowAudio */
function noAudioReason(status, windowAudio) {
  if (typeof status !== "string") return null;
  return (windowAudio ? WINDOW_NO_AUDIO_TEXT.get(status) : null) ?? NO_AUDIO_TEXT.get(status) ?? null;
}

/**
 * Project passive traces onto the public diagnostic wire format.
 * @param {any} trace
 */
export function fireAudioDiagnostic(trace) {
  const { event, status, fireId, source } = trace ?? {};
  if (!Number.isSafeInteger(fireId) || fireId <= 0) return null;
  if (source !== undefined && source !== "people" && source !== "window") return null;
  const sourceField = source === undefined ? {} : { source };
  const windowAudio = source === "window";
  if (event === "llm.audio.outcome" && OUTCOME_TEXT.has(status)) {
    return { type: "fireAudioOutcome", fireId, status, ...sourceField };
  }
  if (event !== "llm.audio.input") return null;
  if (noAudioReason(status, windowAudio)) return { type: "fireAudioInput", fireId, status, ...sourceField };
  if (status !== "sent") return null;
  const { seconds, speakerCount, retentionLimited } = trace;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (!windowAudio && (!Number.isSafeInteger(speakerCount) || speakerCount < 0)) return null;
  return { type: "fireAudioInput", fireId, status, seconds, ...sourceField,
    ...(windowAudio ? {} : { speakerCount }), retentionLimited: retentionLimited === true };
}

/** @param {any} diagnostic */
export function fireAudioLogText(diagnostic) {
  const { type, status, seconds, speakerCount, retentionLimited, source } = diagnostic ?? {};
  if (source !== undefined && source !== "people" && source !== "window") return null;
  const windowAudio = source === "window";
  const label = windowAudio ? "窓の音" : "音声";
  if (type === "fireAudioOutcome") {
    const text = OUTCOME_TEXT.get(status);
    return text && windowAudio ? `窓の音：${text}` : text ?? null;
  }
  if (type !== "fireAudioInput") return null;
  if (status === "sent" && Number.isFinite(seconds) && (windowAudio || Number.isSafeInteger(speakerCount))) {
    const duration = seconds > 0 && seconds < 0.1 ? "0.1秒未満" : `${seconds.toFixed(1)}秒`;
    const speakers = windowAudio ? "" : `、${speakerCount}人`;
    return `${label}を送信（合計${duration}${speakers}${retentionLimited ? "、保持上限で一部省略" : ""}）`;
  }
  const reason = noAudioReason(status, windowAudio);
  if (status === "unreported" || status === "inference-failed") return `${label}の送信未確認（${reason}）`;
  return reason ? `${label}未送信（${reason}）` : null;
}
