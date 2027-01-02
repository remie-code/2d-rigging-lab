// @ts-check
import { html, useState } from "../../vendor/htm.preact.standalone.mjs";
import { longTermIntuitionStatusText, thresholdText, validLongTermPreference } from "../../view-logic/long-term-intuition.mjs";

/** @typedef {{ venue: "stream" | "discord", settings: any, saving: boolean,
 * onSave: ReturnType<typeof import("./preparation.mjs").usePreparation>["saveLongTermIntuition"] }} LongTermProps */

/** @param {LongTermProps} props */
export function LongTermIntuitionToggle({ venue, settings, saving, onSave }) {
  const saved = settings?.longTermIntuition?.[venue];
  const status = settings?.longTermIntuitionStatus?.[venue];
  const known = validLongTermPreference(saved);
  const id = venue + "-long-term-intuition";
  return html`
    <div class="drawer-row">
      <label for=${id + "-enabled"}>長期的直観</label>
      <input id=${id + "-enabled"} type="checkbox" checked=${known && saved.enabled} disabled=${!known || saving}
        aria-describedby=${id + "-hint " + id + "-status"}
        onChange=${(/** @type {any} */ event) => {
          const input = event.currentTarget;
          const enabled = input.checked;
          input.checked = saved.enabled;
          onSave(venue, { enabled });
        }} />
      <span class="prep-toggle-state">${known ? saved.enabled ? "ON" : "OFF" : "設定を確認中"}</span>
      <span class="intuition-status" id=${id + "-status"} role="status"
        data-state=${status?.state === "failed" ? "failed" : status?.state === "degraded" ? "degraded" : null}>
        ${longTermIntuitionStatusText(status, venue)}
      </span>
    </div>
    <div class="drawer-note">
      <span class="drawer-hint" id=${id + "-hint"}>直近8発言が120秒未満に収まると、日記の連続6文と照合します。記憶が使えるときは OFF でも本人から検索できます。</span>
    </div>
  `;
}

/** @param {LongTermProps & { label?: string }} props */
export function LongTermIntuitionThreshold({ venue, settings, saving, onSave, label = "感度（発生の閾値）" }) {
  const saved = settings?.longTermIntuition?.[venue];
  const known = validLongTermPreference(saved);
  const id = venue + "-long-term-intuition";
  // 編集中に届く稼働通知は入力を消さない。保存成功後は最新の版に追従する。
  const [draft, setDraft] = useState(/** @type {string | null} */ (null));
  const value = draft ?? (known ? thresholdText(saved.threshold) : "");
  const valid = value !== "" && Number(value) >= 0 && Number(value) <= 1;
  const changed = known && Number(value) !== saved.threshold;
  const canSave = valid && changed && !saving;
  return html`
    <form class="drawer-row intuition-threshold" onSubmit=${async (/** @type {Event} */ event) => {
      event.preventDefault();
      if (canSave && await onSave(venue, { threshold: Number(value) })) setDraft(null);
    }}>
      <label for=${id + "-threshold"}>${label}</label>
      <input id=${id + "-threshold"} type="number" min="0" max="1" step="any" required
        value=${value} disabled=${!known || saving} aria-invalid=${known && !valid}
        aria-describedby=${id + "-range " + id + "-saved"}
        onInput=${(/** @type {any} */ event) => setDraft(event.currentTarget.value)} />
      <button type="submit" disabled=${!canSave}>保存</button>
      <span id=${id + "-saved"} class="drawer-hint" role="status">
        ${!known ? "" : !valid ? "0〜1 で入力" : changed ? "未保存" : "保存済み"}
      </span>
      <span class="drawer-hint" id=${id + "-range"}>0〜1。低いほど敏感になります。</span>
    </form>
  `;
}
