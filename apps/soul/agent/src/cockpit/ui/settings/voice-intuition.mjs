// @ts-check
import { html, useLayoutEffect, useRef } from "../../vendor/htm.preact.standalone.mjs";
import { validVoiceLevel, voiceLevelOptions } from "../../view-logic/voice-intuition.mjs";
import { SettingsSelect } from "./select.mjs";

/** @param {{ venue: "stream" | "discord", settings: any, saving: boolean,
 * onSave: ReturnType<typeof import("./preparation.mjs").usePreparation>["saveVoiceIntuition"] }} props */
export function VoiceIntuitionSettings({ venue, settings, saving, onSave }) {
  const level = settings?.voiceIntuition?.[venue];
  const status = settings?.voiceIntuitionStatus;
  const known = validVoiceLevel(level);
  const id = venue + "-voice-intuition-level";
  // 保存中の disabled で外れたフォーカスを戻し、続けてキーで選べるようにする。
  const changed = useRef(/** @type {HTMLSelectElement | null} */ (null));
  useLayoutEffect(() => {
    if (saving || !changed.current) return;
    if (document.activeElement === document.body) changed.current.focus({ preventScroll: true });
    changed.current = null;
  }, [saving]);
  return html`
    <div class="drawer-row">
      <label for=${id}>声の直感</label>
      <${SettingsSelect} id=${id} className="drawer-select voice-level-select"
        options=${known ? voiceLevelOptions : [{ value: "", label: "確認中" }]}
        value=${known ? level : ""} disabled=${!known || saving}
        describedBy=${id + "-hint " + id + "-status"}
        onChange=${(/** @type {any} */ event) => {
          const select = event.currentTarget;
          const next = select.value;
          select.value = level;
          changed.current = select;
          onSave(venue, next);
        }} />
      <span class="voice-level-hint">
        <span class="drawer-hint" id=${id + "-hint"}>
          ${level !== "off" && status?.connected === false ? "今は気づいた記録だけを取ります。" : "いつもと違う声に気づくと、続きを聞いてから考えます。"}
        </span>
        <span class="intuition-status" id=${id + "-status"} role="status">
          ${level !== "off" && status?.state === "learning" ? "いつもの声を覚えています" : ""}
        </span>
      </span>
    </div>
  `;
}
