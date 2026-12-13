// @ts-check
import { html, useState, useEffect, useRef } from "../../vendor/htm.preact.standalone.mjs";
import {
  rolePostErrorText,
  compactThresholdOptions,
  compactThresholdSelection,
  compactThresholdStatusLabel,
  compactThresholdPostErrorText,
  COMPACT_THRESHOLD_DEFAULT_TOKENS,
  COMPACT_THRESHOLD_NOTE,
  codexFastToggleView,
  codexFastStatusLabel,
  codexFastPostErrorText,
  CODEX_FAST_NOTE
} from "../../view-logic/settings.mjs";
import { BRAIN_LABELS, brainLabel, brainCredentialHealthLabel } from "../../view-logic/health.mjs";
import { roleOptionsView } from "../../view-logic/conversation-instruction.mjs";
import {
  ROLE_MODEL_OPTIONS,
  ROLE_VOICE_ENGINE_OPTIONS,
  roleDraftFromStatus,
  roleDraftDirty,
  rolePatchFromDraft,
  newRoleIdError,
  roleLockedNote,
  roleEditPostErrorText
} from "../../view-logic/role.mjs";
import { DISCORD_SPEAK_START_FIXED_NOTE } from "../../view-logic/discord.mjs";
import { ConversationInstructionEditor } from "../conversation-instruction-editor.mjs";
import { VerbositySelect, SpeakStartSelect } from "../control-bar.mjs";
import { SettingsSelect } from "./select.mjs";
import { ROLE_CSS } from "./role-styles.mjs";
import { responseOf } from "./shared.mjs";

/**
 * @param {import("./shared.mjs").TabProps & {
 *   speakStartFixed: boolean | null, currentRole: any, editorRoleId: string, conversationEditor: any,
 *   conversationEditorOpen: boolean, setConversationEditorOpen: (open: boolean) => void,
 *   conversationEditorState: any, promptEditorSlot: any, requestEditorBack: () => void
 * }} props
 */
export function RoleTab({
  activeCategory, notifications, settings, postJson, doFetch, applySnapshot, streamLocked,
  speakStartFixed, currentRole, editorRoleId, conversationEditor, conversationEditorOpen,
  setConversationEditorOpen, conversationEditorState, promptEditorSlot, requestEditorBack
}) {
  const [creating, setCreating] = useState(false);
  // 押したボタンのフォーカスは維持し、再描画前の連打も同期的に止める。
  const pending = useRef(false);
  const [roleBusy, setRoleBusy] = useState(false);
  function setPending(/** @type {boolean} */ value) {
    pending.current = value;
    setRoleBusy(value);
  }
  /** @param {string} operation @param {number} [status] */
  const report = (operation, status) => notifications?.report({ operation, status, code: status == null ? "request" : undefined });
  const roleEditable = !!(settings && settings.role && settings.role.editable !== false);
  // ── ロール: 今日のロールの選択 ──
  const [roleSelected, setRoleSelected] = useState("");
  // ── ロール: 今のロールの編集の下書き（snapshot の role から作る・未保存の間は snapshot で上書きしない）──
  const [roleDraft, setRoleDraft] = useState(/** @type {import("../../view-logic/role.mjs").RoleDraft | null} */ (null));
  const roleBaselineKeyRef = useRef("");
  const [roleEditError, setRoleEditError] = useState("");
  // ── ロール: 新しいロール（今のロールを写して作る）──
  const [newRoleId, setNewRoleId] = useState("");
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleError, setNewRoleError] = useState("");
  const roleLocked = streamLocked || roleBusy;
  const createFocus = useRef(false);
  useEffect(() => {
    if (roleBusy) return;
    if (createFocus.current && activeCategory === "role") {
      const target = document.querySelector(creating ? "#new-role-id" : ".role-create-open");
      if (target instanceof HTMLElement) target.focus();
    }
    createFocus.current = false;
  }, [creating, activeCategory, roleBusy]);
  /** @param {boolean} open */
  function showCreate(open) {
    createFocus.current = true;
    setCreating(open);
  }
  // ── ロール（頭の調整）: 圧縮を始める大きさ（select の値はトークン数の文字列）──
  const [compactSelected, setCompactSelected] = useState(String(COMPACT_THRESHOLD_DEFAULT_TOKENS));
  // ── ロール（頭の調整）: Codex の fast（チェックボックスは snapshot の codexFast に従う controlled 部品）──
  // ロールの select の現況同期: snapshot.role.id（起動時の現況 / POST /api/role 後の反映）を select の表示へ入れる。
  useEffect(() => {
    if (editorRoleId) setRoleSelected(editorRoleId);
    setRoleEditError("");
  }, [editorRoleId]);

  // ロールの編集の下書きの現況同期: 今のロール（snapshot の role）が変わったら下書きを作り直す。ただし同じロールで
  // 下書きが未保存（前の値から変えてある）の間は上書きしない。保存のあとは新しい値が下書きと同じになる。
  const roleBaseline = roleDraftFromStatus(settings && settings.role);
  const roleBaselineKey = roleBaseline ? JSON.stringify(roleBaseline) : "";
  useEffect(() => {
    if (roleBaselineKey === roleBaselineKeyRef.current) return;
    const previous = roleBaselineKeyRef.current ? JSON.parse(roleBaselineKeyRef.current) : null;
    roleBaselineKeyRef.current = roleBaselineKey;
    const next = roleBaselineKey ? JSON.parse(roleBaselineKey) : null;
    setRoleDraft((/** @type {import("../../view-logic/role.mjs").RoleDraft | null} */ draft) => {
      if (!draft || !next || draft.id !== next.id) return next;
      return roleDraftDirty(draft, previous) ? draft : next;
    });
  }, [roleBaselineKey]);
  const roleDraftIsDirty = roleDraftDirty(roleDraft, roleBaseline);

  // 圧縮を始める大きさの現況同期: snapshot.compaction.thresholdTokens が変わったら select 表示へ反映する。
  const compactCurrent = compactThresholdSelection(settings && settings.compaction);
  useEffect(() => {
    if (compactCurrent != null) setCompactSelected(compactCurrent);
  }, [compactCurrent]);

  /** 今日のロールの Set（POST /api/role → 成功で snapshot 反映。場の途中はサーバが 409 で断る）。 */
  const onRoleSet = () => {
    const role = roleSelected;
    if (!role || pending.current || streamLocked) return;
    setPending(true);
    doFetch("/api/role", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role })
    })
      .then(responseOf)
      .then((/** @type {any} */ res) => {
        const err = rolePostErrorText(res);
        if (err != null) {
          report("roleSelect", res.status);
          return;
        }
        applySnapshot(res.j); // snapshot（role・brain）で状態を更新。
      })
      .catch(() => report("roleSelect"))
      .finally(() => setPending(false));
  };

  /**
   * ロールの編集の下書きの 1 項目を書き換える。
   * @param {keyof import("../../view-logic/role.mjs").RoleDraft} key
   * @param {string | boolean} value
   */
  const editRoleDraft = (key, value) => {
    setRoleEditError("");
    setRoleDraft((/** @type {import("../../view-logic/role.mjs").RoleDraft | null} */ draft) => (draft ? { ...draft, [key]: value } : draft));
  };
  /** @param {keyof import("../../view-logic/role.mjs").RoleDraft} key */
  const onRoleText = (key) => (/** @type {any} */ ev) => editRoleDraft(key, ev && ev.target ? ev.target.value : "");

  /** ロールの保存（POST /api/role/edit → 成功で snapshot 反映。場の途中はサーバが 409 で断る）。 */
  const onRoleSave = () => {
    if (!roleDraft || pending.current || streamLocked || !roleEditable) return;
    const built = rolePatchFromDraft(roleDraft);
    if (built.ok === false) {
      setRoleEditError(built.error);
      return;
    }
    setRoleEditError("");
    setPending(true);
    postJson("/api/role/edit", built.patch)
      .then((/** @type {any} */ res) => {
        const err = roleEditPostErrorText(res);
        if (err != null) {
          report("roleEdit", res.status);
          return;
        }
        applySnapshot(res.j);
      })
      .catch(() => report("roleEdit"))
      .finally(() => setPending(false));
  };

  /** 今のロールを写して新しいロールを作る（POST /api/role/new → 作ったロールが今のロールになる）。 */
  const onRoleCreate = () => {
    if (pending.current || streamLocked || !roleEditable) return;
    const existing = roleOptionsView(settings && settings.role).map((o) => o.value);
    const err = newRoleIdError(newRoleId, existing);
    if (err != null) {
      setNewRoleError(err);
      return;
    }
    setNewRoleError("");
    setPending(true);
    postJson("/api/role/new", { id: newRoleId.trim(), name: newRoleName.trim() || null })
      .then((/** @type {any} */ res) => {
        const postErr = roleEditPostErrorText(res);
        if (postErr != null) {
          report("roleCreate", res.status);
          return;
        }
        showCreate(false);
        setNewRoleId("");
        setNewRoleName("");
        applySnapshot(res.j);
      })
      .catch(() => report("roleCreate"))
      .finally(() => setPending(false));
  };

  /** 圧縮を始める大きさの Set（POST /api/compact-threshold → 成功で snapshot 反映）。 */
  const onCompactThresholdSet = () => {
    const tokens = Number(compactSelected);
    doFetch("/api/compact-threshold", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tokens })
    })
      .then(responseOf)
      .then((/** @type {any} */ res) => {
        const err = compactThresholdPostErrorText(res);
        if (err != null) {
          report("compactThreshold", res.status);
          return;
        }
        applySnapshot(res.j); // snapshot（compaction: {thresholdTokens}）で状態を更新。
      })
      .catch(() => report("compactThreshold"));
  };

  /**
   * Codex の fast の切り替え。controlled のため change はユーザー操作でのみ発火する。POST /api/codex-fast → 成功で
   * snapshot 反映（次の返事から効く）。
   * @param {any} ev
   */
  const onCodexFastToggle = (ev) => {
    const enabled = !!(ev && ev.target && ev.target.checked);
    // 通知だけが更新される失敗時にもチェックを現況と一致させる。
    if (ev?.target) ev.target.checked = codexFastView.checked;
    doFetch("/api/codex-fast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled })
    })
      .then(responseOf)
      .then((/** @type {any} */ res) => {
        const err = codexFastPostErrorText(res);
        if (err != null) {
          report("codexFast", res.status);
          return;
        }
        applySnapshot(res.j); // snapshot（codexFast: {enabled, applicable, supported}）で状態を更新。
      })
      .catch(() => report("codexFast"));
  };
  const codexFastView = codexFastToggleView(settings && settings.codexFast);

  const speakStartIsFixed = speakStartFixed === true;
  /** @param {"save" | "reset"} action */
  const submitInstruction = (action) => {
    const status = conversationEditor.getState(editorRoleId).status;
    if (roleLocked || ["loading", "saving", "resetting"].includes(status)) return;
    return action === "save" ? conversationEditor.save(editorRoleId) : conversationEditor.reset(editorRoleId);
  };
  const roleInputsDisabled = roleLocked || !roleEditable || !roleDraft;

  return html`
    <div id="cockpit-settings-panel-role" class="drawer-section" data-settings-category="role" role="tabpanel" aria-labelledby="cockpit-settings-tab-role" hidden=${activeCategory !== "role"}>
      <style>${ROLE_CSS}</style>
      ${conversationEditorOpen ? html`
        <div class="cockpit-settings-prompt-slot" data-prompt-editor-slot>
          ${promptEditorSlot || html`
            <${ConversationInstructionEditor}
              roleId=${editorRoleId || null}
              roleName=${currentRole ? currentRole.displayName : null}
              brainLabel=${currentRole && currentRole.brain ? BRAIN_LABELS[currentRole.brain] || "unknown" : "unknown"}
              state=${conversationEditorState}
              soulSkills=${conversationEditor.getSoulSkills()}
              locked=${roleLocked}
              onBack=${requestEditorBack}
              onEdit=${(/** @type {any} */ ev) => conversationEditor.edit(editorRoleId, ev && ev.target ? ev.target.value : "")}
              onSave=${() => submitInstruction("save")}
              onReset=${() => submitInstruction("reset")}
            />
          `}
        </div>
      ` : html`
        ${creating ? html`
          <h3 class="drawer-subhead">新しいロール</h3>
          <button class="role-back" type="button" disabled=${roleBusy} onClick=${() => showCreate(false)}>← ロールへ戻る</button>
          <div class="drawer-row">
            <label for="new-role-id">ロール ID</label>
            <input id="new-role-id" type="text" autocomplete="off" spellcheck=${false} placeholder="英小文字（例: mio）"
              value=${newRoleId} disabled=${roleLocked || !roleEditable}
              onInput=${(/** @type {any} */ ev) => { setNewRoleError(""); setNewRoleId(ev && ev.target ? ev.target.value : ""); }} />
          </div>
          <div class="drawer-note">英小文字で始まる英小文字・数字・ハイフンで32文字まで。</div>
          <div class="drawer-row">
            <label for="new-role-name">名前</label>
            <input id="new-role-name" type="text" autocomplete="off" placeholder="名前（空なら id）" aria-label="新しいロールの名前"
              value=${newRoleName} disabled=${roleLocked || !roleEditable}
              onInput=${(/** @type {any} */ ev) => setNewRoleName(ev && ev.target ? ev.target.value : "")} />
          </div>
          <div class="drawer-note">空欄にするとロール ID を使います。</div>
          <div class="role-validation" role="status">${newRoleError || roleLockedNote(streamLocked)}</div>
          <footer class="role-actions">
            <span>今のロールの保存済みの設定と性格を写して作り、切り替えます。</span>
            <button class="btn-role-new btn-primary" type="button" disabled=${streamLocked || !roleEditable} aria-disabled=${roleBusy || streamLocked || !roleEditable} onClick=${onRoleCreate}>ロールを作成</button>
          </footer>
        ` : html`
          <h3>ロールの選択</h3>
          <div class="drawer-row">
            <label for="role-select">今日のロール</label>
            <${SettingsSelect}
              id="role-select"
              className="drawer-select role-select"
              options=${roleOptionsView(settings && settings.role)}
              value=${roleSelected}
              disabled=${roleLocked}
              onChange=${(/** @type {any} */ ev) => setRoleSelected(ev && ev.target ? ev.target.value : "")}
            />
            <button class="btn-role-set" type="button" disabled=${streamLocked} aria-disabled=${roleLocked} onClick=${onRoleSet}>適用</button>
            <button class="role-create-open" type="button" disabled=${roleLocked || !roleEditable} onClick=${() => showCreate(true)}>＋ 新しいロール</button>
          </div>
          <div class="drawer-note">
            <span class="brain-status">${brainLabel(settings && settings.brain)}</span>
            <span class="brain-credential-status">${brainCredentialHealthLabel(settings && settings.brain)}</span>
            ${streamLocked ? html`<span class="drawer-hint">${roleLockedNote(roleLocked)}</span>` : null}
          </div>
          <h3 class="drawer-subhead">${currentRole?.displayName || editorRoleId || "ロール"}の設定</h3>
          ${roleEditable ? null : html`<div class="drawer-note"><span class="drawer-hint">ロールの置き場が無いので直せない（引っ越しに失敗した起動）</span></div>`}
          <div class="role-names">
            <div class="drawer-row">
              <label for="role-display">見せる名前</label>
              <input id="role-display" type="text" autocomplete="off" value=${roleDraft ? roleDraft.display : ""}
                disabled=${roleInputsDisabled} onInput=${onRoleText("display")} />
            </div>
            <div class="drawer-row">
              <label for="role-canonical">呼び名</label>
              <input id="role-canonical" type="text" autocomplete="off" value=${roleDraft ? roleDraft.canonical : ""}
                disabled=${roleInputsDisabled} onInput=${onRoleText("canonical")} />
            </div>
            <div class="drawer-row">
              <label for="role-latin">ローマ字</label>
              <input id="role-latin" type="text" autocomplete="off" value=${roleDraft ? roleDraft.latin : ""}
                disabled=${roleInputsDisabled} onInput=${onRoleText("latin")} />
            </div>
          </div>
          <div class="drawer-row">
            <label for="role-model-select">モデル</label>
            <${SettingsSelect}
              id="role-model-select"
              className="drawer-select role-model-select"
              options=${ROLE_MODEL_OPTIONS}
              value=${roleDraft ? roleDraft.brain : ""}
              disabled=${roleInputsDisabled}
              onChange=${onRoleText("brain")}
            />

            <button class="conversation-instruction-open" type="button" disabled=${!editorRoleId} onClick=${() => {
              setConversationEditorOpen(true);
              conversationEditor.load(editorRoleId);
            }}>
              性格の指示を編集
            </button>
          </div>
          <div class="drawer-row">
            <label for="role-body">体</label>
            <label class="role-body-pill">
              <input type="checkbox" id="role-body" class="role-body-toggle" checked=${roleDraft ? roleDraft.body : true}
                disabled=${roleInputsDisabled}
                onChange=${(/** @type {any} */ ev) => editRoleDraft("body", !!(ev && ev.target && ev.target.checked))} />
              <span class="drawer-hint">Runtime Player でアバターを動かす</span>
            </label>
          </div>
          <h3>声と話し方</h3>
          <div class="role-voices">
            <div class="drawer-row">
              <label for="role-voice-engine-select">声</label>
              <${SettingsSelect}
                id="role-voice-engine-select"
                className="drawer-select role-voice-engine-select"
                options=${ROLE_VOICE_ENGINE_OPTIONS}
                value=${roleDraft ? roleDraft.voiceEngine : "aivis"}
                disabled=${roleInputsDisabled}
                onChange=${onRoleText("voiceEngine")}
              />
            </div>
            ${roleDraft?.voiceEngine !== "elevenlabs" ? html`
              <div class="drawer-row">
                <label for="role-aivis-speaker">AivisSpeech の話者</label>
                <input id="role-aivis-speaker" type="text" inputmode="numeric" autocomplete="off" placeholder="空なら既定（起動引数 --speaker が上書き）"
                  value=${roleDraft ? roleDraft.aivisSpeaker : ""} disabled=${roleInputsDisabled} onInput=${onRoleText("aivisSpeaker")} />
              </div>
            ` : html`
              <div class="drawer-row">
                <label for="role-elevenlabs-voice">ElevenLabs の声の id</label>
                <input id="role-elevenlabs-voice" type="text" autocomplete="off" placeholder="空なら既定"
                  value=${roleDraft ? roleDraft.elevenLabsVoiceId : ""} disabled=${roleInputsDisabled} onInput=${onRoleText("elevenLabsVoiceId")} />
              </div>
            `}
            <${VerbositySelect} verbosity=${roleDraft ? roleDraft.verbosity : null} disabled=${roleInputsDisabled}
              onChange=${onRoleText("verbosity")} />
            <${SpeakStartSelect} speakStart=${roleDraft ? roleDraft.speakStartMode : null} disabled=${roleInputsDisabled}
              fixed=${speakStartIsFixed} onChange=${onRoleText("speakStartMode")} />
          </div>
          ${speakStartIsFixed ? html`<div class="drawer-note"><span class="drawer-hint speak-start-fixed-note">${DISCORD_SPEAK_START_FIXED_NOTE}</span></div>` : null}
          <details class="role-codex">
            <summary>Codex の設定 <small>ロール共通　Fast ${codexFastView.disabled ? "未取得" : codexFastView.checked ? "オン" : "オフ"} ・ 会話の圧縮 ${compactThresholdStatusLabel(settings && settings.compaction)}</small></summary>
            <h3 class="drawer-subhead">返事の速さ</h3>
            <div class="drawer-row">
              <label class="codex-fast-pill">
                <span class="pill-label">Codex の fast</span>
                <input
                  type="checkbox"
                  class="codex-fast-toggle"
                  disabled=${codexFastView.disabled}
                  checked=${codexFastView.checked}
                  onChange=${onCodexFastToggle}
                />
                <span class=${codexFastView.statusClassName}>${codexFastView.statusText}</span>
              </label>
            </div>
            <div class="drawer-note">
              <span class="codex-fast-state">${codexFastStatusLabel(settings && settings.codexFast)}</span>
              <span class="codex-fast-hint">${CODEX_FAST_NOTE}</span>
            </div>
            <h3 class="drawer-subhead">会話の圧縮</h3>
            <div class="drawer-row">
              <label for="compact-threshold-select">圧縮を始める大きさ</label>
              <${SettingsSelect}
                id="compact-threshold-select"
                className="drawer-select compact-threshold-select"
                options=${compactThresholdOptions(Number(compactSelected))}
                value=${compactSelected}
                onChange=${(/** @type {any} */ ev) => setCompactSelected(ev && ev.target ? ev.target.value : String(COMPACT_THRESHOLD_DEFAULT_TOKENS))}
              />
              <button class="btn-compact-threshold-set" type="button" onClick=${onCompactThresholdSet}>適用</button>
            </div>
            <div class="drawer-note">
              <span class="compact-threshold-status">${compactThresholdStatusLabel(settings && settings.compaction)}</span>
              <span class="compact-threshold-hint">${COMPACT_THRESHOLD_NOTE}</span>
            </div>
          </details>
          <footer class="role-actions">
            <span class="role-validation" role="status">${roleEditError || "保存したロールの変更は、次に場を開くときに反映されます。"}</span>
            <button class="btn-role-save btn-primary" type="button" disabled=${streamLocked || !roleEditable || !roleDraftIsDirty} aria-disabled=${roleInputsDisabled || !roleDraftIsDirty} onClick=${onRoleSave}>ロールを保存</button>
          </footer>
        `}
      `}
    </div>
  `;
}
