// @ts-check
import { html, useState } from "../../vendor/htm.preact.standalone.mjs";
import { formatClock } from "../../view-logic/format-time.mjs";
import { memoryPlaceLabel, memoryRecordButtonView } from "../../view-logic/settings.mjs";

const memoryCss = `
.memory-data { display:grid; grid-template-columns:var(--label-width) minmax(0,1fr); gap:var(--row-gap); align-items:center; margin:18px 0 24px; }
.memory-data dt { font-weight:600; color:var(--fg-soft); }
.memory-data dd { margin:0; }
.memory-data code, .memory-data strong { display:block; overflow:auto; white-space:nowrap; }
.memory-data code { background:var(--bg); padding:9px; border-radius:6px; }
.memory-data time { font-variant-numeric:tabular-nums; font-weight:600; font-size:17px; margin-right:14px; }
.memory-info svg { background:color-mix(in srgb,var(--teal) 12%,transparent); border-radius:9px; width:38px; padding:8px; stroke:var(--teal); stroke-width:1.6; fill:none; }
.memory-info { display:grid; grid-template-columns:38px 1fr; align-items:center; gap:12px; padding:16px; line-height:1.8; border-radius:8px; background:var(--panel-raised); }
.memory-actions { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:20px; padding-top:14px; border-top:1px solid var(--border); color:var(--fg-soft); }
.memory-actions [aria-disabled="true"] { opacity:.6; cursor:default; }
.memory-actions .btn-memory-record { background:var(--teal); color:var(--bg); font-weight:600; }
@media(max-width:720px) { .memory-data { grid-template-columns:minmax(0,1fr); } }
`;

/** @param {import("./shared.mjs").TabProps} props */
export function MemoryTab({ activeCategory, settings, postJson, applySnapshot, notifications }) {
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
        <dt>ロール</dt><dd><strong>${memory?.roleName?.trim() || memory?.roleId || "不明"}</strong></dd>
        <dt>記憶の保存先</dt><dd><code>${memory?.dir || "不明"}</code></dd>
      </dl>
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
