// @ts-check
import { html, useState, useEffect, useLayoutEffect, useMemo, useRef } from "../../vendor/htm.preact.standalone.mjs";
import { windowListView, restoreWindowChoice, savedDeviceSelection, directAudioToggleView } from "../../view-logic/settings.mjs";
import { isDiscordVenue } from "../../view-logic/discord.mjs";
import { validLongTermPreference } from "../../view-logic/long-term-intuition.mjs";
import { validVoiceLevel } from "../../view-logic/voice-intuition.mjs";

/**
 * @param {{ experience: "stream" | "discord"; enabled?: boolean; supported?: boolean | null;
 *           saving: boolean; error?: string; onSave: (enabled: boolean) => void }} props
 */
export function DirectAudioToggle({ experience, enabled, supported, saving, error, onSave }) {
  const id = `${experience}-direct-audio-enabled`;
  const statusId = `${id}-status`;
  const scopeId = `${id}-scope`;
  const view = directAudioToggleView(enabled, supported);
  const inDiscord = experience === "discord";
  return html`
    <div class="drawer-row">
      <label for=${id}>${inDiscord ? "参加者の声を直接入力" : "配信者の声を直接入力"}</label>
      <input id=${id} type="checkbox" checked=${view.checked} disabled=${saving || typeof enabled !== "boolean"}
        aria-describedby=${inDiscord ? `${statusId} ${scopeId}` : statusId}
        onChange=${(/** @type {any} */ event) => {
          const input = event.currentTarget;
          const next = input.checked;
          input.checked = view.checked;
          onSave(next);
        }} />
      <span class="prep-toggle-state">${typeof enabled === "boolean" ? view.checked ? "ON" : "OFF" : "設定を確認中"}</span>
      <span id=${statusId} class="drawer-hint" hidden=${supported === true}>${view.text}</span>
    </div>
    <div class="drawer-note">
      ${inDiscord ? html`<span id=${scopeId} class="drawer-hint">有効時は、自分を含む VC の参加者全員（チャッピー自身を除く）の声をモデルに送ります。</span>` : null}
      ${error ? html`<span class="err" role="alert">${error}</span>` : null}
    </div>
  `;
}

const screenOptions = {
  visualIntuition: {
    path: "visual-intuition", label: "画面の直感",
    hint: "指定した窓の変化に気づくと、自発発話が OFF でも黙って考えます。"
  },
  screenGaze: {
    path: "screen-gaze", label: "画面の変化に目を向ける",
    hint: "「画面の直感」が OFF でも、選んだ窓を観測して視線を動かします。"
  }
};

/** @typedef {keyof typeof screenOptions} ScreenOption */
/** @param {{ venue: "stream" | "discord"; option: ScreenOption; enabled?: boolean; saving: boolean;
 * onSave: (option: ScreenOption, venue: "stream" | "discord", enabled: boolean) => void }} props */
function ScreenToggle({ venue, option, enabled, saving, onSave }) {
  const { path, label, hint } = screenOptions[option];
  const id = venue + "-" + path + "-enabled";
  const known = typeof enabled === "boolean";
  return html`
    <div class="drawer-row">
      <label for=${id} title=${hint}>${label}</label>
      <input id=${id} type="checkbox" checked=${enabled === true} disabled=${!known || saving}
        aria-describedby=${id + "-hint"} title=${hint}
        onChange=${(/** @type {any} */ event) => {
          const input = event.currentTarget;
          const next = input.checked;
          input.checked = enabled;
          onSave(option, venue, next);
        }} />
      <span class="prep-toggle-state">${known ? enabled ? "ON" : "OFF" : "設定を確認中"}</span>
      <span class="drawer-hint" id=${id + "-hint"}>${hint}</span>
    </div>
  `;
}

/** @param {{ venue: "stream" | "discord"; settings: any; saving: boolean;
 * onSave: (option: ScreenOption, venue: "stream" | "discord", enabled: boolean) => void }} props */
export function ScreenOptions({ venue, settings, saving, onSave }) {
  return html`
    <div class="screen-options">
      <${ScreenToggle} venue=${venue} option="visualIntuition" enabled=${settings?.visualIntuition?.[venue]}
        saving=${saving} onSave=${onSave} />
      <${ScreenToggle} venue=${venue} option="screenGaze" enabled=${settings?.screenGaze?.[venue]}
        saving=${saving} onSave=${onSave} />
      <span class="drawer-hint screen-options-hint">直感が OFF でも、視線が ON なら選んだ窓を観測します。</span>
    </div>
  `;
}

const captureLabels = new Map([
  ["unset", "未設定"], ["waiting", "待機中"], ["capturing", "取得中"],
  ["minimized", "最小化中"], ["notFound", "対象なし"], ["ambiguous", "候補が複数"], ["failed", "取得失敗"]
]);

/** @param {{ state?: string; title?: string | null }} props */
export function WindowCaptureStatus({ state, title }) {
  const label = captureLabels.get(state ?? "") ?? (title?.trim() ? "待機中" : "未設定");
  return html`<span class="capture-status" data-state=${state}>${label}</span>`;
}

/** @param {import("./shared.mjs").PreparationProps} props */
export function usePreparation({ settings, doFetch, postJson, saveStreamPrep, notifications }) {
  /** @param {string} operation @param {any} [failure] */
  const report = (operation, failure) => {
    const reason = failure?.j?.error;
    const code = reason === "chat not available" || reason === "chat source is required (stream URL / video ID / channel /live URL)."
      ? reason : failure?.j?.code ?? failure?.code;
    notifications?.report({ operation, status: failure?.status, code });
  };
  // 処理中もボタンのフォーカスを保つ。再描画前の連打も同じ要求として扱う。
  const inFlight = useRef(new Set());
  const [pending, setPending] = useState(new Set());
  /** @param {string} key @param {() => Promise<unknown>} request */
  const runOnce = async (key, request) => {
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setPending(new Set(inFlight.current));
    try {
      await request();
    } finally {
      inFlight.current.delete(key);
      setPending(new Set(inFlight.current));
    }
  };
  // ── 配信の準備: ゲームの窓（保存した窓を選んだ状態で出す・選び直したら上書きしない）──
  const [listedWindows, setWinOptions] = useState(/** @type {Array<{value:string;label:string}>} */ ([]));
  const [winSelected, setWinSelected] = useState("");
  const winEditedRef = useRef(false);

  /** ウインドウ一覧の取得（選択は下の effect が保存した窓へ合わせる）。 */
  const loadWindows = () => runOnce("windows", () =>
    doFetch("/api/windows")
      .then(readPreparationResponse)
      .then((/** @type {any} */ j) => {
        const view = windowListView(j);
        if (view.errorText) {
          report("windows");
          return;
        }
        setWinOptions(view.options);
      })
      .catch((/** @type {unknown} */ e) => report("windows", e)));

  const savedWindow = settings && settings.visionTarget ? settings.visionTarget.title ?? null : null;
  const savedSelection = settings?.visionTarget?.selection;
  const { options: winOptions, value: savedValue } = useMemo(() =>
    restoreWindowChoice(listedWindows, savedWindow, savedSelection), [listedWindows, savedWindow, savedSelection]);
  useLayoutEffect(() => {
    setWinSelected((/** @type {string} */ current) => savedDeviceSelection(winOptions, savedValue, current, winEditedRef.current));
  }, [winOptions, savedValue]);
  const streamPrep = settings?.streamPrep;
  /** @param {ScreenOption} option @param {"stream" | "discord"} venue @param {boolean} enabled */
  const saveScreenOption = (option, venue, enabled) =>
    saveStreamPrep(async () => {
      const result = await postJson("/api/" + screenOptions[option].path, { venue, enabled });
      const saved = result.j?.[option];
      if (!result.ok || saved?.[venue] !== enabled || typeof saved.stream !== "boolean" || typeof saved.discord !== "boolean" ||
          !Number.isSafeInteger(result.j[option + "Revision"])) {
        throw result;
      }
      return result;
    }).catch(error => report(option, error));

  /** @param {"stream" | "discord"} venue @param {string} level */
  const saveVoiceIntuition = (venue, level) =>
    saveStreamPrep(async () => {
      const result = await postJson("/api/voice-intuition", { venue, level });
      const saved = result.j?.voiceIntuition;
      if (!result.ok || saved?.[venue] !== level || !validVoiceLevel(saved.stream) || !validVoiceLevel(saved.discord) ||
          !Number.isSafeInteger(result.j.voiceIntuitionRevision)) {
        throw result;
      }
      return result;
    }).catch(error => report("voiceIntuition", error));

  /** @param {"stream" | "discord"} venue @param {{ enabled: boolean } | { threshold: number }} change */
  const saveLongTermIntuition = async (venue, change) => {
    try {
      await saveStreamPrep(async () => {
        const result = await postJson("/api/long-term-intuition", { venue, ...change });
        const saved = result.j?.longTermIntuition;
        if (!result.ok || !validLongTermPreference(saved?.stream) || !validLongTermPreference(saved?.discord) ||
            !Number.isSafeInteger(result.j.longTermIntuitionRevision) ||
            !result.j.longTermIntuitionStatus?.stream || !result.j.longTermIntuitionStatus?.discord ||
            ("enabled" in change ? saved[venue].enabled !== change.enabled : saved[venue].threshold !== change.threshold)) {
          throw result;
        }
        return result;
      });
      return true;
    } catch (error) {
      report("longTermIntuition", error);
      return false;
    }
  };

  /** @param {"stream" | "discord"} experience @param {boolean} enabled */
  const saveDirectAudio = async (experience, enabled) => {
    try {
      await saveStreamPrep(() => postJson("/api/direct-audio", { experience, enabled }));
    } catch (error) {
      report("directAudio", error);
    }
  };

  /** @param {"stream" | "discord"} experience @param {boolean} enabled */
  const saveWindowAudio = (experience, enabled) =>
    saveStreamPrep(() => postJson("/api/window-audio", { experience, enabled })).catch(error => report("windowAudio", error));

  // Discord モード Domain G: Discord の場か（YouTube の Connect を出さない・Discord の準備を固める・話し始めを選ばせない）。
  const discordVenue = isDiscordVenue(settings && settings.stream);
  useEffect(() => { loadWindows(); }, []);
  return {
    pending, runOnce, listedWindows, winOptions, winSelected, setWinSelected, winEditedRef, report,
    loadWindows, savedWindow, streamPrep, discordVenue, saveScreenOption, saveVoiceIntuition, saveLongTermIntuition, saveDirectAudio, saveWindowAudio
  };
}

/** @param {Response} response */
export function readPreparationResponse(response) {
  if (!response.ok) throw Object.assign(new Error(), { status: response.status });
  return response.json();
}

export const PREPARATION_CSS = `
.cockpit-settings-modal .prep-panel:not([hidden]) { display: flex; flex-direction: column; }
.prep-panel > * { flex: none; }
.prep-panel h3:not(:first-child) { margin-top: 8px; }
.prep-panel .drawer-row { padding-block: 5px; gap: 6px var(--row-gap); }
.prep-panel .drawer-row > :is(button, select, input:not([type=checkbox])) { min-height: 35px; }
.prep-panel .drawer-row button { min-width: 68px; font-weight: 600; }
.prep-panel button[aria-disabled=true] { opacity: .6; cursor: wait; }
.prep-panel .btn-chat-connect { background: #1a302d; border-color: #335952; }
.prep-panel .drawer-note { padding-bottom: 4px; color: var(--muted); }
.prep-panel .drawer-note:empty { display: none; }
.prep-panel .prep-chat-note:has(.err) .chat-auto-connect-hint { display: none; }
.prep-panel .drawer-note:has(.drawer-status) { min-height: 22px; }
.prep-panel :is(.drawer-status,.vision-target-status,.audio-device-status) {
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
}
.prep-panel .capture-status {
  display: inline-block; width: 5em; white-space: nowrap; font-weight: 600; color: var(--muted);
}
.prep-panel .capture-status[data-state=capturing] { color: var(--teal); }
.prep-panel .capture-status:is([data-state=minimized],[data-state=notFound],[data-state=ambiguous],[data-state=failed]) { color: var(--amber); }
.prep-panel .prep-toggle-state { color: var(--muted); font-size: 12px; font-weight: 600; }
.prep-panel input:checked + .prep-toggle-state { color: var(--teal); }
.screen-options .screen-options-hint { display: none; }
@media (min-width: 960px) and (min-height: 481px) {
  .screen-options { display: flex; align-items: center; gap: var(--row-gap); }
  .screen-options .drawer-row { flex: none; }
  .screen-options .drawer-row > .drawer-hint { display: none; }
  .screen-options .drawer-row + .drawer-row > label:not([class]) { flex-basis: auto; }
  .screen-options .prep-toggle-state { min-width: 2.25em; }
  .screen-options .screen-options-hint { display: block; }
}
.cockpit-settings-modal .prep-panel .drawer-row > .voice-level-select { flex: none; width: 7em; }
select.voice-level-select[data-settings-select]::picker(select) { width: max(anchor-size(width), 9em); }
.prep-panel .voice-level-hint { flex: 1 1 0; display: flex; flex-wrap: wrap; gap: 0 12px; line-height: 1.35; }
.prep-panel .intuition-status { font-size: 12px; color: var(--fg-soft); }
.prep-panel .intuition-status[data-state=degraded] { color: var(--amber); }
.prep-panel .intuition-status[data-state=failed] { color: var(--down); }
.prep-panel .intuition-threshold input { width: 7em; text-align: center; }
.prep-panel .intuition-threshold [aria-invalid=true] { border-color: var(--down); }
.prep-panel details { margin: 0; border-top: 1px solid var(--border); padding: 0; }
.prep-panel .prep-material { margin-top: 12px; }
.prep-panel details summary { padding: 13px 4px; color: var(--fg); font-size: 14px; }
.prep-panel summary span { margin-left: 12px; }
.prep-panel .drawer-row.prep-footer {
  margin-top: auto; border-top: 1px solid var(--border); padding-top: 14px;
  display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: center; min-height: 54px;
}
.prep-panel .prep-footer > span { grid-area: 1 / 1; max-height: 36px; overflow: auto; }
.prep-panel .prep-footer:has(.err:not(:empty)) .drawer-hint { visibility: hidden; }
.prep-panel .prep-footer button { grid-area: 1 / 2; margin-left: auto; padding: 10px 22px; flex: none; }
.prep-panel .prep-footer .err { overflow: auto; max-height: 36px; font-size: 12px; }
.prep-panel .vision-history-settings label { display: flex; align-items: center; gap: 10px; }
.prep-panel .vision-history-settings input { height: 35px; text-align: center; }
.prep-panel .vision-history-settings [role=status] { font-size: 12px; color: var(--muted); }
.prep-panel .vision-history-settings [aria-invalid=true] { border-color: var(--down); }
.prep-panel .vision-history-settings .drawer-row > label:first-child { flex-basis: var(--label-width); }
@media (max-width: 720px), (max-height: 480px) {
  .prep-panel .drawer-row.prep-footer { grid-template-columns: 1fr; grid-template-rows: 38px auto; }
  .prep-panel .prep-footer button { grid-area: 2 / 1; }
  .prep-panel .prep-footer > span { max-height: 38px; }
  .prep-panel .prep-chat-note { min-height: 65px; align-content: flex-start; }
  .prep-panel .vision-history-settings .drawer-row > label:first-child { flex-basis: 100%; }
}
`;
