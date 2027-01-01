// @ts-check
/**
 * 操縦チャネルクライアント（S1 Domain B）— apps/soul/agent。
 *
 * 器（runtime-player）の Control Channel へ WebSocket で接続し、intent.speech を送る薄い
 * クライアント。参照ドライバ `apps/soul/reference-driver/reference-driver.mjs` の connect /
 * sendSpeech を**写経**したもの（依存ゼロ・Node 組み込み `WebSocket`・器コードは import しない・
 * 会話は WS 越しのみ）。C6 で確立した作法をそのまま踏襲する:
 *
 *   1. open → `server.hello` を 4 秒待つ（不着は throw）。
 *   2. hello.payload.supportedKinds に必須 kind（既定 `intent.speech` + `intent.envelope`）が
 *      あるか照合（無ければ throw）。
 *   3. `{ v:1, id, kind:"intent.speech"|"intent.envelope", payload }` を送り、`replyTo` 相関で
 *      accepted/rejected を受ける（4 秒タイムアウト）。
 *   4. server.hello 後は server.capabilities・neutral.gesture・応答を扱い、未知イベントは黙殺する。
 *   5. url の token はログ・レポートで redact する。
 *
 *  intent.envelope は個別のスロットを時間指定で動かす汎用の操作。
 *  payload は { slotId, peak, attackMs, sustainMs, decayMs }。既定の接続にはこの操作への対応が必要。
 *
 * ── S6: intent.set の追加（barge-in の口閉じ送出路）───────────────────────────
 *  sendSet を参照ドライバ `reference-driver.mjs` の sendIntent から写経して足す（payload
 *  `{ slotId, value, ttlMs? }`・replyTo 相関は sendSpeech/sendEnvelope と同型）。barge-in で
 *  mouth-open へ value=0 を着弾させ speech タイムラインを強制 release（口を閉じる）ために使う
 *  （inventory §2・器コード/契約 JSON は不変＝器は C5 から intent.set を広告済み・送出路を魂側に
 *  足すだけ）。**既定 requiredKinds は変えない**（intent.set 非広告の相手でも接続は張れる＝口閉じは
 *  best-effort・S1〜S5 の接続契約に無影響）。
 *
 * ── 声の差し替え Wave 1: intent.speechStream の追加（口の時間割の流し込み）──────────
 *  openSpeech / appendSpeech / endSpeech を足す（payload `{ op:"open"|"append"|"end",
 *  utteranceId, timeline? }`・replyTo 相関は sendSpeech と同型・返りも sendSpeech と同じ形）。
 *  1 発話 = open → append×N → end。t=0 は器が open を受理した時刻、timeMs は発話内で単調増加、
 *  append 1 回 512 要素・発話全体 4096 要素まで（器が invalidPayload で拒否）。別 utteranceId の
 *  append/end は器が accepted のまま無視する（古い発話の残り）。口の強制 release（sendSet で
 *  mouth-open=0）で流し込み中の発話も止まる。既定 requiredKinds に `intent.speechStream` を
 *  加える（非対応の器には接続時に fail-fast）。append は intent.speech と同じ送信前サイズ上限を通す。
 *
 * 契約の正は `apps/runtime-player/src/main/control-channel/contract/channel-exchange-examples.json`
 * の speechPath / envelopePath / server.hello / rejections。
 */

import { performance } from "node:perf_hooks";
import { createNeutralClient } from "./neutral-channel.mjs";

const HELLO_TIMEOUT_MS = 4000;
const REPLY_TIMEOUT_MS = 4000;
// A generous circuit breaker for corrupted/runaway speech envelopes, not a
// normal sentence-size limit. The previous 4 KiB cap rejected an observed,
// otherwise valid 4,149-byte Japanese sentence, so both channel endpoints use
// 64 KiB while preserving local preflight and clean partial-delivery recovery.
const SPEECH_ENVELOPE_UTF8_CAP = 64 * 1024;

/**
 * @typedef {{op:"set", generation:number, seq:number, x:number, y:number, strength:number, ttlMs:number}
 *   | {op:"clear", generation:number, seq:number}} GazeRequest
 * @typedef {(request: GazeRequest) => Promise<"accepted"|"rejected"|"undelivered">} GazeTarget
 */

/**
 * 1 本の接続を張り、server.hello を照合し、intent.speech を送るハンドルを返す。
 * @param {string} url  `ws://127.0.0.1:<port>/channel?token=<token>`。
 * @param {object} [options]
 * @param {typeof WebSocket} [options.WebSocketImpl]  WebSocket の差し替え（既定 globalThis.WebSocket）。
 * @param {string[]} [options.requiredKinds]  hello に必須の supportedKinds
 *   （既定 ["intent.speech", "intent.envelope", "intent.speechStream"]＝発話 + スロット操作 + 口の
 *   時間割の流し込み。器は声の差し替え Wave 1 から 3 つとも広告する）。
 * @param {number} [options.helloTimeoutMs]  hello 待ち（既定 4000）。
 * @param {number} [options.replyTimeoutMs]  応答待ち（既定 4000）。
 * @param {(event: string, fields?: Record<string, unknown>) => void} [options.onTrace]
 *   Passive local diagnostics hook. It receives no payload/body text.
 * @param {number} [options.connectionGeneration] lazy connection generation for correlation.
 * @returns {Promise<{
 *   sendNeutral: (request: import("./neutral-channel.mjs").NeutralRequest) => Promise<import("./neutral-channel.mjs").NeutralOutcome>;
 *   onNeutralGesture: (listener: (event: import("./neutral-channel.mjs").NeutralGesture) => void) => () => void;
 *   sendMotion: (intent: { op: string; bodyRevision?: number; [key: string]: unknown }) => Promise<{ result: string; error: unknown; rttMs: number }>;
 *   sendSpeech: (timeline: unknown) => Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>;
 *   sendEnvelope: (intent: { slotId: string; peak: number; attackMs: number; sustainMs: number; decayMs: number }) => Promise<{ result: string; error: unknown; rttMs: number }>;
 *   sendSet: (intent: { slotId: string; value: number; ttlMs?: number }) => Promise<{ result: string; error: unknown; rttMs: number }>;
 *   openSpeech: (utteranceId: string) => Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>;
 *   appendSpeech: (utteranceId: string, timeline: unknown) => Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>;
 *   endSpeech: (utteranceId: string) => Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>;
 *   close: () => Promise<void>;
 *   consumeUnknownEventCount: () => number;
 *   supportedKinds: string[];
 *   readonly bodyRevision: number | undefined;
 *   gazeTarget: () => GazeTarget | null;
 *   speechMotions: ReturnType<typeof readSpeechMotionCatalog>;
 * }>}
 */
export async function connectChannel(url, options = {}) {
  const WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket;
  if (typeof WebSocketImpl !== "function") {
    throw new TypeError("no WebSocket implementation available (pass options.WebSocketImpl).");
  }
  const requiredKinds = options.requiredKinds ?? ["intent.speech", "intent.envelope", "intent.speechStream"];
  const helloTimeoutMs = options.helloTimeoutMs ?? HELLO_TIMEOUT_MS;
  const replyTimeoutMs = options.replyTimeoutMs ?? REPLY_TIMEOUT_MS;
  const onTrace = options.onTrace;
  const connectionGeneration = options.connectionGeneration ?? 0;
  const neutral = createNeutralClient(connectionGeneration);
  const trace = (event, fields = {}) => {
    if (typeof onTrace !== "function") return;
    try {
      onTrace(event, { connectionGeneration, ...fields });
    } catch {
      // Passive diagnostics must never alter Control Channel behavior.
    }
  };

  const socket = new WebSocketImpl(url);
  const connectionStartedAt = performance.now();
  trace("channel.connect.started");
  const pending = new Map(); // id -> { resolve, reject, t0 }
  /** @type {Set<string> | undefined} */
  let helloKinds;
  /** @type {number | undefined} */
  let bodyRevision;
  /** @type {ReturnType<typeof readSpeechMotionCatalog>} */
  let speechMotions = null;
  const kindsOf = payload => new Set(Array.isArray(payload?.supportedKinds) ? payload.supportedKinds : []);
  let supported = new Set();
  /** @type {GazeTarget | null} */
  let gaze = null;
  let helloResolve;
  let helloReject;
  const helloPromise = new Promise((resolve, reject) => {
    helloResolve = resolve;
    helloReject = reject;
  });
  let unknownEventCount = 0;
  let idCounter = 0;

  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      // 非 JSON = 未知イベント → 黙殺（寛容規則 §3.5）。
      unknownEventCount += 1;
      return;
    }

    if (message && message.kind === "server.hello") {
      if (helloKinds) return;
      helloKinds = supported = kindsOf(message.payload);
      const revision = message.payload?.bodyRevision;
      if (revision === undefined) {
        speechMotions = readSpeechMotionCatalog(message.payload?.speechMotions);
      } else if (Number.isSafeInteger(revision) && revision >= 0) {
        bodyRevision = revision;
        if (supported.has("intent.motion")) speechMotions = readSpeechMotionCatalog(message.payload.speechMotions);
      }
      helloResolve();
      return;
    }

    if (message?.kind === "server.capabilities") {
      const next = message.payload;
      if (bodyRevision === undefined || message.v !== 1 || next?.protocol !== 1 ||
          !Number.isSafeInteger(next.bodyRevision) || next.bodyRevision <= bodyRevision) return;
      // Once the body changes, even an unreadable replacement must revoke the old catalog.
      bodyRevision = next.bodyRevision;
      gaze = null;
      supported = kindsOf(next);
      speechMotions = supported.has("intent.motion") ? readSpeechMotionCatalog(next.speechMotions) : null;
      return;
    }

    if (message?.kind === "neutral.gesture") {
      neutral.receive(message);
      return;
    }

    if (message && typeof message.replyTo === "string") {
      const waiter = pending.get(message.replyTo);
      if (waiter === undefined) {
        // 相関先の無い応答 = 未知イベント扱いで黙殺。
        unknownEventCount += 1;
        return;
      }
      pending.delete(message.replyTo);
      if (waiter.kind === "intent.neutral") {
        if (message.v !== 1 || (message.result === "accepted" && message.error !== undefined)) {
          waiter.reject(diagnosticError("Invalid neutral reply.", "invalid_reply", "control_channel.reply"));
          return;
        }
        if (message.result === "accepted") neutral.accepted(waiter.payload);
      }
      const outcome = {
        result: message.result,
        error: message.error ?? null,
        rttMs: performance.now() - waiter.t0,
        ...(isSpeechKind(waiter.kind)
          ? { requestId: message.replyTo, serializedUtf8Bytes: waiter.serializedUtf8Bytes }
          : {})
      };
      trace("channel.request.reply", {
        requestId: message.replyTo,
        kind: waiter.kind,
        result: typeof message.result === "string" ? message.result : null,
        errorCode:
          outcome.error && typeof outcome.error === "object" && typeof outcome.error.code === "string"
            ? outcome.error.code
            : null,
        rttMs: outcome.rttMs
      });
      waiter.resolve(outcome);
      return;
    }

    // それ以外の未知 kind のサーバイベントは無視する義務（クライアント側の寛容規則 §3.5）。
    unknownEventCount += 1;
  });

  const closedError = diagnosticError("Control Channel socket closed unexpectedly.", "channel_closed", "control_channel.close");
  socket.addEventListener("close", () => {
    neutral.close();
    trace("channel.close");
    helloReject(closedError);
    for (const waiter of pending.values()) {
      waiter.reject(closedError);
    }
    pending.clear();
  });
  socket.addEventListener("error", () => {
    trace("channel.socket.error");
    helloReject(diagnosticError("Control Channel socket error.", "channel_socket_error", "control_channel.socket"));
  });

  // A failed open can also reject hello before we start awaiting it.
  void helloPromise.catch(() => {});
  try {
    await withTimeout(waitForOpen(socket), helloTimeoutMs, "socket open", "channel_open_timeout", "control_channel.open_timeout");
    trace("channel.opened");
    await withTimeout(helloPromise, helloTimeoutMs, "server.hello", "server_hello_timeout", "control_channel.hello_timeout");
    const missing = requiredKinds.filter((kind) => !helloKinds?.has(kind));
    if (missing.length > 0) {
      throw new Error(
        `server.hello is missing required supportedKinds: ${missing.join(", ")}`
      );
    }
  } catch (error) {
    // The caller never gets a handle for a failed handshake.
    try { socket.close(); } catch { /* already closed */ }
    throw error;
  }
  trace("channel.hello", { supportedKindCount: supported.size, durationMs: performance.now() - connectionStartedAt });

  const sendRequest = (kind, payload, label, extra = {}) => {
    const id = `req-${(idCounter += 1)}`;
    const envelope = { v: 1, id, kind, payload };
    const serialized = JSON.stringify(envelope);
    const serializedUtf8Bytes = Buffer.byteLength(serialized, "utf8");
    if (kind === "intent.neutral" && serializedUtf8Bytes > SPEECH_ENVELOPE_UTF8_CAP) {
      throw diagnosticError("Neutral request exceeds the channel limit.", "neutral_envelope_oversize", "control_channel.preflight");
    }
    // Preflight the exact text that would be passed to socket.send().  Do this
    // before registering a pending reply: oversize is local, never reaches the
    // Runtime, and must not make this otherwise healthy connection unusable.
    if (isSpeechKind(kind) && serializedUtf8Bytes > SPEECH_ENVELOPE_UTF8_CAP) {
      const failure = diagnosticError(
        `${kind} envelope is ${serializedUtf8Bytes} UTF-8 bytes; safety cap is ${SPEECH_ENVELOPE_UTF8_CAP}.`,
        "speech_envelope_oversize",
        "control_channel.preflight"
      );
      trace("channel.request.preflight_rejected", {
        requestId: id,
        kind,
        serializedUtf8Bytes,
        configuredUtf8Cap: SPEECH_ENVELOPE_UTF8_CAP,
        ...extra,
        failureCode: failure.code
      });
      throw failure;
    }
    const t0 = performance.now();
    const settled = new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, t0, kind, serializedUtf8Bytes,
        ...(kind === "intent.neutral" ? { payload: { op: payload?.op, generation: payload?.generation } } : {}) });
    });
    trace("channel.request.send", {
      requestId: id,
      kind,
      serializedUtf8Bytes,
      ...extra
    });
    try {
      socket.send(serialized);
    } catch (error) {
      pending.delete(id);
      const failure = withDiagnostic(error, "channel_send_failed", "control_channel.send");
      trace("channel.request.send_failed", { requestId: id, kind, failureName: failure.name, failureCode: failure.code });
      throw failure;
    }
    return withTimeout(settled, replyTimeoutMs, label, "reply_timeout", "control_channel.reply_timeout").catch((error) => {
      // A close/timeout can mean Runtime accepted the request but its reply was
      // lost. Do not leave it eligible for a late reply and, critically, do not
      // retry here: the caller gets one explicit ambiguous failure instead.
      pending.delete(id);
      const failure = /** @type {any} */ (error);
      trace("channel.request.failed", {
        requestId: id,
        kind,
        failureName: failure instanceof Error ? failure.name : typeof failure,
        failureCode: typeof failure?.code === "string" ? failure.code : null,
        failureStage: typeof failure?.diagnosticStage === "string" ? failure.diagnosticStage : "control_channel.reply"
      });
      throw failure;
    });
  };

  return {
    get bodyRevision() { return bodyRevision; },
    get speechMotions() { return speechMotions; },
    gazeTarget() {
      if (socket.readyState !== 1 || bodyRevision === undefined || !supported.has("intent.gaze")) return null;
      // A capture can finish after a body change. Never relabel it for the new body.
      const revision = bodyRevision;
      return gaze ??= async request => {
        if (socket.readyState !== 1 || revision !== bodyRevision) return "undelivered";
        try {
          const payload = { ...request, bodyRevision: revision };
          const reply = await sendRequest("intent.gaze", payload, "gaze reply");
          if (revision !== bodyRevision || socket.readyState !== 1) return "undelivered";
          return reply.result === "accepted" ? "accepted" : "rejected";
        } catch {
          // A missed reflex must neither retry nor retire the shared speech connection.
          return "undelivered";
        }
      };
    },
    onNeutralGesture: neutral.onNeutralGesture,
    sendNeutral(request) {
      return neutral.deliver(socket.readyState === 1, supported.has("intent.neutral"),
        () => sendRequest("intent.neutral", request, "neutral reply"));
    },
    async sendMotion(intent) {
      if (!supported.has("intent.motion")) {
        throw diagnosticError("Runtime Player does not support speech motion.", "channel_motion_unsupported", "control_channel.preflight");
      }
      if (socket.readyState !== 1) {
        throw diagnosticError("Control Channel socket is closed before the motion request.",
          "channel_closed", "control_channel.preflight");
      }
      if (intent.bodyRevision !== undefined && intent.bodyRevision !== bodyRevision) {
        throw diagnosticError("Speech motion body changed.", "channel_motion_retired", "control_channel.preflight");
      }
      return sendRequest("intent.motion", bodyRevision === undefined ? intent : { ...intent, bodyRevision }, "speech motion reply");
    },
    /**
     * intent.speech を 1 本送り、replyTo 相関で accepted/rejected を受ける。
     * @param {unknown} timeline  buildSpeechTimeline の返り timeline（`{timeMs,vowel,s}[]`）。
     * @returns {Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>}
     */
    async sendSpeech(timeline) {
      const payload = { timeline };
      return sendRequest("intent.speech", payload, "speech reply", {
        timelineCount: Array.isArray(timeline) ? timeline.length : null
      });
    },
    /**
     * intent.envelope を 1 本送り、replyTo 相関で accepted/rejected を受ける。
     * 写経元 reference-driver.sendEnvelope。payload は器契約
     * `{ slotId, peak, attackMs, sustainMs, decayMs }`（ms・合計 > 0・peak は域内でクランプなし拒否）。
     * @param {{ slotId: string; peak: number; attackMs: number; sustainMs: number; decayMs: number }} intent
     * @returns {Promise<{ result: string; error: unknown; rttMs: number }>}
     */
    sendEnvelope(intent) {
      const payload = {
        slotId: intent.slotId,
        peak: intent.peak,
        attackMs: intent.attackMs,
        sustainMs: intent.sustainMs,
        decayMs: intent.decayMs
      };
      return sendRequest("intent.envelope", payload, `envelope reply for ${intent.slotId}`, { slotId: payload.slotId });
    },
    /**
     * intent.set を 1 本送り、replyTo 相関で accepted/rejected を受ける（S6 barge-in の口閉じ）。
     * 写経元 reference-driver.sendIntent。payload は器契約
     * `{ slotId, value, ttlMs? }`（value は mouth 系 0..1・域外は slotValueOutOfRange 拒否でクランプなし・
     * ttlMs は exclusiveMinimum:0 で省略時は器既定窓）。ttlMs は指定時のみ payload に載せる。
     * @param {{ slotId: string; value: number; ttlMs?: number }} intent
     * @returns {Promise<{ result: string; error: unknown; rttMs: number }>}
     */
    sendSet(intent) {
      /** @type {{ slotId: string; value: number; ttlMs?: number }} */
      const payload = { slotId: intent.slotId, value: intent.value };
      if (intent.ttlMs !== undefined) {
        payload.ttlMs = intent.ttlMs;
      }
      return sendRequest("intent.set", payload, `set reply for ${intent.slotId}`, { slotId: payload.slotId });
    },
    /**
     * intent.speechStream op=open を 1 本送る（声の差し替え Wave 1）。新しい発話を始め、前の発話を
     * 置き換える。器が受理した時刻がこの発話の t=0。返りは sendSpeech と同じ形。
     * @param {string} utteranceId  発話を名指す空でない文字列（魂が決める）。
     * @returns {Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>}
     */
    async openSpeech(utteranceId) {
      return sendRequest("intent.speechStream", { op: "open", utteranceId }, "speech stream open reply", {
        op: "open"
      });
    },
    /**
     * intent.speechStream op=append を 1 本送る。timeline は intent.speech と同じ `{timeMs,vowel,s}[]`
     * で、timeMs は発話の t=0 からの通し値（前の append の最後より後）。1 回 512 要素まで。
     * @param {string} utteranceId
     * @param {unknown} timeline
     * @returns {Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>}
     */
    async appendSpeech(utteranceId, timeline) {
      return sendRequest(
        "intent.speechStream",
        { op: "append", utteranceId, timeline },
        "speech stream append reply",
        { op: "append", timelineCount: Array.isArray(timeline) ? timeline.length : null }
      );
    },
    /**
     * intent.speechStream op=end を 1 本送る。もう続きはない（器は最後の間隔ぶん保持 → 閉口）。
     * @param {string} utteranceId
     * @returns {Promise<{ result: string; error: unknown; rttMs: number; requestId: string; serializedUtf8Bytes: number }>}
     */
    async endSpeech(utteranceId) {
      return sendRequest("intent.speechStream", { op: "end", utteranceId }, "speech stream end reply", {
        op: "end"
      });
    },
    consumeUnknownEventCount() {
      const count = unknownEventCount;
      unknownEventCount = 0;
      return count;
    },
    get supportedKinds() { return [...supported]; },
    async close() {
      if (
        socket.readyState === WebSocketImpl.CLOSED ||
        socket.readyState === WebSocketImpl.CLOSING
      ) {
        return;
      }
      const closed = new Promise((resolve) => {
        socket.addEventListener("close", () => resolve(), { once: true });
      });
      socket.close();
      await withTimeout(closed, replyTimeoutMs, "socket close", "channel_close_timeout", "control_channel.close_timeout");
    }
  };
}

function readSpeechMotionCatalog(value) {
  const isDescriptionMap = (map) => map && typeof map === "object" && !Array.isArray(map) &&
    Object.values(map).every((description) => typeof description === "string" && description.trim());
  if (!isDescriptionMap(value?.performances) || !isDescriptionMap(value?.attentionTargets) ||
      !Array.isArray(value?.pairs) || Object.hasOwn(value.performances, "none") ||
      Object.hasOwn(value.attentionTargets, "unknown") || !value.pairs.every((pair) =>
        pair && typeof pair.performanceId === "string" && typeof pair.attentionTargetId === "string" &&
        Object.hasOwn(value.performances, pair.performanceId) &&
        Object.hasOwn(value.attentionTargets, pair.attentionTargetId))) return null;
  const archive = value.definitionArchive;
  const definitions = archive?.definitions;
  const definitionArchive = typeof archive?.directory === "string" && archive.directory &&
    definitions && typeof definitions === "object" && !Array.isArray(definitions)
    ? Object.freeze({
      directory: archive.directory,
      definitions: Object.freeze(Object.fromEntries(Object.entries(definitions)
        .filter(([id, entry]) => Object.hasOwn(value.performances, id) &&
          typeof entry?.sha256 === "string" && /^[0-9a-f]{64}$/.test(entry.sha256) &&
          ["pending", "saved", "failed"].includes(entry.status))
        .map(([id, { sha256, status }]) => [id, Object.freeze({ sha256, status })])))
    }) : null;
  return Object.freeze({
    performances: Object.freeze(value.performances),
    attentionTargets: Object.freeze(value.attentionTargets),
    pairs: Object.freeze(value.pairs.map(({ performanceId, attentionTargetId, clipId }) => Object.freeze({
      performanceId, attentionTargetId,
      ...(typeof clipId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(clipId) ? { clipId } : {})
    }))),
    ...(definitionArchive ? { definitionArchive } : {})
  });
}

/** 返りに requestId / serializedUtf8Bytes を載せ、送信前サイズ上限を通す kind（発話系）。 */
function isSpeechKind(kind) {
  return kind === "intent.speech" || kind === "intent.speechStream";
}

function waitForOpen(socket) {
  if (socket.readyState === socket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener(
      "error",
      () => reject(new Error("Control Channel socket failed to open.")),
      { once: true }
    );
  });
}

function withTimeout(promise, ms, label, code = "timeout", diagnosticStage = "control_channel.timeout") {
  let timer;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(diagnosticError(`timed out after ${ms}ms waiting for ${label}`, code, diagnosticStage));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/** @param {string} message @param {string} code @param {string} diagnosticStage */
function diagnosticError(message, code, diagnosticStage) {
  const error = new Error(message);
  /** @type {any} */ (error).code = code;
  /** @type {any} */ (error).diagnosticStage = diagnosticStage;
  return error;
}

/** @param {unknown} error @param {string} code @param {string} diagnosticStage */
function withDiagnostic(error, code, diagnosticStage) {
  if (error instanceof Error) {
    if (typeof /** @type {any} */ (error).code !== "string") /** @type {any} */ (error).code = code;
    if (typeof /** @type {any} */ (error).diagnosticStage !== "string") {
      /** @type {any} */ (error).diagnosticStage = diagnosticStage;
    }
    return /** @type {any} */ (error);
  }
  return diagnosticError(String(error), code, diagnosticStage);
}

/**
 * url の token クエリを `<redacted>` に伏せる（ログ・レポート用。写経元 reference-driver）。
 * @param {string} url
 * @returns {string}
 */
export function redactToken(url) {
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has("token")) {
      parsed.searchParams.set("token", "<redacted>");
    }
    return parsed.toString();
  } catch {
    return "<unparseable-url>";
  }
}
