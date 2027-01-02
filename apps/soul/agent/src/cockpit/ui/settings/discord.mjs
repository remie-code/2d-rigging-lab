// @ts-check
import { restoreWindowChoice, windowChoice } from "../../view-logic/settings.mjs";
import { VisionHistorySettings } from "../vision-history-settings.mjs";
import { LongTermIntuitionThreshold, LongTermIntuitionToggle } from "./long-term-intuition.mjs";
import { WindowAudioSettings } from "../window-audio-settings.mjs";
import { html, useState, useEffect, useLayoutEffect, useRef } from "../../vendor/htm.preact.standalone.mjs";
import { STT_ENGINE_OPTIONS } from "../../view-logic/settings.mjs";
import { streamStartView } from "../../view-logic/glance-meters.mjs";
import {
  DISCORD_OPEN_NOTE,
  DISCORD_PREP_LOCKED_NOTE,
  DISCORD_UNAVAILABLE_NOTE,
  STREAM_OPEN_NOTE_IN_DISCORD_PREP,
  discordCatalogErrorText,
  discordChannelOptions,
  discordGuildOptions,
  discordJoinView,
  discordPrepPostErrorText,
  discordVisionOptions
} from "../../view-logic/discord.mjs";
import { SettingsSelect } from "./select.mjs";
import { DirectAudioToggle, ScreenOptions, WindowCaptureStatus, readPreparationResponse } from "./preparation.mjs";

/** @param {import("./shared.mjs").PreparationProps & { preparation: ReturnType<typeof import("./preparation.mjs").usePreparation>, discordAvailable: boolean, open?: boolean }} props */
export function DiscordTab({
  activeCategory, settings, postJson, doFetch, applySnapshot, fetchImpl, streamPrepSaving,
  preparation, discordAvailable, open
}) {
  const {
    pending, listedWindows: winOptions, loadWindows, streamPrep, discordVenue, report, saveDirectAudio, saveWindowAudio
  } = preparation;
  // ── Discord の準備（Discord モード Domain G）: 保存した準備（GET /api/discord/prep）・見る窓・読み込んだ一覧 ──
  const [discordPrep, setDiscordPrep] = useState(
    /** @type {{ guildId: string | null; channelId: string | null; sttEngine: string | null }} */ ({ guildId: null, channelId: null, sttEngine: null })
  );
  const [selection, setSelection] = useState(null);
  const [discordVision, setDiscordVision] = useState(/** @type {string | null} */ (null));
  const [discordCatalog, setDiscordCatalog] = useState(/** @type {any} */ (null));
  const [discordCatalogBusy, setDiscordCatalogBusy] = useState(false);
  const [prepSaving, setPrepSaving] = useState(discordAvailable);
  const [visionRead, setVisionRead] = useState("loading");
  const [visionRetry, setVisionRetry] = useState(0);
  const visionLoading = visionRead === "loading";
  const visionNotice = visionLoading ? "見る窓を確認中" : visionRead === "failed" ? "見る窓を取得できません" : "";
  const [visionSaving, setVisionSaving] = useState(false);
  const visionPost = useRef(/** @type {Promise<void> | null} */ (null));
  const [discordJoinBusy, setDiscordJoinBusy] = useState(false);
  const [discordJoinRequestError, setDiscordJoinRequestError] = useState("");
  // Discord の準備の読み込み（Discord モード Domain G）: Discord の入口があれば、保存した準備と見る窓を読む（一覧は「読み込む」で）。
  useEffect(() => {
    if (!discordAvailable) return;
    setPrepSaving(true);
    doFetch("/api/discord/prep")
      .then(readPreparationResponse)
      .then((/** @type {any} */ j) => {
        if (j && j.prep && typeof j.prep === "object") setDiscordPrep(j.prep);
      })
      .catch(error => report("discordPrep", error))
      .finally(() => setPrepSaving(false));
  }, [discordAvailable]);

  // タブは閉じても残る。通話中のサイドバーで選び直した窓を表示のたびに読み直す。
  useLayoutEffect(() => {
    if (!open || activeCategory !== "discord" || !discordAvailable) return;
    let current = true;
    setVisionRead("loading");
    Promise.resolve(visionPost.current).then(async () => {
      if (!current) return;
      try {
        const j = await readPreparationResponse(await doFetch("/api/discord/vision-target"));
        if (!current) return;
        const title = j?.visionTarget?.title;
        if (title !== null && typeof title !== "string") throw new Error("Invalid vision target");
        setSelection(j.visionTarget.selection ?? null);
        setDiscordVision(title);
        setVisionRead("ready");
      } catch (error) {
        if (current) {
          setVisionRead("failed");
          report("visionTarget", error);
        }
      }
    });
    return () => { current = false; };
  }, [open, activeCategory, discordAvailable, visionRetry]);

  /**
   * 「Discord の VC に入る」（Discord の準備のタブ・Discord モード Domain G）。メイン画面と同じ場の関数（POST /api/stream/start
   * { experience: "discord" }）。入れなかった理由はサーバの stream.error（メイン画面の中央が正・ここにも同じ値を出す）。
   */
  const onDiscordJoin = () => {
    if (discordJoinBusy || streamPrepSaving || discordJoin.disabled || prepSaving || visionLoading || visionSaving) return;
    setDiscordJoinBusy(true);
    setDiscordJoinRequestError("");
    postJson("/api/stream/start", { experience: "discord" })
      .then((/** @type {any} */ res) => {
        if (res.ok) {
          applySnapshot(res.j);
          return;
        }
        report("discordJoin", res);
        if (res.j && res.j.state) applySnapshot(res.j.state);
        if (!(res.j && res.j.state && res.j.state.stream && res.j.state.stream.error)) {
          setDiscordJoinRequestError("Discord の VC に入れない");
        }
      })
      .catch((/** @type {unknown} */ e) => report("discordJoin", e))
      .then(() => setDiscordJoinBusy(false));
  };

  /** サーバーとボイスチャンネルの一覧を読み込む（POST /api/discord/catalog・ロールの Bot がログイン → 取得 → ログアウト）。 */
  const onDiscordCatalog = () => {
    if (discordLocked || discordCatalogBusy) return;
    setDiscordCatalogBusy(true);
    postJson("/api/discord/catalog", {})
      .then((/** @type {any} */ res) => {
        const err = discordCatalogErrorText(res);
        if (err != null) {
          report("discordCatalog", res);
          return;
        }
        setDiscordCatalog(res.j);
      })
      .catch((/** @type {unknown} */ e) => report("discordCatalog", e))
      .then(() => setDiscordCatalogBusy(false));
  };

  /**
   * Discord の準備の 1 項目を保存する（POST /api/discord/prep・null で消す。サーバーを替えるとチャンネルは消える）。
   * @param {{ guildId?: string | null; channelId?: string | null; sttEngine?: string | null }} patch
   */
  const saveDiscordPrep = (patch) => {
    setPrepSaving(true);
    postJson("/api/discord/prep", patch)
      .then((/** @type {any} */ res) => {
        const err = discordPrepPostErrorText(res);
        if (err != null) {
          report("discordPrep", res);
          return;
        }
        if (res.j && res.j.prep) setDiscordPrep(res.j.prep);
      })
      .catch((/** @type {unknown} */ e) => report("discordPrep", e))
      .finally(() => setPrepSaving(false));
  };

  const restored = restoreWindowChoice(winOptions, discordVision, selection);
  /** Discord の場の見る窓（目）を保存する（POST /api/discord/vision-target・"" は使わない = 目を起こさない）。 @param {string} title */
  const saveDiscordVision = (title) => {
    setVisionSaving(true);
    visionPost.current = postJson("/api/discord/vision-target", windowChoice(restored.options, title || null))
      .then((/** @type {any} */ res) => {
        const err = discordPrepPostErrorText(res);
        if (err != null) {
          report("visionTarget", res);
          return;
        }
        setSelection(res.j?.visionTarget?.selection ?? null);
        setDiscordVision(res.j && res.j.visionTarget && typeof res.j.visionTarget.title === "string" ? res.j.visionTarget.title : null);
      })
      .catch((/** @type {unknown} */ e) => report("visionTarget", e))
      .finally(() => { visionPost.current = null; setVisionSaving(false); });
  };

  const discordLocked = discordVenue;
  const discordJoin = discordJoinView(settings && settings.stream, discordAvailable);
  const discordJoinErrorView = streamStartView(settings && settings.stream, discordJoinRequestError);

  return html`
    <div id="cockpit-settings-panel-discord" class="drawer-section prep-panel" data-settings-category="discord" role="tabpanel" aria-labelledby="cockpit-settings-tab-discord" hidden=${activeCategory !== "discord"}>
      <h3>参加先</h3>
      ${discordAvailable ? html`
        <div class="drawer-row">
          <label for="discord-guild-select">サーバー</label>
          <${SettingsSelect}
            id="discord-guild-select"
            className="drawer-select discord-guild-select"
            options=${discordGuildOptions(discordCatalog, discordPrep.guildId)}
            value=${discordPrep.guildId ?? ""}
            disabled=${discordLocked || prepSaving}
            onChange=${(/** @type {any} */ ev) => saveDiscordPrep({ guildId: (ev && ev.target ? ev.target.value : "") || null })}
          />
          <button class="btn-discord-catalog" type="button" disabled=${discordLocked} aria-disabled=${discordLocked || discordCatalogBusy} onClick=${onDiscordCatalog}>
            一覧を読み込む
          </button>
        </div>
        <div class="drawer-row">
          <label for="discord-channel-select">ボイスチャンネル</label>
          <${SettingsSelect}
            id="discord-channel-select"
            className="drawer-select discord-channel-select"
            options=${discordChannelOptions(discordCatalog, discordPrep.guildId, discordPrep.channelId)}
            value=${discordPrep.channelId ?? ""}
            disabled=${discordLocked || prepSaving || !discordPrep.guildId}
            onChange=${(/** @type {any} */ ev) => saveDiscordPrep({ channelId: (ev && ev.target ? ev.target.value : "") || null })}
          />
        </div>
        <div class="drawer-note">
          <span class="drawer-hint">一覧の取得にはロールの Bot を使います。VC には入りません。参加先と音声設定は自動保存されます。</span>
          ${discordLocked ? html`<span class="drawer-hint">${DISCORD_PREP_LOCKED_NOTE}</span>` : null}
        </div>
        <h3>共有する画面</h3>
        <div class="drawer-row">
          <label for="discord-vision-select">見る窓</label>
          <${SettingsSelect}
            id="discord-vision-select"
            className="drawer-select discord-vision-select"
            options=${visionNotice ? [{ value: "", label: visionNotice }] : discordVisionOptions(restored.options, restored.value)}
            value=${visionNotice ? "" : restored.value}
            disabled=${discordLocked || !!visionNotice || visionSaving}
            onChange=${(/** @type {any} */ ev) => saveDiscordVision(ev && ev.target ? ev.target.value : "")}
          />
          <button class="btn-discord-vision-refresh" type="button" aria-disabled=${pending.has("windows")} onClick=${() => {
            if (visionRead === "failed") setVisionRetry(n => n + 1);
            loadWindows();
          }}>一覧を更新</button>
        </div>
        <div class="drawer-note">
          <span class="discord-vision-status">
            <${WindowCaptureStatus} state=${settings?.windowCapture?.discord?.state} title=${discordVision} />
            選ぶと自動保存されます。共有しないときは「使わない」を選びます。
          </span>
        </div>
        <${ScreenOptions} venue="discord" settings=${settings}
          saving=${streamPrepSaving} onSave=${preparation.saveScreenOption} />
        <h3>通話の音声</h3>
        <${DirectAudioToggle}
          experience="discord"
          enabled=${streamPrep?.directAudio?.discord}
          supported=${settings?.directAudioSupported}
          saving=${streamPrepSaving}
          onSave=${(/** @type {boolean} */ enabled) => saveDirectAudio("discord", enabled)}
        />
        <${WindowAudioSettings}
          experience="discord"
          enabled=${streamPrep?.windowAudio?.discord}
          supported=${settings?.directAudioSupported}
          targetTitle=${discordVision}
          targetNotice=${visionNotice}
          saving=${streamPrepSaving}
          save=${saveWindowAudio}
        />
        <h3>会話と日記</h3>
        <${LongTermIntuitionToggle} venue="discord" settings=${settings}
          saving=${streamPrepSaving} onSave=${preparation.saveLongTermIntuition} />
        <details class="discord-more">
          <summary>詳細設定<span class="drawer-hint">通話の文字起こし・発話時に渡す画像・長期的直観の感度</span></summary>
          <div class="drawer-row">
            <label for="discord-stt-engine-select">文字起こし</label>
            <${SettingsSelect}
              id="discord-stt-engine-select"
              className="drawer-select discord-stt-engine-select"
              options=${STT_ENGINE_OPTIONS}
              value=${discordPrep.sttEngine ?? "whisper"}
              disabled=${discordLocked || prepSaving}
              onChange=${(/** @type {any} */ ev) => saveDiscordPrep({ sttEngine: (ev && ev.target ? ev.target.value : "") || null })}
            />
          </div>
          <${VisionHistorySettings} settings=${settings?.visionHistory} fetchImpl=${fetchImpl} report=${report} experience="discord" />
          <${LongTermIntuitionThreshold} venue="discord" label="長期的直観の感度" settings=${settings}
            saving=${streamPrepSaving} onSave=${preparation.saveLongTermIntuition} />
        </details>
        ${discordJoinErrorView.phase === "open" ? html`
          <div class="drawer-note discord-join-note">
            <span class="drawer-hint">${discordVenue ? DISCORD_OPEN_NOTE : STREAM_OPEN_NOTE_IN_DISCORD_PREP}</span>
          </div>
        ` : html`
          <div class="drawer-row discord-join prep-footer">
            <span class="drawer-hint">${discordJoinErrorView.noteText || "通話中は右のパネルで VC の出入り、読むチャットや見る窓の変更ができます。"}</span>
            <span class="err discord-join-error" role=${discordJoinErrorView.errorText ? "alert" : null}>${discordJoinErrorView.errorText}</span>
            <button class="btn-discord-join" type="button" disabled=${streamPrepSaving || discordJoin.disabled || prepSaving || visionLoading || visionSaving} aria-disabled=${discordJoinBusy || streamPrepSaving || discordJoin.disabled || prepSaving || visionLoading || visionSaving} onClick=${onDiscordJoin}>
              ${discordJoin.text}
            </button>
          </div>
        `}
      ` : html`
        <div class="drawer-note discord-unavailable-note">
          <span class="drawer-hint">${DISCORD_UNAVAILABLE_NOTE}</span>
        </div>
      `}
    </div>
  `;
}
