// @ts-check
import { html, useLayoutEffect, useState } from "../../vendor/htm.preact.standalone.mjs";
import { formatClock } from "../../view-logic/format-time.mjs";
import { memoryPlaceLabel, memoryRecordButtonView } from "../../view-logic/settings.mjs";

const memoryCss = `
.memory-data { display:grid; grid-template-columns:var(--label-width) minmax(0,1fr); gap:var(--row-gap); align-items:center; margin:18px 0 24px; }
.memory-data dt { font-weight:600; color:var(--fg-soft); }
.memory-data dd { margin:0; }
.memory-data code, .memory-data strong, .memory-data .single-line { display:block; overflow:auto; scrollbar-width:none; white-space:nowrap; }
.short-memory { border-bottom:1px solid var(--border); margin-bottom:20px; padding-bottom:16px; }
.short-memory p { color:var(--fg-soft); line-height:1.6; }
.short-memory .reset-target { overflow-wrap:anywhere; min-height:1.6em; }
.short-memory .reset-target strong { font-family:monospace; font-size:13px; }
@media(max-width:720px) {
  .short-memory .reset-target { min-height:4.8em; }
  .short-memory .reset-target strong { display:block; }
}
.short-memory-buttons { display:flex; justify-content:flex-end; gap:8px; }
.short-memory-buttons button { min-width:0; white-space:nowrap; }
.short-memory-buttons .btn-memory-reset { width:9em; }
.short-memory-buttons .btn-memory-confirm { color:var(--alert-text); }
@media(min-width:721px) {
  .memory-data { margin:10px 0 16px; row-gap:8px; }
  .short-memory { padding-bottom:12px; margin-bottom:14px; }
  .short-memory p { margin:6px 0; }
  .short-memory-reset { display:grid; grid-template-columns:minmax(0,1fr) 15em; align-items:center; }
  .short-memory-buttons { grid-column:2; grid-row:1 / 3; }
  .memory-actions { margin-top:12px; padding-top:10px; }
}
@media(min-width:721px) and (max-width:960px) { .short-memory .reset-target { min-height:3.2em; } }
.memory-data code { background:var(--bg); padding:9px; border-radius:6px; }
.memory-data time { font-variant-numeric:tabular-nums; font-weight:600; font-size:17px; margin-right:14px; }
.memory-info svg { background:color-mix(in srgb,var(--teal) 12%,transparent); border-radius:9px; width:38px; padding:8px; stroke:var(--teal); stroke-width:1.6; fill:none; }
.memory-info { display:grid; grid-template-columns:38px 1fr; align-items:center; gap:12px; padding:16px; line-height:1.8; border-radius:8px; background:var(--panel-raised); }
.memory-actions { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:20px; padding-top:14px; border-top:1px solid var(--border); color:var(--fg-soft); }
.memory-actions [aria-disabled="true"] { opacity:.6; cursor:default; }
.memory-actions .btn-memory-record { background:var(--teal); color:var(--bg); font-weight:600; }
@media(max-width:720px) { .memory-data { grid-template-columns:minmax(0,1fr); } }
`;

/** @param {any} entry */
function shortMemoryStatus(entry) {
  switch (entry?.status) {
    case "empty": return "未保存";
    case "restored": return "復元済み";
    case "saved": return "保存済み";
    case "failed":
      switch (entry.failure) {
        case "checkpoint": return "途中保存に失敗";
        case "final": return "最終保存に失敗";
        case "reset": return "リセットに失敗";
        case "save": return "一部欠落の可能性";
        case "corrupt": return "保存データが破損";
        case "read": return "読み込みに失敗";
        default: return "復元に失敗";
      }
    default: return "利用不可";
  }
}

/** @param {import("./shared.mjs").TabProps & { open: boolean }} props */
function ShortMemory({ open, activeCategory, settings, postJson, notifications }) {
  const memory = settings?.memory;
  const roleId = settings?.role?.id;
  const entry = roleId && memory?.shortTerm?.roleId === roleId && (memory.roleId == null || memory.roleId === roleId)
    ? memory.shortTerm : null;
  const saved = entry?.savedAtMs;
  const trigger = entry?.trigger === "checkpoint" ? "途中保存" : entry?.trigger === "final" ? "最終保存" : "—";
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const allowed = open && activeCategory === "memory" && settings?.stream?.phase === "closed" &&
    !!entry && ["saved", "restored", "failed"].includes(entry.status) && !memory.recording && !pending;
  // 場や対象が変わってから元へ戻っても、確認を引き継がない。
  useLayoutEffect(() => setConfirming(false), [allowed, roleId, saved, entry?.status]);
  async function reset() {
    if (!allowed || !confirming) return;
    setConfirming(false);
    setPending(true);
    try {
      // 成功後の状態は SSE で受け取る。遅れて届いた応答で選択中のロールを戻さない。
      const { ok, j, status } = await postJson("/api/short-term-memory/reset", { roleId, confirmed: true });
      if (!ok || !j?.ok) notifications?.report({ operation: "memoryReset", status });
    } catch {
      notifications?.report({ operation: "memoryReset", code: "network" });
    } finally {
      setPending(false);
    }
  }
  return html`
    <div class="short-memory">
      <h3>短期記憶</h3>
      <dl class="memory-data">
        <dt>状態</dt><dd aria-live="polite">${shortMemoryStatus(entry)}</dd>
        <dt>最終保存日時</dt><dd class="single-line">${typeof saved === "number" ? new Date(saved).toLocaleString("ja-JP") : "—"}</dd>
        <dt>保存の契機</dt><dd>${trigger}</dd>
      </dl>
      <p>場を閉じている間に、このロールの短期記憶だけを消せます。日記と他のロールの記憶は残ります。</p>
      <div class="short-memory-reset">
        <p class="reset-target">対象ロール ID　<strong>${roleId || "不明"}</strong></p>
        <p aria-live="polite">${confirming ? "短期記憶を消しますか？" : "リセットは取り消せません。"}</p>
        <div class="short-memory-buttons">
          ${confirming && html`<button type="button" class="btn-memory-confirm" onClick=${reset}>消す</button>`}
          <button class="btn-memory-reset" type="button" disabled=${!allowed} onClick=${() => setConfirming(!confirming)}>
            ${confirming ? "キャンセル" : "リセット"}
          </button>
        </div>
      </div>
    </div>
  `;
}

/** @param {import("./shared.mjs").TabProps & { open: boolean }} props */
export function MemoryTab(props) {
  const { activeCategory, settings, postJson, applySnapshot, notifications } = props;
  const memory = settings?.memory;
  const available = !!memory && memory.available !== false;
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState({ role: "", stamp: null, text: "" });
  const recordBusy = pending || memory?.recording === true || !available;
  const recordView = memoryRecordButtonView(settings && settings.stream, !available);
  const stamp = memory?.lastRecordAtMs;
  const same = result.role === memory?.roleId && result.stamp === stamp;
  const status = !available ? "利用不可" : recordBusy ? "記録中…" :
    (same && result.text) || (typeof stamp === "number" ? "記録済み" : "未記録");

  const onMemoryRecord = async () => {
    if (recordView.disabled || recordBusy) return;
    setPending(true);
    const role = memory.roleId;
    try {
      const { ok, j, status } = await postJson("/api/memory-record", {});
      if (!ok) {
        notifications?.report({ operation: "memoryRecord", status, code: j?.error });
        setResult({ role, stamp, text: "記録に失敗しました" });
        return;
      }
      // 転写に変化がなくスキップした場合も、書き出しに失敗した場合も 200 になり得る。
      setResult({ role, stamp, text: "新しい記録は確認できませんでした" });
      applySnapshot(j);
    } catch {
      notifications?.report({ operation: "memoryRecord", code: "network" });
      setResult({ role, stamp, text: "記録に失敗しました" });
    } finally {
      setPending(false);
    }
  };

  return html`
    <div id="cockpit-settings-panel-memory" class="drawer-section" data-settings-category="memory" role="tabpanel" aria-labelledby="cockpit-settings-tab-memory" hidden=${activeCategory !== "memory"}>
      <style>${memoryCss}</style>
      <h3>記録するロール</h3>
      <dl class="memory-data">
        <dt>ロール</dt><dd><strong title=${memory?.roleName}>${memory?.roleName?.trim() || memory?.roleId || "不明"}</strong></dd>
        <dt>記憶の保存先</dt><dd><code title=${memory?.dir}>${memory?.dir || "不明"}</code></dd>
      </dl>
      <${ShortMemory} ...${props} />
      <h3>今回の記録</h3>
      <dl class="memory-data">
        <dt>最後の書き出し</dt>
        <dd><time>${typeof stamp === "number" ? formatClock(stamp) : "—"}</time><span role="status">${status}</span></dd>
      </dl>
      <div class="memory-info">
        <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>
        <div>
        ${memory?.available === false ? html`<span>${memoryPlaceLabel(settings && settings.memory)}</span>` :
          html`場を閉じるときに、今回の会話を記録します。<br/>途中でここまでのやり取りを残すには「今日を記録」を押してください。`}</div>
      </div>
      <div class="memory-actions">
        <span>場を開いている間に使えます。</span>
        <button class="btn-memory-record" type="button" disabled=${recordView.disabled} onClick=${onMemoryRecord} aria-disabled=${recordBusy || recordView.disabled}>
          今日を記録
        </button>
      </div>
    </div>
  `;
}
