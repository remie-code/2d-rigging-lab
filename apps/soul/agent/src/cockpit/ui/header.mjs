// @ts-check
/**
 * ui: 上の細い帯（操縦席の作り直し・cockpit-glance-redesign.md §3・§4・§7・§8）と、ログのタブに残す一目の健康。
 *
 * 上の帯（TopBar）: 名前（チャッピー）・頭のモデル名・状態のピル 1 つ（聞いてる / 考えてる / 喋ってる / 圧縮中）。
 * 異常があるときだけ警告（warnings の一覧・alert が先）。右に残量ゲージ 2 本（Codex 週・ElevenLabs 月の「残り」）
 * と小さな KILL ボタン。KILL 中は帯を赤くし「KILL 中」と復帰ボタン（既存の POST /api/kill {killed:false}）。
 * 表示導出はすべて view-logic（glance-meters.mjs / control.mjs / health.mjs）経由。hooks は使わない
 * （KILL の POST は app.mjs が持ち、onKill / onRevive で受ける）。
 *
 * HealthLine: 旧ヘッダの「一目の健康」（耳・whisper/ffmpeg・文字起こし・マイク・声の出力先）。メイン画面からは
 * 外し（§5: 異常は上の帯の警告へ）、準備・設定の「ログ」タブの上に残す。
 *
 * トップレベル副作用ゼロ（export function のみ）。
 */

import { html } from "../vendor/htm.preact.standalone.mjs";
import {
  earsStatusView,
  healthStatusView,
  voiceOutputLabel,
  sttStatusView,
  ttsStatusView,
  micInputLabel,
  whisperHealthVisible
} from "../view-logic/health.mjs";
import { statusPillView, quotaGaugeView, warningsView } from "../view-logic/glance-meters.mjs";
import { killSwitchView } from "../view-logic/control.mjs";
import { isRoleIdShape } from "../view-logic/role.mjs";
import { venueConnectionView } from "../view-logic/discord.mjs";
import { coughChipView } from "../view-logic/cough-chip.mjs";
import { neutralView } from "../view-logic/neutral.mjs";

/**
 * Current public identity is supplied by the server. The UI validates the
 * wire shape only; it never derives a soul name from a technical brain id.
 * 配信の組み直し Domain A: 名前はロールが持つので、cody / chappy の 2 組の許可リストはやめ、形
 * （id がロールの id の形・見せる名前が空でない 32 字までの文字列）だけを確かめる。Invalid/missing values
 * intentionally fall back to a neutral label so a previous identity cannot leak while state is unavailable.
 * ロールの id の形は view-logic/role.mjs の isRoleIdShape から引く（配信の組み直し Domain E: ui は mind を import しない
 * 決まりなので、画面側の写しは view-logic/role.mjs の 1 か所。model-identity.mjs と一致することはテストで固定）。
 */
const DISPLAY_NAME_MAX_CHARS = 32;
export const NEUTRAL_COCKPIT_TITLE = "Soul Cockpit";

/** @param {unknown} identity @returns {string} */
export function identityDisplayName(identity) {
  if (!identity || typeof identity !== "object") return NEUTRAL_COCKPIT_TITLE;
  const candidate = /** @type {{ id?: unknown; displayName?: unknown }} */ (identity);
  if (!isRoleIdShape(candidate.id)) return NEUTRAL_COCKPIT_TITLE;
  if (typeof candidate.displayName !== "string") return NEUTRAL_COCKPIT_TITLE;
  const displayName = candidate.displayName.trim();
  if (displayName.length === 0 || [...displayName].length > DISPLAY_NAME_MAX_CHARS) return NEUTRAL_COCKPIT_TITLE;
  return displayName;
}

/** @param {unknown} identity @returns {string} */
export function cockpitDocumentTitle(identity) {
  const displayName = identityDisplayName(identity);
  return displayName === NEUTRAL_COCKPIT_TITLE
    ? NEUTRAL_COCKPIT_TITLE
    : `${displayName} — ${NEUTRAL_COCKPIT_TITLE}`;
}

/**
 * whisper/ffmpeg 死活の 1 項目（label: whisper/ffmpeg・view は healthStatusView 導出済み）。
 * @param {{ label: string; view: { text: string; className: string; title: string } }} props
 */
export function HealthStat({ label, view }) {
  return html`<span>${label}: <span class=${view.className} title=${view.title}>${view.text}</span></span>`;
}

/**
 * 旧ヘッダの一目の健康（ログのタブの上に置く・hooks 非使用）。
 * @param {{ ears?: string; health: { whisper: any; ffmpeg: any }; audioDevice?: any; stt?: any; tts?: any; device?: string | null }} props
 */
export function HealthLine({ ears, health, audioDevice, stt = null, tts = null, device = null }) {
  const earsView = earsStatusView(ears);
  // health は app.mjs 側で initialHealth() + mergeHealth（欠落は前値保持）を済ませた実値だけが来る。
  const whisperView = healthStatusView(health.whisper);
  const ffmpegView = healthStatusView(health.ffmpeg);
  const sttView = sttStatusView(stt);
  const ttsView = ttsStatusView(tts);
  const micName = micInputLabel(ears, device);
  return html`
    <div class="health-line">
      <div class="ears">
        <span class=${earsView.dotClassName}></span>
        <span class="ears-status">${earsView.text}</span>
      </div>
      <div class="health">
        ${whisperHealthVisible(stt) ? html`<${HealthStat} label="whisper" view=${whisperView} />` : null}
        <${HealthStat} label="ffmpeg" view=${ffmpegView} />
        ${sttView ? html`<${HealthStat} label="stt" view=${sttView} />` : null}
        ${ttsView ? html`<${HealthStat} label="tts" view=${ttsView} />` : null}
        ${micName != null ? html`<span class="mic-in" title=${micName}>mic: ${micName}</span>` : null}
        <span class="voice-out">voice: ${voiceOutputLabel(audioDevice)}</span>
      </div>
    </div>
  `;
}

/**
 * 残量のゲージ 1 本（「残り」の割合・不明は「—」・hooks 非使用）。
 * @param {{ view: { label: string; valueText: string; percent: number | null; className: string; title: string } }} props
 */
export function QuotaGauge({ view }) {
  return html`
    <span class=${view.className} title=${view.title}>
      <span class="gauge-label">${view.label} ${view.valueText}</span>
      <span class="gauge-track"><span class="gauge-fill" style=${"width:" + (view.percent ?? 0) + "%"}></span></span>
    </span>
  `;
}

/**
 * 上の細い帯（hooks 非使用・vnode 走査テスト対象）。
 * compacting は snapshot の compacting（頭の会話の圧縮の最中・状態のピルの「圧縮中」）。stream は snapshot の stream
 * （配信の組み直し Domain E: 開きかけ・閉じかけ（記録中）だけ状態のピルに出す）。名前（identity）はロールの名前。
 * Discord モード Domain G: Discord の場の間だけ、状態のピルの横に接続の状態（VC に入っている途中 / 入っている / 切れた・
 * snapshot の stream.connection）を名指しで出す。配信の場では何も足さない。
 * 咳払いの落とし 段階 2（Domain B）: 状態のピルのすぐ隣に、咳として落とした区間の薄いグレーの札「咳 ×N」
 * （coughChip = view-logic/cough-chip.mjs の状態・最後の咳から 8 秒で nowMs が消す）。札の置き場（.cough-slot）は
 * 札が無いときも同じ幅で残し、札の出入りで帯の並びが動かないようにする。文字と確率は札の title だけ。
 * @param {{ identity?: unknown; modelText?: string; soul?: string; ears?: string; compacting?: boolean; stream?: any; warnings?: any[]; quota?: any;
 *   neutral?: any; coughChip?: any; killed?: boolean; killError?: string; nowMs: number; onKill?: () => void; onRevive?: () => void }} props
 */
export function TopBar({ identity, modelText = "", soul, ears, compacting = false, stream = null, neutral = null, warnings, quota, coughChip = null, killed = false, killError = "", nowMs, onKill, onRevive }) {
  const pill = statusPillView(soul, ears, compacting, stream);
  const name = identityDisplayName(identity);
  const state = stream?.phase === "open" ? neutralView(neutral) : null;
  const cough = coughChipView(coughChip, nowMs);
  const connection = venueConnectionView(stream);
  const warn = warningsView(warnings, nowMs);
  const killView = killSwitchView(killed);
  const codex = quotaGaugeView("Codex 週", quota && quota.codex);
  const eleven = quotaGaugeView("ElevenLabs 月", quota && quota.elevenlabs);
  return html`
    <header class=${"top-bar" + (killView.killed ? " killing" : "")}>
      <div class="top-identity">
        <h1 class="top-name" title=${name}>${name}</h1>
        ${modelText ? html`<span class="top-model" title=${modelText}>${modelText}</span>` : null}
      </div>
      <span class=${pill.className} title="耳・声と処理の稼働状態"><span class="pill-dot"></span>${pill.text}</span>
      <span class="cough-slot">${cough ? html`<span class=${cough.className} title=${cough.title}>${cough.text}</span>` : null}</span>
      <div class="neutral-slot">
        ${killView.killed ? html`<span class=${killView.statusClassName}>${killView.statusText}</span>` : state && html`
          <dl class="neutral-status" aria-label="今の状態">
            <div><dt>注目先</dt><dd>${state.target}</dd></div>
            <div><dt>集中度</dt><dd>${state.level}</dd></div>
            <div><dt>会話</dt><dd>${state.role}</dd></div>
            <div title="Player がこの状態を受け取ったかを示します。実際の仕草はログで確認できます。">
              <dt>身体へ</dt><dd>${state.receipt}</dd>
            </div>
          </dl>`}
      </div>
      ${connection ? html`<span class=${connection.className} title=${connection.title} role="status">${connection.text}</span>` : null}
      <div class="top-notices">
        <div class="top-warnings" role="status" aria-live="polite">
          ${warn.items.map((w) => html`<span key=${w.key} class=${w.className} title=${w.title}>${w.text}</span>`)}
          ${warn.moreText ? html`<span class="warn-chip more" title=${warn.moreTitle}>${warn.moreText}</span>` : null}
        </div>
        ${killError ? html`<div class="err kill-error" role="alert" title=${killError}>${killError}</div>` : null}
      </div>
      <div class="top-right">
        <${QuotaGauge} view=${codex} />
        <${QuotaGauge} view=${eleven} />
        <button class=${killView.className} type="button"
          onClick=${killView.killed ? onRevive : onKill}>${killView.label}</button>
      </div>
    </header>
  `;
}
