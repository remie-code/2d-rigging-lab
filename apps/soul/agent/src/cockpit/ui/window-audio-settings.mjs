// @ts-check

import { html, useState } from "../vendor/htm.preact.standalone.mjs";
import { windowAudioToggleView } from "../view-logic/window-audio.mjs";

/** @typedef {{ experience: "stream" | "discord"; enabled?: boolean; supported?: boolean | null;
 * targetTitle?: string | null; targetNotice?: string; saving?: boolean }} WindowAudioSettingsProps */

/** @param {WindowAudioSettingsProps & { error?: string; onSave: (enabled: boolean) => void }} props */
export function WindowAudioToggle({ experience, enabled, supported, targetTitle, targetNotice, saving, error, onSave }) {
  const id = `${experience}-window-audio-enabled`;
  const statusId = `${id}-status`;
  const view = windowAudioToggleView(enabled, supported, targetTitle, targetNotice);
  return html`
    <div class="drawer-row">
      <label for=${id}>見ている窓の音を聞く</label>
      <input id=${id} type="checkbox" checked=${view.checked} disabled=${saving || !view.available}
        aria-describedby=${statusId}
        onChange=${(/** @type {Event} */ event) => {
          const input = /** @type {HTMLInputElement} */ (event.currentTarget);
          const next = input.checked;
          input.checked = view.checked;
          onSave(next);
        }} />
      <span class="prep-toggle-state">${view.preferenceText}</span>
      <span class="drawer-hint" id=${statusId}>
        ${view.supportText ? html`<span class="drawer-hint">${view.supportText}</span>` : null}
        ${view.targetText ? html`<span class="drawer-hint">${view.targetText}</span>` : null}
        ${error ? html`<span class="err" role="alert">${error}</span>` : null}
      </span>
    </div>
  `;
}

/**
 * @param {WindowAudioSettingsProps & {
 *   save: (experience: "stream" | "discord", enabled: boolean) => Promise<void>
 * }} props
 */
export function WindowAudioSettings({ save, ...props }) {
  const [error, setError] = useState("");
  return html`<${WindowAudioToggle} ...${props} error=${error} onSave=${async (/** @type {boolean} */ enabled) => {
    setError("");
    try {
      await save(props.experience, enabled);
    } catch {
      setError("窓の音の設定を保存できません。");
    }
  }} />`;
}
