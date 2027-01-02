import { html, useState, useLayoutEffect } from "../../vendor/htm.preact.standalone.mjs";

// Only these labels cross the boundary into history, the live region and clipboard.
export const notificationOperations = Object.freeze({
  settings: "設定の変更", chatConnect: "YouTube 接続", chatDisconnect: "YouTube 切断",
  chatSource: "接続先の保存", chatDiagnostic: "チャット取得", streamStart: "配信開始",
  streamStop: "配信終了", discordCatalog: "Discord 一覧の取得", discordPrep: "Discord 設定の保存",
  discordJoin: "VC 参加", discordMove: "VC 移動", discordLeave: "VC 退出", discordChat: "チャット選択",
  windows: "窓の一覧取得", visionTarget: "窓の適用", visionHistory: "画面履歴の保存",
  visualIntuition: "画面の直感の保存", screenOcr: "画面の文字起こし", windowAudio: "窓の音の保存", directAudio: "直接入力の保存",
  voiceIntuition: "声の直感の保存", screenGaze: "画面への視線の保存", longTermIntuition: "長期的直観の保存",
  audioDevice: "音声デバイス選択", channel: "チャンネル設定", stt: "文字起こし設定",
  roleSelect: "ロール切替", roleCreate: "ロール作成", roleEdit: "ロール保存",
  instructionLoad: "性格の読込", instructionSave: "性格の保存", instructionReset: "性格のリセット",
  codexFast: "Fast 設定", compactThreshold: "圧縮設定", verbosity: "口数", selfFire: "自発設定",
  speakStart: "話し始め設定", commentBusy: "忙しい時のコメント", bargeIn: "かぶり設定", fire: "会話からの返事",
  fireVision: "画面を見て返事", memoryRecord: "今日の記録",
  memoryRestore: "短期記憶の復元", memoryCheckpoint: "短期記憶の途中保存",
  memoryFinal: "短期記憶の最終保存", memoryReset: "短期記憶のリセット"
});

const chatCauses = {
  notLive: "配信されていません", ended: "配信は終了しました", extractFailed: "チャット情報の抽出失敗",
  network: "通信エラー", internalError: "内部エラー"
};
const fireCauses = {
  "fire not available": "返事の機能を利用できません", "empty-window": "対象の会話がありません",
  "ears-not-running": "聞き取りが動作していません", killed: "停止中です",
  disposed: "処理は終了しています", "killed-inflight": "返事の途中で停止しました",
  error: "返事の処理でエラーが発生しました", "empty-reply": "返事が空です",
  "turn-interrupted": "モデルが返事の途中で中断しました",
  "ng-blocked": "NG 判定で返事を止めました"
};
const causes = {
  ...chatCauses, request: "リクエスト失敗", timeout: "タイムアウト", unavailable: "利用できません",
  invalid: "入力が不正です", locked: "操作が制限されています", busy: "処理中です",
  "not-in-vc": "VC に参加していません", "stream-not-open": "場が開いていません",
  "vision-no-target": "対象の窓がありません", "vision-capture-failed": "画面の取得失敗",
  "chat not available": "チャットを利用できません",
  "chat source is required (stream URL / video ID / channel /live URL).": "接続先が必要です"
};

const issued = new WeakSet();
export function notificationCopyText(record) {
  if (!issued.has(record)) return "";
  return [new Date(record.atMs).toISOString(), record.label, record.cause].join(" / ");
}

function known(table, key) {
  return typeof key === "string" && Object.hasOwn(table, key);
}

function safeCause({ operation, code, status, attempt, delayMs }) {
  const parts = [];
  if ((operation === "fire" || operation === "fireVision") && known(fireCauses, code)) parts.push(fireCauses[code]);
  else if (known(causes, code)) parts.push(causes[code]);
  if (Number.isInteger(status) && status >= 400 && status <= 599) parts.push(`HTTP ${status}`);
  if (!parts.length) parts.push("原因の情報なし");
  if (Number.isSafeInteger(attempt) && attempt >= 0) parts.push(`試行 ${attempt} 回`);
  if (Number.isSafeInteger(delayMs) && delayMs >= 0) parts.push(`待ち時間 ${delayMs} ms`);
  return parts.join(" ・ ");
}

// One instance per App. Closing settings detaches the view only. Every failure
// keeps its own id, including retries in the same millisecond. Only the visible
// toast is coalesced. Never store a response, DOM node or return target here.
export function createSettingsNotifications({ durationMs = 6000, now = Date.now } = {}) {
  const listeners = new Set();
  const pauses = new Set();
  const diagnostics = new WeakMap();
  let state = Object.freeze({ records: Object.freeze([]), toast: null, selectedId: null });
  let timer, deadline, remaining, pending;

  function publish(change) {
    state = Object.freeze({ ...state, ...change });
    for (const listener of listeners) listener(state);
  }

  function schedule() {
    clearTimeout(timer);
    if (!state.toast || pauses.size) return;
    deadline = now() + remaining;
    timer = setTimeout(dismiss, remaining);
    timer.unref?.();
  }

  function dismiss() {
    const next = pending ?? null;
    pending = null;
    // With a pending toast the same controls stay mounted and may still have
    // focus. A removed control won't emit blur/leave, so release only then.
    if (!next) pauses.clear();
    remaining = durationMs;
    publish({ toast: next });
    schedule();
  }

  function pause(reason) {
    if (!state.toast || pauses.has(reason)) return;
    if (!pauses.size) {
      remaining = Math.max(0, deadline - now());
      clearTimeout(timer);
    }
    pauses.add(reason);
  }

  function resume(reason) {
    if (!pauses.delete(reason) || pauses.size) return;
    if (pending) dismiss();
    else schedule();
  }

  function report(input) {
    const operation = known(notificationOperations, input.operation) ? input.operation : "settings";
    const atMs = Number.isSafeInteger(input.atMs) && input.atMs >= 0 && input.atMs <= 8640000000000000
      ? input.atMs : now();
    const record = Object.freeze({
      id: `settings-error-${state.records.length + 1}`, atMs, operation,
      label: notificationOperations[operation], cause: safeCause(input)
    });
    issued.add(record);
    const records = Object.freeze([...state.records, record]);
    if (input.silent === true) {
      publish({ records });
      return record;
    }
    const previous = pending ?? state.toast;
    const same = previous?.operation === operation && previous.cause === record.cause;
    const toast = Object.freeze({ ...record, count: same ? previous.count + 1 : 1 });
    // Don't change the target under a pointer or keyboard user.
    if (pauses.size) {
      pending = toast;
      publish({ records });
    } else {
      remaining = durationMs;
      publish({ records, toast });
      schedule();
    }
    return record;
  }

  // Route these five SSE kinds here instead of also appending a ghost row.
  // A fresh payload represents a distinct event. POST and SSE have no shared id.
  function reportChatDiagnostic(data) {
    if (!known(chatCauses, data?.kind)) return null;
    if (diagnostics.has(data)) return diagnostics.get(data);
    const record = report({
      operation: "chatDiagnostic", code: data.kind, atMs: data.atMs,
      attempt: data.attempt, delayMs: data.delayMs, silent: true
    });
    diagnostics.set(data, record);
    return record;
  }

  function showDetails(id) {
    if (!state.records.some(record => record.id === id)) return false;
    if (id === state.toast?.id) dismiss();
    publish({ selectedId: id });
    return true;
  }

  return {
    report, reportChatDiagnostic, pause, resume, dismiss, showDetails,
    returnFromDetails: () => publish({ selectedId: null }),
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

export function useSettingsNotifications(notifications) {
  const [snapshot, setSnapshot] = useState(notifications.getSnapshot);
  useLayoutEffect(() => {
    setSnapshot(notifications.getSnapshot());
    return notifications.subscribe(setSnapshot);
  }, [notifications]);
  return snapshot;
}

const styles = `
.settings-notices { min-width:0; height:42px; flex:0 0 42px; display:grid; align-items:center }
.settings-notice { display:flex; align-items:center; gap:6px; min-width:0; padding:3px 6px;
  background:#352b2b; color:#ffd3bf; border-radius:6px; font-size:13px }
.settings-notice span { flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
.settings-notice button { flex:none; min-width:0; height:30px; padding:0 6px; font-size:13px;
  white-space:nowrap; color:#a1eee7; background:#1c3235; border:1px solid #407678; border-radius:5px }
.settings-notice button:focus-visible { outline:2px solid #a1eee7 }
/* 「会話」見出し横の余白。会話・操作列の大きさを変えない。 */
.glance-main { position:relative }
.glance-main > .settings-notices { position:absolute; top:0; left:60px; width:min(500px, 100vw - 68px) }
`;

export function SettingsNotifications({ notifications, onDetails, memoryOnly = false }) {
  const { toast: current } = useSettingsNotifications(notifications);
  const toast = !memoryOnly || ["memoryRestore", "memoryCheckpoint", "memoryFinal", "memoryReset"].includes(current?.operation)
    ? current : null;
  useLayoutEffect(() => () => {
    notifications.resume("hover");
    notifications.resume("focus");
  }, [notifications]);
  const summary = toast && `${toast.label}に失敗しました${toast.count > 1 ? `（${toast.count} 回）` : ""}`;
  return html`
    <div class="settings-notices" role="status" aria-live="polite" aria-atomic="true">
      <style>${styles}</style>
      ${toast && html`
        <div class="settings-notice"
          onMouseEnter=${() => notifications.pause("hover")}
          onMouseLeave=${() => notifications.resume("hover")}
          onfocusin=${() => notifications.pause("focus")}
          onfocusout=${event => {
            if (!event.currentTarget.contains(event.relatedTarget)) notifications.resume("focus");
          }}>
          <span title=${summary}>${summary}</span>
          <button type="button" onClick=${() => {
            if (notifications.showDetails(toast.id)) onDetails(toast.id);
          }}>詳細を見る</button>
          <button type="button" aria-label="通知を閉じる" onClick=${notifications.dismiss}>×</button>
        </div>
      `}
    </div>
  `;
}
