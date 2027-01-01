import { createSpeechSentencePlayback } from "../mind/speech-sentence-playback.mjs";
import { connectChannel } from "./channel-client.mjs";
import { createNeutralObservers, undelivered } from "./neutral-channel.mjs";

/**
 * 初回 sendSpeech で接続し、成功した接続をキャッシュする lazy チャネル（S3 設計判断・ヘッダ注記）。
 * 接続失敗はキャッシュせず throw（次回 fire で再試行）。close() は接続済みのときだけ畳む。
 *
 * S3 追撃 domain-c: URL を**後から設定/変更**できる（操縦席入力）。setUrl(url) で URL を差し替えると
 * 既存の接続キャッシュを破棄し、次回 fire で新 URL に再接続する（旧接続は best-effort で畳む）。
 * URL 未設定（null）で sendSpeech は**明示エラー**（操縦席で URL を入れる前の発火を弾く）。
 *
 * @param {string | null | undefined} url  初期 Channel URL（`ws://127.0.0.1:<port>/channel?token=..`）。
 *   未設定（null/undefined/空）なら操縦席から setUrl されるまで sendSpeech はエラー。
 * @param {object} [options]
 * @param {typeof connectChannel} [options.connectImpl]  接続実装（テスト注入・既定 connectChannel）。
 * @param {typeof createSpeechSentencePlayback} [options.createMotion]  発話モーション判定のテスト差し替え口。
 * @param {(event: string, fields?: Record<string, unknown>) => void} [options.onTrace] passive diagnostics hook.
 * @returns {{
 *   gazeTarget: () => import("./channel-client.mjs").GazeTarget | null;
 *   sendNeutral: (request: import("./neutral-channel.mjs").NeutralRequest, expectedConnectionGeneration?: number) => Promise<import("./neutral-channel.mjs").NeutralOutcome>;
 *   onNeutralGesture: (listener: (event: import("./neutral-channel.mjs").NeutralGesture) => void) => () => void;
 *   onSpeechMotionAccepted: (listener: (motion: {performanceId:string, attentionTargetId:string}) => void) => () => void;
 *   sendSpeech: (timeline: unknown) => Promise<any>;
 *   openSpeech: (utteranceId: string) => Promise<any>;
 *   appendSpeech: (utteranceId: string, timeline: unknown) => Promise<any>;
 *   endSpeech: (utteranceId: string) => Promise<any>;
 *   sendEnvelope: (intent: unknown) => Promise<any>;
 *   sendSet: (intent: unknown) => Promise<any>;
 *   setUrl: (next: string | null | undefined) => void;
 *   getUrl: () => string | null;
 *   connectionStatus: () => string;
 *   connectionGeneration: () => number;
 *   acceptedConnectionGeneration: () => number;
 *   speechSentencePlayback: () => ReturnType<typeof createSpeechSentencePlayback>;
 *   connect: () => Promise<void>;
 *   close: () => Promise<void>;
 * }}
 */
export function createLazyChannel(url, options = {}) {
  const connectImpl = options.connectImpl ?? connectChannel;
  const createMotion = options.createMotion ?? createSpeechSentencePlayback;
  const onTrace = options.onTrace;
  let currentUrl = typeof url === "string" && url.length > 0 ? url : null;
  const neutralObservers = createNeutralObservers();
  const performanceListeners = new Set();
  /** @type {ReturnType<typeof connectChannel> | null} */
  let channelPromise = null;
  /** @type {"unset" | "idle" | "connecting" | "connected" | "error"} */
  let connState = currentUrl == null ? "unset" : "idle";
  let connectionGeneration = 0;
  let connectedChannel = null;
  let gaze = null;
  let speechMotion = null;
  const retireSpeechMotion = () => {
    connectedChannel = null;
    gaze = null;
    const previous = speechMotion;
    speechMotion = null;
    void previous?.retire();
  };

  const ensure = () => {
    if (currentUrl == null) {
      // URL 未設定で sendSpeech は明示エラー（操縦席で URL を入れる前の発火を弾く）。
      return Promise.reject(
        new Error("createLazyChannel: channel URL is not set (set it in the cockpit before firing).")
      );
    }
    if (channelPromise == null) {
      connState = "connecting";
      connectionGeneration += 1;
      const generation = connectionGeneration;
      const pending = Promise.resolve(connectImpl(currentUrl, {
        connectionGeneration: generation,
        onTrace(event, fields) {
          if (event === "channel.close" && channelPromise && connectionGeneration === generation) {
            invalidateExact(channelPromise, { code: "channel_closed" });
          }
          onTrace?.(event, fields);
        }
      }))
        .then((channel) => {
          if (channelPromise === pending) {
            connState = "connected";
            connectedChannel = channel;
            channel.onNeutralGesture?.((event) => {
              if (channelPromise === pending) neutralObservers.emit(event);
            });
          }
          return channel;
        })
        .catch((error) => {
          // A superseded URL/connection must never clear a newer cache.
          if (channelPromise === pending) {
            channelPromise = null; // 失敗は非キャッシュ = 次回 fire で再接続を試みる。
            connState = "error";
            retireSpeechMotion();
          }
          throw error;
        });
      channelPromise = pending;
    }
    return channelPromise;
  };

  const terminalConnectionCodes = new Set([
    "channel_closed",
    "channel_socket_error",
    "channel_send_failed",
    "reply_timeout"
  ]);
  const invalidateExact = (pending, error) => {
    if (channelPromise !== pending || !terminalConnectionCodes.has(error?.code)) return;
    channelPromise = null;
    connState = "error";
    retireSpeechMotion();
    Promise.resolve(pending)
      .then((channel) => channel.close())
      .catch(() => {});
  };
  const delegate = async (method, ...values) => {
    const pending = ensure();
    const channel = await pending;
    try {
      return await channel[method](...values);
    } catch (error) {
      // Never retry an ambiguous request. Only retire the exact failed cached
      // generation; the next Fire/request is allowed to connect once afresh.
      invalidateExact(pending, error);
      throw error;
    }
  };

  return {
    // Only an already open connection can receive a short-lived screen reflex.
    gazeTarget() {
      const target = connectedChannel?.gazeTarget?.();
      if (!target) return null;
      if (gaze?.target !== target) {
        const current = () => connectedChannel?.gazeTarget?.() === target;
        gaze = { target, async send(request) {
          if (!current()) return "undelivered";
          const result = await target(request);
          return current() ? result : "undelivered";
        } };
      }
      return gaze.send;
    },
    onNeutralGesture: neutralObservers.subscribe,
    onSpeechMotionAccepted(listener) {
      performanceListeners.add(listener);
      return () => { performanceListeners.delete(listener); };
    },
    // Neutral updates never open a socket, queue behind a handshake or retry a stale scene.
    async sendNeutral(request, expectedConnectionGeneration = connectionGeneration) {
      const pending = channelPromise;
      const generation = expectedConnectionGeneration;
      const retired = () => undelivered(generation, "channel_retired");
      if (generation !== connectionGeneration) return retired();
      if (!pending || connState !== "connected") return undelivered(generation, "channel_not_connected");
      const channel = await pending;
      if (channelPromise !== pending) return retired();
      if (!channel.sendNeutral) return { result: "unsupported", connectionGeneration: generation, code: "unknownKind" };
      const outcome = await channel.sendNeutral(request);
      return channelPromise === pending ? outcome : retired();
    },
    async sendSpeech(timeline) {
      return delegate("sendSpeech", timeline);
    },
    /**
     * intent.speechStream（声の差し替え Wave 2・発話の流し込み）。sendSpeech と同型に ensure()→接続へ委譲。
     * 同じ接続の上で呼んだ順に送られる（open → append… → end）。
     * @param {string} utteranceId
     */
    async openSpeech(utteranceId) {
      return delegate("openSpeech", utteranceId);
    },
    /** @param {string} utteranceId @param {unknown} timeline */
    async appendSpeech(utteranceId, timeline) {
      return delegate("appendSpeech", utteranceId, timeline);
    },
    /** @param {string} utteranceId */
    async endSpeech(utteranceId) {
      return delegate("endSpeech", utteranceId);
    },
    /**
     * 指定スロットの intent.envelope を sendSpeech と同じ接続で送る。
     * @param {unknown} intent
     */
    async sendEnvelope(intent) {
      return delegate("sendEnvelope", intent);
    },
    /**
     * intent.set を送る（S6 barge-in の口閉じ）。sendSpeech/sendEnvelope と同型に ensure()→接続へ委譲。
     * orchestrator の interrupt() が mouth-open へ value=0 を着弾させるために呼ぶ。
     * @param {unknown} intent
     */
    async sendSet(intent) {
      return delegate("sendSet", intent);
    },
    /**
     * URL を後から設定/変更する。変更時は既存接続キャッシュを破棄（次回 fire で新 URL に再接続）。
     * 同一 URL は現状維持（接続を切らない）。空/null はクリア（以後 sendSpeech は明示エラー）。
     * @param {string | null | undefined} next
     */
    setUrl(next) {
      const normalized = typeof next === "string" && next.length > 0 ? next : null;
      if (normalized === currentUrl) return;
      const previous = channelPromise;
      channelPromise = null;
      retireSpeechMotion();
      currentUrl = normalized;
      connState = normalized == null ? "unset" : "idle";
      if (previous) {
        // 旧接続は畳む（未接続/接続失敗なら畳むものはない）。fire 経路をブロックしないよう非同期に。
        Promise.resolve(previous)
          .then((channel) => channel.close())
          .catch(() => {});
      }
    },
    /** 現在の URL（生・内部用。UI/ログには redactToken を通すこと）。 */
    getUrl() {
      return currentUrl;
    },
    /** 接続の現況（unset/idle/connecting/connected/error）。操縦席の状態表示用。 */
    connectionStatus() {
      return connState;
    },
    connectionGeneration() {
      return connectionGeneration;
    },
    /**
     * This accepted Fire's exact logical connection generation. A cached
     * connection keeps its generation; an idle proxy reserves the one ensure()
     * will allocate on that Fire's first send without connecting early.
     */
    acceptedConnectionGeneration() {
      return channelPromise == null ? connectionGeneration + 1 : connectionGeneration;
    },
    speechSentencePlayback() {
      if (!speechMotion) {
        const motion = createMotion({
          channel: {
            async resolveMotionSource() {
              if (speechMotion !== motion) return null;
              const pending = ensure();
              const channel = await pending;
              return speechMotion === motion && channelPromise === pending ? channel : null;
            },
            async sendMotion(intent) {
              // Only the venue present at dispatch may observe a late play reply.
              const listeners = intent.op === "play" ? [...performanceListeners] : [];
              const pending = channelPromise ?? (intent.op === "begin" && speechMotion === motion ? ensure() : null);
              const retiredError = () => Object.assign(new Error("Speech motion connection retired."), { code: "channel_motion_retired" });
              if (!pending || speechMotion !== motion) throw retiredError();
              const channel = await pending.catch((error) => {
                throw Object.assign(new Error("Speech motion connection did not open.", { cause: error }), {
                  code: typeof error?.code === "string" ? error.code : "channel_motion_connect_failed",
                  diagnosticStage: "control_channel.preflight"
                });
              });
              const current = () => speechMotion === motion && channelPromise === pending &&
                channel.bodyRevision === intent.bodyRevision;
              if (!current()) throw retiredError();
              try {
                const reply = await channel.sendMotion(intent);
                if (reply?.result === "accepted" && current()) {
                  for (const listener of listeners) {
                    if (!performanceListeners.has(listener)) continue;
                    try {
                      Promise.resolve(listener({
                        performanceId: intent.performanceId, attentionTargetId: intent.attentionTargetId
                      })).catch(() => {});
                    } catch {
                      // A passive observer cannot change speech delivery.
                    }
                  }
                }
                return reply;
              } catch (error) {
                if (current()) invalidateExact(pending, error);
                throw error;
              }
            }
          }
        });
        speechMotion = motion;
      }
      return speechMotion;
    },
    /**
     * 今の URL で器につないでおく（配信の組み直し Domain D:「配信を始める」で体のあるロールの器を確かめる口）。
     * つながっていればそのまま。URL が無い・つながらない（runtime-player が起動していない・channel が開いていない・
     * hello が来ない）なら投げる（失敗は非キャッシュ = 次の始める / Fire でもう一度つなぐ）。
     * @returns {Promise<void>}
     */
    async connect() {
      await ensure();
    },
    /**
     * 接続を畳む。URL はそのまま残し、次の送信（か connect）でつなぎ直せる（配信の組み直し Domain D: 場の終わりで畳み、
     * 次の場の始まりでつなぐ）。
     */
    async close() {
      retireSpeechMotion();
      if (channelPromise == null) return;
      const pending = channelPromise;
      channelPromise = null;
      connState = currentUrl == null ? "unset" : "idle";
      try {
        const channel = await pending;
        await channel.close();
      } catch {
        // 未接続（接続失敗）だった場合は畳むものがない。
      }
    }
  };
}

/** 体のあるロールで器の URL が無いまま発火したときの断りの文面（今と同じ）。 */
export const CHANNEL_URL_NOT_SET_MESSAGE = "Channel URL is not set — set it in the cockpit (Channel field) before firing.";

/**
 * 受理する Fire の器を決める（配信の組み直し Domain C・stream-restructure.md §4）。
 *  - 体あり: 今どおり、器の URL が無ければ断る（受理しない）。器（lazyChannel）と受理の時点の URL を返す。
 *  - 体なし: 器を使わない。URL の有無を見ず、器は渡さない（channel: null）。運び手は手元の再生器だけで鳴らす。
 * @param {object} options
 * @param {boolean} options.body  受理の時点のロールの体の有無。
 * @param {{ getUrl: () => string | null }} options.channel  器（lazyChannel）。
 * @returns {{ body: boolean; channel: any | null; channelUrl: string | null }}
 */
export function resolveFireChannel({ body, channel }) {
  if (body === false) return { body: false, channel: null, channelUrl: null };
  const channelUrl = channel.getUrl();
  if (channelUrl == null) throw new Error(CHANNEL_URL_NOT_SET_MESSAGE);
  return { body: true, channel, channelUrl };
}
