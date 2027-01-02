// @ts-check
import { windowChoice } from "../../view-logic/settings.mjs";
import { VisionHistorySettings } from "../vision-history-settings.mjs";
import { LongTermIntuitionThreshold, LongTermIntuitionToggle } from "./long-term-intuition.mjs";
import { VoiceIntuitionSettings } from "./voice-intuition.mjs";
import { WindowAudioSettings } from "../window-audio-settings.mjs";
import { html, useState, useEffect, useRef } from "../../vendor/htm.preact.standalone.mjs";
import {
  micDeviceListView,
  audioDeviceListView,
  initialDeviceSelection,
  savedDeviceSelection,
  visionTargetPostErrorText,
  audioDevicePostErrorText,
  channelPostErrorText,
  chatConnectErrorText,
  chatSourceSaveErrorText,
  STT_ENGINE_OPTIONS,
  sttEngineSelection,
  STREAM_LOCKED_INPUTS_NOTE
} from "../../view-logic/settings.mjs";
import { materialSummary } from "../../view-logic/preparation.mjs";
import { chatStatusView, channelStatusView, shouldRestoreChatSource, chatAutoConnectHint } from "../../view-logic/status.mjs";
import { voiceOutputLabel } from "../../view-logic/health.mjs";
import { commentBusyPostErrorText } from "../../view-logic/control.mjs";
import { streamStartView } from "../../view-logic/glance-meters.mjs";
import { channelFieldVisible } from "../../view-logic/role.mjs";
import { DISCORD_CHAT_HIDDEN_NOTE, DISCORD_OPEN_NOTE_IN_STREAM_PREP } from "../../view-logic/discord.mjs";
import { CommentBusySelect } from "../control-bar.mjs";
import { SettingsSelect } from "./select.mjs";
import { DrawerStatus } from "./shared.mjs";
import { DirectAudioToggle, ScreenOptions, WindowCaptureStatus, PREPARATION_CSS, readPreparationResponse } from "./preparation.mjs";

/** @param {import("./shared.mjs").PreparationProps & { preparation: ReturnType<typeof import("./preparation.mjs").usePreparation>, chatDisplay: any }} props */
export function StreamTab({
  activeCategory, settings, postJson, doFetch, applySnapshot, streamLocked, fetchImpl, saveStreamPrep, streamPrepSaving,
  preparation, chatDisplay
}) {
  const {
    pending, runOnce, winOptions, winSelected, setWinSelected, winEditedRef, report,
    loadWindows, savedWindow, streamPrep, discordVenue, saveDirectAudio, saveWindowAudio
  } = preparation;
  const inputsLocked = streamLocked;
  const winRevision = useRef(0);
  const audioRevision = useRef(0);
  // ── 配信の準備: マイク（lastDevice を初期選択）──
  const [micOptions, setMicOptions] = useState(/** @type {Array<{value:string;label:string}>} */ ([]));
  const [micSelected, setMicSelected] = useState("");
  const [sttSaving, setSttSaving] = useState(/** @type {string | null} */ (null));
  const [ocrSaving, setOcrSaving] = useState(/** @type {boolean | null} */ (null));
  // ── 配信の準備: 「配信を始める」（選んだマイク・文字起こしで始める）──
  const [startBusy, setStartBusy] = useState(false);
  const [startRequestError, setStartRequestError] = useState(""); // 要求そのものの失敗（通信・409）。理由の正は stream.error。
  // ── 配信の準備: 器 Channel（ロールに体があるときだけ出す）──
  const [channelUrl, setChannelUrl] = useState("");
  // ── 配信の準備: YouTube chat ──
  const [chatSource, setChatSource] = useState("");
  const chatSourceRef = useRef(""); //   復元判定用の現在値。
  const chatEditedRef = useRef(false); // 入力中は復元しない。
  // 欄に入れた値の保存（POST /api/chat/source）の最後の要求。「配信を始める」はこれが済んでから頼む（入れた直後に押しても
  // サーバがこの起動で入れた URL を知っている順にする・配信の組み直し 仕上げ）。
  const chatSaveRef = useRef(/** @type {Promise<unknown>} */ (Promise.resolve()));
  const [emptySource, setEmptySource] = useState(false);
  const [connectBusy, setConnectBusy] = useState(false);
  // ── 配信の準備: 声の出力先（保存した出力先を選んだ状態で出す・選び直したら上書きしない）──
  const [audioOptions, setAudioOptions] = useState(/** @type {Array<{value:string;label:string}>} */ ([]));
  const [audioSelected, setAudioSelected] = useState("");
  const audioEditedRef = useRef(false);
  // ── 配信の準備: 忙しい間のコメント（snapshot の commentBusy で controlled・エラー欄だけ持つ）──
  /** マイク一覧の取得（lastDevice を初期選択）。 */
  const loadDevices = () =>
    doFetch("/api/devices")
      .then(readPreparationResponse)
      .then((/** @type {any} */ j) => {
        const view = micDeviceListView(j);
        if (view.errorText) return report("audioDevice");
        setMicOptions(view.options);
        setMicSelected(initialDeviceSelection(view.options, j && j.lastDevice));
      })
      .catch((/** @type {unknown} */ e) => report("audioDevice", e));

  /** 出力デバイス一覧の取得（選択は下の effect が保存した出力先へ合わせる）。 */
  const loadAudioDevices = () => runOnce("audioDevices", () =>
    doFetch("/api/audio-devices")
      .then(readPreparationResponse)
      .then((/** @type {any} */ j) => {
        const view = audioDeviceListView(j);
        if (view.errorText) return report("audioDevice");
        setAudioOptions(view.options);
      })
      .catch((/** @type {unknown} */ e) => report("audioDevice", e)));

  // 初期ロード（独立 effect・並行）。コンポーネントは常時 mount なので 1 回だけ。
  useEffect(() => {
    loadDevices();
    loadAudioDevices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 声の出力先は選び直していなければ保存した値（一覧に無ければ先頭）へ合わせる。
  const savedAudioDevice = settings && settings.audioDevice ? settings.audioDevice.name ?? null : null;
  useEffect(() => {
    setAudioSelected((/** @type {string} */ current) => savedDeviceSelection(audioOptions, savedAudioDevice, current, audioEditedRef.current));
  }, [audioOptions, savedAudioDevice]);

  // 記憶済み source の入力欄復元（入力中と欄が非空のときは上書きしない = shouldRestoreChatSource 経由）。
  useEffect(() => {
    const source = settings && settings.chat ? settings.chat.source : null;
    if (
      shouldRestoreChatSource({
        edited: chatEditedRef.current,
        currentValue: chatSourceRef.current,
        source
      })
    ) {
      chatSourceRef.current = source;
      setChatSource(source);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const sttSelected = sttSaving ?? sttEngineSelection({ engine: streamPrep?.sttEngine }) ?? "whisper";
  const ocrEnabled = ocrSaving ?? (streamPrep?.ocrEnabled !== false);

  // ── ハンドラ（すべて「POST → view-logic で文言 → snapshot 適用」の同型フロー）──

  /** @param {string} engine */
  const saveStreamSttEngine = async (engine) => {
    setSttSaving(engine);
    try {
      await saveStreamPrep(() => postJson("/api/stream/stt-engine", { sttEngine: engine }));
    } catch (error) {
      report("stt", error);
    } finally {
      setSttSaving(null);
    }
  };

  /** @param {boolean} enabled */
  const saveStreamOcrEnabled = async (enabled) => {
    setOcrSaving(enabled);
    try {
      await saveStreamPrep(() => postJson("/api/stream/ocr-enabled", { enabled }));
    } catch (error) {
      report("screenOcr", error);
    } finally {
      setOcrSaving(null);
    }
  };

  /**
   * 「配信を始める」（配信の準備のタブ）。メイン画面の「配信を始める」と同じ場の関数（POST /api/stream/start）を通り、
   * ここで選んだマイクを渡す（文字起こしの方式は保存した配信設定を使う）。始められなかった理由はサーバの
   * stream.error（メイン画面の中央が正・ここにも同じ値を出す）。要求そのものの失敗（通信・409）だけここで持つ。
   */
  const onStart = () => {
    if (startBusy || streamPrepSaving || startView.startDisabled) return;
    const device = micSelected || null;
    setStartBusy(true);
    setStartRequestError("");
    // YouTube の欄に入れた値の保存が走っていれば、それが済んでから始める（この起動で入れた URL へ始めるがつなぐ）。
    Promise.resolve(chatSaveRef.current)
      .catch(() => {})
      .then(() => postJson("/api/stream/start", { device }))
      .then((/** @type {any} */ res) => {
        if (res.ok) {
          applySnapshot(res.j);
          return;
        }
        report("streamStart", res);
        if (res.j && res.j.state) applySnapshot(res.j.state);
        if (!(res.j && res.j.state && res.j.state.stream && res.j.state.stream.error)) {
          setStartRequestError("配信を始められない");
        }
      })
      .catch((/** @type {unknown} */ e) => report("streamStart", e))
      .then(() => setStartBusy(false));
  };

  /** Channel Set（token 秘匿 = 成功後に入力欄クリア）。 */
  const onChannelSet = () => runOnce("channel", () => {
    return postJson("/api/channel", { url: channelUrl || "" })
      .then((/** @type {any} */ res) => {
        const err = channelPostErrorText(res);
        if (err != null) {
          report("channel", res);
          return;
        }
        applySnapshot(res.j); // snapshot（redact 済み channel を含む）で状態を更新。
        setChannelUrl((/** @type {string} */ current) => current === channelUrl ? "" : current); //    生 URL（token）を入力欄に残さない。
      })
      .catch((/** @type {unknown} */ e) => report("channel", e));
  });

  /**
   * YouTube の欄に入れた値を保存する（欄の change = 入れ終えて欄を離れた・Enter のとき・POST /api/chat/source）。
   * 配信の組み直し 仕上げ（体験の素描 場面 3: 「URL を入れるだけで、Connect は配信を始めるがやる」）: この起動で入れた
   * URL は「配信を始める」がつなぐ。空にして離れたら「つながない」（保存した値も消す）。つなぎはしない（つなぐのは
   * 配信を始める か Connect）。場の途中も保存できる（欄は場の間も触れる）。
   */
  const onChatSourceCommit = () => {
    const source = chatSourceRef.current || "";
    const saving = postJson("/api/chat/source", { source })
      .then((/** @type {any} */ res) => {
        const err = chatSourceSaveErrorText(res);
        if (err != null) {
          report("chatSource", res);
          return;
        }
        if (source === chatSourceRef.current) chatEditedRef.current = false; // 保存した source への同期を再び許す。
        applySnapshot(res.j);
      })
      .catch((/** @type {unknown} */ e) => report("chatSource", e));
    chatSaveRef.current = saving;
  };

  /** Chat Connect（場の途中でも押せる・ふだんは場を開いてから URL を入れて押す）。 */
  const onChatConnect = () => {
    if (connectBusy) return;
    const source = chatSource || "";
    if (source.trim() === "") {
      setEmptySource(true);
      return;
    }
    setConnectBusy(true);
    postJson("/api/chat/connect", { source })
      .then((/** @type {any} */ res) => {
        const err = chatConnectErrorText(res);
        if (err != null) {
          report("chatConnect", res);
          return;
        }
        if (source === chatSourceRef.current) chatEditedRef.current = false; // 記憶済み source への同期を再び許す。
        applySnapshot(res.j);
      })
      .catch((/** @type {unknown} */ e) => report("chatConnect", e))
      .then(() => setConnectBusy(false));
  };

  /** Chat Disconnect（有効/無効は chatStatusView の state 駆動）。 */
  const onChatDisconnect = () => runOnce("chatDisconnect", () => {
    return doFetch("/api/chat/disconnect", { method: "POST" })
      .then(readPreparationResponse)
      .then((/** @type {any} */ j) => applySnapshot(j))
      .catch((/** @type {unknown} */ e) => report("chatDisconnect", e));
  });

  /** ゲームの窓の Set target。 */
  const onVisionSet = () => runOnce("visionTarget", () => {
    const revision = winRevision.current;
    return postJson("/api/vision-target", windowChoice(winOptions, winSelected || ""))
      .then((/** @type {any} */ res) => {
        const err = visionTargetPostErrorText(res);
        if (err != null) {
          report("visionTarget", res);
          return;
        }
        if (revision === winRevision.current) winEditedRef.current = false; // 保存した値に揃える。
        applySnapshot(res.j);
      })
      .catch((/** @type {unknown} */ e) => report("visionTarget", e));
  });

  /** 声の出力先の Set device（適用 = 常駐プレイヤーのその場再起動はサーバ側挙動）。 */
  const onAudioSet = () => runOnce("audioDevice", () => {
    const revision = audioRevision.current;
    return postJson("/api/audio-device", { name: audioSelected || "" })
      .then((/** @type {any} */ res) => {
        const err = audioDevicePostErrorText(res);
        if (err != null) {
          report("audioDevice", res);
          return;
        }
        if (revision === audioRevision.current) audioEditedRef.current = false; // 保存した値に揃える。
        applySnapshot(res.j);
      })
      .catch((/** @type {unknown} */ e) => report("audioDevice", e));
  });

  /**
   * 忙しい間のコメントの扱いの変更（配信の組み直し Domain E で運転のタブから配信の準備へ移した・POST /api/comment-busy）。
   * @param {any} ev
   */
  const onChangeCommentBusy = (ev) => {
    const policy = ev && ev.target ? ev.target.value : "hold";
    postJson("/api/comment-busy", { policy })
      .then((/** @type {any} */ res) => {
        const err = commentBusyPostErrorText(res);
        if (err != null) {
          report("commentBusy", res);
          return;
        }
        applySnapshot(res.j);
      })
      .catch((/** @type {unknown} */ e) => report("commentBusy", e));
  };

  const channelView = channelStatusView(settings && settings.channel);
  const chatView = chatStatusView(chatDisplay);
  const chatHint = chatAutoConnectHint(settings && settings.chat, settings && settings.stream);
  const statusLabels = new Map([
    ["not connected", "未接続"], ["live", "接続中"], ["dead", "停止"], ["retrying", "再試行中"],
    ["connecting", "接続処理中"], ["connected", "接続済み"], ["error", "エラー"], ["idle", "待機中"]
  ]);
  chatView.text = statusLabels.get(chatView.text) ?? chatView.text;
  if (settings?.channel?.body !== false) {
    const state = settings?.channel?.connection || "idle";
    channelView.text = settings?.channel?.configured ? [statusLabels.get(state) ?? state, settings.channel.url].filter(Boolean).join("　｜　") : "未設定";
  }
  const showChannel = channelFieldVisible(settings);
  const startView = streamStartView(settings && settings.stream, startRequestError);

  return html`
    <div id="cockpit-settings-panel-prepare" class="drawer-section prep-panel" data-settings-category="prepare" role="tabpanel" aria-labelledby="cockpit-settings-tab-prepare" hidden=${activeCategory !== "prepare"}>
      <h3>今回の配信</h3>
      <style>${PREPARATION_CSS}</style>
      <div class="drawer-row">
        <label for="chat-source">YouTube コメント</label>
        <input
          id="chat-source"
          type="text"
          placeholder="配信 URL・動画 ID・チャンネルの /live URL"
          autocomplete="off"
          spellcheck=${false}
          aria-invalid=${emptySource}
          value=${chatSource}
          onInput=${(/** @type {any} */ ev) => {
            const v = ev && ev.target ? ev.target.value : "";
            setEmptySource(false);
            chatEditedRef.current = true; // 入力中は記憶済み source で上書きしない。
            chatSourceRef.current = v;
            setChatSource(v);
          }}
          onChange=${onChatSourceCommit}
        />
        ${discordVenue ? null : html`
        <button class="btn-chat-connect" type="button" aria-disabled=${connectBusy} onClick=${onChatConnect}>
          接続
        </button>`}
        <button
          class="btn-chat-disconnect"
          type="button"
          disabled=${chatView.disconnectDisabled}
          aria-disabled=${chatView.disconnectDisabled || pending.has("chatDisconnect")} onClick=${onChatDisconnect}
        >
          切断
        </button>
      </div>
      <div class="drawer-note prep-chat-note">
        <${DrawerStatus} view=${chatView} />
        ${emptySource ? html`<span class="err" role="alert">URL または動画 ID を入力してください。</span>` : null}
        ${chatHint ? html`<span class="drawer-hint chat-auto-connect-hint">${chatHint}</span>` : null}
        ${discordVenue ? html`<span class="drawer-hint discord-chat-hidden-hint">${DISCORD_CHAT_HIDDEN_NOTE}</span>` : null}
      </div>
      ${showChannel ? html`
        <div class="drawer-row channel-row">
          <label for="channel-url">器（Channel）</label>
          <input
            id="channel-url"
            type="text"
            placeholder="ws://127.0.0.1:PORT/channel?token=..."
            autocomplete="off"
            spellcheck=${false}
            value=${channelUrl}
            onInput=${(/** @type {any} */ ev) => setChannelUrl(ev && ev.target ? ev.target.value : "")}
          />
          <button class="btn-channel-set" type="button" aria-disabled=${pending.has("channel")} onClick=${onChannelSet}>適用</button>
        </div>
        <div class="drawer-note">
          <${DrawerStatus} view=${channelView} />
        </div>
      ` : html`
        <div class="drawer-note channel-bodyless-note">
          <${DrawerStatus} view=${channelView} />
          <span class="drawer-hint">このロールは体を使わない（器の URL は要らない）</span>
        </div>
      `}
      <div class="drawer-row">
        <label for="vision-target-select">ゲームの窓</label>
        <${SettingsSelect}
          id="vision-target-select"
          className="drawer-select vision-target-select"
          options=${winOptions}
          value=${winSelected}
          onChange=${(/** @type {any} */ ev) => {
            winEditedRef.current = true;
            winRevision.current++;
            setWinSelected(ev && ev.target ? ev.target.value : "");
          }}
        />
        <button class="btn-vision-refresh" type="button" aria-disabled=${pending.has("windows")} onClick=${() => loadWindows()}>一覧を更新</button>
        <button class="btn-vision-target-set" type="button" aria-disabled=${pending.has("visionTarget")} onClick=${onVisionSet}>適用</button>
      </div>
      <div class="drawer-note">
        <span class="vision-target-status" title=${savedWindow}>
          <${WindowCaptureStatus} state=${settings?.windowCapture?.stream?.state} title=${savedWindow} />
          ${savedWindow}
        </span>
      </div>
      <h3>直感</h3>
      <${ScreenOptions} venue="stream" settings=${settings}
        saving=${streamPrepSaving} onSave=${preparation.saveScreenOption} />
      <${VoiceIntuitionSettings} venue="stream" settings=${settings}
        saving=${streamPrepSaving} onSave=${preparation.saveVoiceIntuition} />
      <${LongTermIntuitionToggle} venue="stream" settings=${settings}
        saving=${streamPrepSaving} onSave=${preparation.saveLongTermIntuition} />
      <details class="prep-material">
        <summary>モデルに渡すもの<span class="drawer-hint">${materialSummary(settings, ocrEnabled)}</span></summary>
        <${VisionHistorySettings} settings=${settings?.visionHistory} fetchImpl=${fetchImpl} report=${report} experience="stream" />
        <div class="drawer-row">
          <label for="stream-ocr-enabled">画面の文字起こし</label>
          <input id="stream-ocr-enabled" type="checkbox" checked=${ocrEnabled}
            disabled=${streamPrepSaving}
            onChange=${(/** @type {any} */ ev) => saveStreamOcrEnabled(ev.target.checked)} />
          <span class="prep-toggle-state">${ocrEnabled ? "ON" : "OFF"}</span>
        </div>
        <${DirectAudioToggle}
          experience="stream"
          enabled=${streamPrep?.directAudio?.stream}
          supported=${settings?.directAudioSupported}
          saving=${streamPrepSaving}
          onSave=${(/** @type {boolean} */ enabled) => saveDirectAudio("stream", enabled)}
        />
        <${WindowAudioSettings}
          experience="stream"
          enabled=${streamPrep?.windowAudio?.stream}
          supported=${settings?.directAudioSupported}
          targetTitle=${savedWindow}
          saving=${streamPrepSaving}
          save=${saveWindowAudio}
        />
      </details>
      <details class="prepare-more">
        <summary>詳細設定<span class="drawer-hint">マイク・音声の文字起こし・声の出力先・忙しい間のコメント・長期的直観の感度</span></summary>
        <div class="drawer-row">
          <label for="device-select">マイク</label>
          <${SettingsSelect}
            id="device-select"
            className="drawer-select device-select"
            options=${micOptions}
            value=${micSelected}
            disabled=${inputsLocked}
            onChange=${(/** @type {any} */ ev) => setMicSelected(ev && ev.target ? ev.target.value : "")}
          />
        </div>
        <div class="drawer-row">
          <label for="stt-engine-select">音声の文字起こし</label>
          <${SettingsSelect}
            id="stt-engine-select"
            className="drawer-select stt-engine-select"
            options=${STT_ENGINE_OPTIONS}
            value=${sttSelected}
            disabled=${inputsLocked || streamPrepSaving}
            onChange=${(/** @type {any} */ ev) => saveStreamSttEngine(ev.target.value)}
          />
        </div>
        <div class="drawer-note">
          ${inputsLocked ? html`<span class="drawer-hint">${STREAM_LOCKED_INPUTS_NOTE}</span>` : null}
        </div>
        <div class="drawer-row">
          <label for="audio-device-select">声の出力先</label>
          <${SettingsSelect}
            id="audio-device-select"
            className="drawer-select audio-device-select"
            options=${audioOptions}
            value=${audioSelected}
            onChange=${(/** @type {any} */ ev) => {
              audioEditedRef.current = true;
              audioRevision.current++;
              setAudioSelected(ev && ev.target ? ev.target.value : "");
            }}
          />
          <button class="btn-audio-refresh" type="button" aria-disabled=${pending.has("audioDevices")} onClick=${() => loadAudioDevices()}>
            一覧を更新
          </button>
          <button class="btn-audio-device-set" type="button" aria-disabled=${pending.has("audioDevice")} onClick=${onAudioSet}>適用</button>
        </div>
        <div class="drawer-note">
          <span class="audio-device-status">${voiceOutputLabel(settings && settings.audioDevice)}</span>
        </div>
        <div class="drawer-row">
          <${CommentBusySelect} commentBusy=${settings && settings.commentBusy} onChange=${onChangeCommentBusy} />
        </div>
        <div class="drawer-note">マイクは配信開始時に使います。文字起こしとコメントの扱いは自動保存されます。</div>
        <${LongTermIntuitionThreshold} venue="stream" label="長期的直観の感度" settings=${settings}
          saving=${streamPrepSaving} onSave=${preparation.saveLongTermIntuition} />
      </details>
      ${startView.phase === "open" ? html`
        <div class="drawer-note prepare-start-note">
          <span class="drawer-hint">${discordVenue ? DISCORD_OPEN_NOTE_IN_STREAM_PREP : "配信中（終えるときは下の帯の「配信を終える」）"}</span>
        </div>
      ` : html`
        <div class="drawer-row prepare-start prep-footer">
          <span class="drawer-hint">${startView.noteText || "スイッチは自動保存されます。"}</span>
          <span class="err start-error" role=${startView.errorText ? "alert" : null}>${startView.errorText}</span>
          <button class="btn-start" type="button" disabled=${streamPrepSaving || startView.startDisabled} aria-disabled=${startBusy || streamPrepSaving || startView.startDisabled} onClick=${onStart}>
            ${startView.startText}
          </button>
        </div>
      `}
    </div>
  `;
}
