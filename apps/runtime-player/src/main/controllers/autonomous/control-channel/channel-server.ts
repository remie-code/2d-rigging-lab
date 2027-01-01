import { createHash } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse
} from "node:http";
import type { AddressInfo, Socket } from "node:net";

import type { RuntimePlayerMappingSlot } from "../../../../preload/model-mapping-bridge-contract";
import {
  runtimePlayerControlChannelProtocolVersion,
  type RuntimePlayerControlChannelRejectionCode
} from "../../../control-channel/contract/channel-protocol-contract";
import { dispatchControlChannelRequest } from "./channel-request-dispatch";
import type { ChannelBody } from "./channel-body";
import type { NeutralChannelState } from "./channel-neutral-state";
import type { GazeChannelState } from "./channel-gaze-state";
import { createControlChannelCapabilities, createControlChannelServerHello } from "./channel-protocol-messages";
import type { RuntimePlayerControlChannelOverlayStore } from "./control-channel-overlay-store";
import { isSpeechMouthGroupSlot, RUNTIME_PLAYER_SPEECH_MOUTH_OPEN_SLOT } from "./speech-timeline-state";
import type { SpeechMotionCatalog, SpeechMotionSnapshot } from "./speech-motion-assets";
import type { RuntimePlayerMappingTarget } from "../../../../preload/model-mapping-bridge-contract";
import { createControlChannelToken, isControlChannelTokenMatch } from "./channel-token";
import { runtimePlayerControlChannelDefaultPort } from "./channel-slot-ports";
import {
  runtimePlayerControlChannelBindAddress,
  runtimePlayerControlChannelPath,
  runtimePlayerControlChannelTokenQueryKey
} from "./channel-url";
import { ControlChannelWebSocketConnection } from "./channel-websocket-connection";
import type {
  ControlChannelWebSocketCloseInfo,
  ControlChannelWebSocketTransportEvent
} from "./channel-websocket-connection";
import {
  noOpRuntimePlayerControlChannelDiagnosticSink,
  type RuntimePlayerControlChannelDiagnosticSink
} from "./fire-diagnostics";

/**
 * The Control Channel WS server (C4 Domain A). Transport core is duplicated from
 * Browser Source (frame codec / connection / token); the session semantics
 * (server.hello → intent.set request → accepted/rejected reply with `replyTo`
 * correlation → overlay write) are specific to the Channel.
 *
 * Lifecycle:
 *  - starts Closed. Stage startup and manual commands share one operation queue.
 *  - `open()`  : start listening (loopback + port fallback). idempotent.
 *  - `close()` : stop listening, disconnect clients, clear overlays.
 *  - state machine: Closed / Open (listening, no client) / Connected (protocol版).
 *
 * On an accepted intent the server writes to the injected overlay store. A client
 * disconnect releases that generation's overlays. Manual close releases all. Domain B
 * reads the store's snapshot into the heart tick; Domain C wires open/close + observes
 * `getState()` / `onStateChanged()`.
 */

/**
 * Default TTL window applied when an intent omits `ttlMs` (C4 §4「既定窓」).
 * 1000ms: long enough to bridge sub-second gaps between streaming updates
 * (途絶=既定窓で失効), short enough that a real stall drops to the physiology
 * baseline within ~1s. A hard disconnect clears overlays immediately, so this
 * window only governs stalls that keep the socket open.
 */
export const runtimePlayerControlChannelDefaultWindowMs = 1000;

export type RuntimePlayerControlChannelServerState =
  | { readonly kind: "closed" }
  | { readonly kind: "open"; readonly port: number }
  | {
      readonly kind: "connected";
      readonly port: number;
      readonly protocolVersion: number;
    };

export type RuntimePlayerControlChannelServerStateListener = (
  state: RuntimePlayerControlChannelServerState
) => void;

/**
 * A per-message / per-connection event, surfaced so the Channel bridge (Domain C)
 * can keep a session-only Recent Events log (C4 §1: 受理インテント / 拒否+コード /
 * 接続・切断). `onStateChanged` only reports the Closed/Open/Connected transitions;
 * accept/reject outcomes and connect/disconnect are invisible without this seam.
 * Nothing secret rides here — `slotId` is the public semantic vocabulary, `value`
 * is the number the client itself sent, `code` is an enumerated rejection reason.
 * No token, seed, or raw internal slot is ever included.
 */
export type RuntimePlayerControlChannelServerEvent =
  | { readonly kind: "connected" }
  | { readonly kind: "disconnected" }
  | { readonly kind: "accepted"; readonly slotId: string; readonly value: number }
  | {
      readonly kind: "rejected";
      readonly code: RuntimePlayerControlChannelRejectionCode;
    };

export type RuntimePlayerControlChannelServerEventListener = (
  event: RuntimePlayerControlChannelServerEvent
) => void;

export type RuntimePlayerControlChannelServerOptions = {
  readonly overlayStore: RuntimePlayerControlChannelOverlayStore;
  /** A Stage supplies its active body or null. Standalone 2D clients may still use the legacy getters. */
  readonly body?: ChannelBody;
  readonly token?: string;
  readonly port?: number;
  /**
   * The loaded model's current auto-mapping slots (for writability validation).
   * Returns null when no model is loaded → every write is slotNotWritable.
   */
  readonly getCurrentSlots?: () => readonly RuntimePlayerMappingSlot[] | null;
  readonly getMotionParameters?: () => readonly RuntimePlayerMappingTarget[] | null;
  readonly speechMotionSnapshot?: SpeechMotionSnapshot;
  readonly neutral?: NeutralChannelState;
  readonly gaze?: GazeChannelState;
  readonly defaultWindowMs?: number;
  readonly nowMs?: () => number;
  /** Passive local diagnostics only; absent in focused legacy tests. */
  readonly diagnosticSink?: RuntimePlayerControlChannelDiagnosticSink;
  /** Process-local monotonic clock; never compared with another process. */
  readonly monotonicNowMs?: () => number;
};

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export class RuntimePlayerControlChannelServer {
  readonly neutral: NeutralChannelState | undefined;
  readonly #gaze: GazeChannelState | undefined;
  readonly #token: string;
  readonly #port: number;
  readonly #overlayStore: RuntimePlayerControlChannelOverlayStore;
  readonly #getCurrentSlots: () =>
    readonly RuntimePlayerMappingSlot[] | null;
  readonly #getMotionParameters: () => readonly RuntimePlayerMappingTarget[] | null;
  readonly #speechMotionSnapshot: SpeechMotionSnapshot | undefined;
  #body: ChannelBody | undefined;
  #bodyRevision = 0;
  #exchanging = false;
  #speechOwner: number | undefined;
  readonly #defaultWindowMs: number;
  readonly #nowMs: () => number;
  readonly #diagnosticSink: RuntimePlayerControlChannelDiagnosticSink;
  readonly #monotonicNowMs: () => number;
  readonly #connections = new Set<ControlChannelWebSocketConnection>();
  readonly #sockets = new Set<Socket>();
  readonly #stateListeners = new Set<
    RuntimePlayerControlChannelServerStateListener
  >();
  readonly #eventListeners = new Set<
    RuntimePlayerControlChannelServerEventListener
  >();
  #server: ReturnType<typeof createServer> | null = null;
  #listeningPort: number | null = null;
  #state: RuntimePlayerControlChannelServerState = { kind: "closed" };
  #connectionGeneration = 0;

  constructor(options: RuntimePlayerControlChannelServerOptions) {
    this.#token = options.token ?? createControlChannelToken();
    this.#port = options.port ?? runtimePlayerControlChannelDefaultPort;
    this.#overlayStore = options.overlayStore;
    this.#body = options.body;
    this.#getCurrentSlots = options.getCurrentSlots ?? (() => null);
    this.#getMotionParameters = options.getMotionParameters ?? (() => null);
    this.#speechMotionSnapshot = options.speechMotionSnapshot;
    this.neutral = options.neutral;
    this.#gaze = options.gaze;
    this.#defaultWindowMs =
      options.defaultWindowMs ?? runtimePlayerControlChannelDefaultWindowMs;
    this.#nowMs = options.nowMs ?? (() => Date.now());
    this.#diagnosticSink =
      options.diagnosticSink ?? noOpRuntimePlayerControlChannelDiagnosticSink;
    this.#monotonicNowMs = options.monotonicNowMs ?? (() => performance.now());
    this.#diagnosticSink.record({ event: "server.created" });
  }

  get token(): string {
    return this.#token;
  }

  get preferredPort(): number {
    return this.#port;
  }

  getState(): RuntimePlayerControlChannelServerState {
    return this.#state;
  }

  #catalog(): SpeechMotionCatalog {
    return this.#body?.snapshot.catalog ?? { performances: {}, attentionTargets: {}, pairs: [] };
  }

  #acceptsGaze(): boolean {
    return !!this.neutral && !!this.#gaze && !!this.#body && (this.#body.kind === "2d" || this.#body.supportsGaze);
  }

  setBody(body: ChannelBody, reason?: "stop"): void {
    // A failed load or a child restart can leave the Stage empty for several attempts.
    // Explicit stop is meaningful even when the last attachment has already gone away.
    if (reason === "stop") {
      this.#exchanging = false;
      this.#overlayStore.clearAll();
    }
    if (this.#body === body) return;
    this.#exchanging = !reason && !body && !!this.#body;
    if (this.#exchanging) this.#overlayStore.clearBody();
    this.#body = body;
    this.#gaze?.disconnect();
    const update = createControlChannelCapabilities(this.#catalog(), ++this.#bodyRevision, !!this.neutral, this.#acceptsGaze());
    for (const connection of this.#connections) connection.send(update);
  }

  onStateChanged(
    listener: RuntimePlayerControlChannelServerStateListener
  ): () => void {
    this.#stateListeners.add(listener);
    return () => {
      this.#stateListeners.delete(listener);
    };
  }

  onEvent(
    listener: RuntimePlayerControlChannelServerEventListener
  ): () => void {
    this.#eventListeners.add(listener);
    return () => {
      this.#eventListeners.delete(listener);
    };
  }

  async open(): Promise<RuntimePlayerControlChannelServerState> {
    if (this.#server !== null) {
      return this.#state;
    }

    const server = createServer((request, response) => {
      this.#handleHttpRequest(request, response);
    });
    this.#server = server;
    server.on("connection", socket => {
      if (this.#server !== server) {
        socket.destroy();
        return;
      }
      this.#sockets.add(socket);
      socket.once("close", () => this.#sockets.delete(socket));
    });
    server.on("upgrade", (request, socket) => {
      if (this.#server !== server) {
        socket.destroy();
        return;
      }
      this.#handleUpgrade(request, socket as Socket);
    });

    try {
      await listenOnLoopback(server, this.#port).catch(async (error) => {
        if (this.#port > 0 && isAddressInUseError(error)) {
          await listenOnLoopback(server, 0);
          return;
        }
        throw error;
      });
    } catch (error) {
      this.#server = null;
      throw error;
    }

    this.#listeningPort = readListeningPort(server.address());
    this.#diagnosticSink.record({
      event: "server.opened",
      port: this.#listeningPort
    });
    this.#setState({ kind: "open", port: this.#listeningPort });
    return this.#state;
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    this.#listeningPort = null;
    this.#diagnosticSink.record({ event: "server.intentional-close" });
    for (const connection of this.#connections) {
      connection.close();
    }
    this.#connections.clear();
    this.neutral?.disconnect();
    this.#gaze?.disconnect();
    this.#exchanging = false;
    if (this.#body?.kind === "3d") this.#body.disconnect();
    this.#speechOwner = undefined;
    // C5 Domain A: ease every slot to the living base over the universal release
    // instead of an immediate snap (§2.3). The heart keeps ticking through the close,
    // so the体 solves smoothly back to呼吸.
    this.#overlayStore.releaseAll(this.#nowMs());

    if (server !== null) {
      // Allow the close frame to drain. A half-open peer or incomplete HTTP
      // request must not hold the Stage slot indefinitely during shutdown.
      const remaining = [...this.#sockets];
      const grace = setTimeout(() => {
        for (const socket of remaining) if (!socket.destroyed) socket.destroy();
      }, 1000);
      try {
        await new Promise<void>((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
      } finally {
        clearTimeout(grace);
      }
    }

    this.#setState({ kind: "closed" });
    this.#diagnosticSink.record({ event: "server.closed" });
  }

  #handleHttpRequest(_request: IncomingMessage, response: ServerResponse): void {
    // The channel is WebSocket-only; a plain HTTP request has no route.
    const body = JSON.stringify({ error: "not-found" });
    response.writeHead(404, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": Buffer.byteLength(body)
    });
    response.end(body);
  }

  #handleUpgrade(request: IncomingMessage, socket: Socket): void {
    const url = readRequestUrl(request);

    if (url === null || url.pathname !== runtimePlayerControlChannelPath) {
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }

    const token = url.searchParams.get(
      runtimePlayerControlChannelTokenQueryKey
    );
    if (!isControlChannelTokenMatch(token, this.#token)) {
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }

    const webSocketKey = request.headers["sec-websocket-key"];
    if (typeof webSocketKey !== "string" || webSocketKey.length === 0) {
      rejectUpgrade(socket, 400, "Bad Request");
      return;
    }

    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${createWebSocketAccept(webSocketKey)}`,
      "",
      ""
    ].join("\r\n"));

    const connectionGeneration = this.#connectionGeneration + 1;
    this.#connectionGeneration = connectionGeneration;
    const connectionId = `control-channel-${connectionGeneration}`;
    const connectedAtMonotonicMs = this.#monotonicNowMs();
    const initialRevision = this.#bodyRevision;
    const connection = new ControlChannelWebSocketConnection({
      socket,
      handlers: {
        onTextMessage: (text) => this.#handleClientMessage(connection, text, initialRevision, {
          connectionId,
          connectionGeneration
        }),
        onClose: (info) => this.#handleClientClose(connection, info, {
          connectionId,
          connectionGeneration,
          connectedAtMonotonicMs
        }),
        onTransportEvent: (event) => this.#recordTransportEvent(event, {
          connectionId,
          connectionGeneration
        })
      }
    });
    this.#connections.add(connection);
    connection.send(this.#body === undefined
      ? createControlChannelServerHello(this.#speechMotionSnapshot?.catalog, !!this.neutral)
      : createControlChannelServerHello(this.#catalog(), !!this.neutral, initialRevision, this.#acceptsGaze()));
    this.#diagnosticSink.record({
      event: "connection.connected",
      connectionId,
      connectionGeneration
    });
    this.#emitEvent({ kind: "connected" });
    this.#refreshConnectedState();
  }

  #handleClientMessage(
    connection: ControlChannelWebSocketConnection,
    text: string,
    initialRevision: number,
    connectionInfo: {
      readonly connectionId: string;
      readonly connectionGeneration: number;
    }
  ): void {
    const neutral = this.neutral;
    const body = this.#body;
    const snapshot = body === undefined ? this.#speechMotionSnapshot : body?.kind === "2d" ? body.snapshot : undefined;
    const owner = connectionInfo.connectionGeneration;
    const retiredSpeechOwner = body !== undefined && this.#speechOwner !== undefined && owner < this.#speechOwner;
    const gaze = this.#acceptsGaze() ? this.#gaze : undefined;
    const receivedAtMs = this.#nowMs();
    const dispatch = dispatchControlChannelRequest({
      text,
      accepting: this.#server !== null,
      getCurrentSlots: body === undefined ? this.#getCurrentSlots : () => body?.kind === "2d" ? body.slots : null,
      getMotionParameters: body === undefined ? this.#getMotionParameters : () => body?.kind === "2d" ? body.parameters : null,
      ...(body !== undefined && { revision: { current: this.#bodyRevision, initial: initialRevision, attached: !!body } }),
      ...(body?.kind === "3d" && { threeDSnapshot: body.snapshot }),
      retiredSpeechOwner,
      exchanging: this.#exchanging,
      ...(neutral ? {
        acceptsNeutral: (request) => neutral.accepts(connectionInfo.connectionGeneration, request)
      } : {}),
      ...(snapshot ? { speechMotionSnapshot: snapshot } : {}),
      ...(gaze && { acceptsGaze: request => gaze.accepts(owner, request) }),
      receivedAtMs,
      defaultWindowMs: this.#defaultWindowMs,
      getSpeechStreamCursor: () => body === undefined || this.#speechOwner === owner
        ? this.#overlayStore.speechStreamCursor() : null
    });

    if (dispatch.kind === "ignore") {
      this.#diagnosticSink.record({
        event: "request.observed",
        ...connectionInfo,
        requestBytes: Buffer.byteLength(text),
        result: "ignored"
      });
      return;
    }

    if (dispatch.gaze) {
      gaze?.apply(owner, dispatch.gaze, receivedAtMs);
    } else if (dispatch.neutral !== undefined) {
      neutral?.apply(connectionInfo.connectionGeneration, dispatch.neutral, (event) => connection.send(event));
    } else if (dispatch.threeDMotion && body?.kind === "3d") {
      body.apply(dispatch.threeDMotion, owner, receivedAtMs);
    } else if (dispatch.motion !== undefined) {
      this.#overlayStore.applySpeechMotion(dispatch.motion, connectionInfo.connectionGeneration, this.#nowMs());
    } else if (dispatch.overlay !== undefined) {
      if (body?.kind === "3d" || this.#exchanging) {
        if (!retiredSpeechOwner) {
          this.#speechOwner = owner;
          this.#overlayStore.interruptSpeech(receivedAtMs);
        }
      } else if (!retiredSpeechOwner || !isSpeechMouthGroupSlot(dispatch.overlay.slotId)) {
        if (body && isSpeechMouthGroupSlot(dispatch.overlay.slotId)) this.#speechOwner = owner;
        this.#overlayStore.setOverlay(dispatch.overlay.slotId, dispatch.overlay.value, dispatch.overlay.expiresAtMs);
      }
      this.#emitEvent({
        kind: "accepted",
        slotId: dispatch.overlay.slotId,
        value: dispatch.overlay.value
      });
    } else if (dispatch.envelope !== undefined) {
      // intent.envelope → full curve write into the Domain A machine. startAtMs =
      // the acceptance time (受理時刻); the store draws attack→sustain→decay from there.
      // The accepted event surfaces peak as its diagnostic `value`.
      const mouth = isSpeechMouthGroupSlot(dispatch.envelope.slotId);
      if (!retiredSpeechOwner || !mouth) {
        if (body && mouth) this.#speechOwner = owner;
        this.#overlayStore.setEnvelope(dispatch.envelope.slotId, dispatch.envelope.spec, receivedAtMs);
      }
      this.#emitEvent({
        kind: "accepted",
        slotId: dispatch.envelope.slotId,
        value: dispatch.envelope.spec.peak
      });
    } else if (dispatch.speech !== undefined) {
      // intent.speech → mora列 into the Domain A group timeline evaluator. startAtMs =
      // the acceptance time (受理時刻); the evaluator plays the timeline from there. The
      // accepted event surfaces the group's anchor slot (mouth-open) + the first mora's
      // opening strength as its diagnostic value (the whole group is driven as a unit).
      this.#speechOwner = owner;
      this.#overlayStore.setSpeech(dispatch.speech.moras, this.#nowMs());
      this.#emitEvent({
        kind: "accepted",
        slotId: RUNTIME_PLAYER_SPEECH_MOUTH_OPEN_SLOT,
        value: dispatch.speech.moras[0]?.s ?? 0
      });
    } else if (dispatch.speechStream !== undefined) {
      // intent.speechStream → the streamed utterance in the SAME group timeline machine.
      // open: t=0 = the acceptance time (受理時刻). append/end for a non-current utterance
      // are ignored by the store (stale tail). Only an append that actually landed surfaces
      // an accepted event (mouth-open + its first mora's s, like intent.speech) — open/end
      // carry no value to show, and an ignored tail changed nothing.
      const write = dispatch.speechStream;
      if (write.op === "open") {
        this.#speechOwner = owner;
        this.#overlayStore.openSpeechStream(write.utteranceId, this.#nowMs());
      } else if (body !== undefined && this.#speechOwner !== owner) {
        // Ignore stale appends and ends from a previous owner, even if the utterance ID is reused.
      } else if (write.op === "end") {
        this.#overlayStore.endSpeechStream(write.utteranceId, this.#nowMs());
      } else if (
        this.#overlayStore.appendSpeechStream(
          write.utteranceId,
          write.moras,
          this.#nowMs()
        )
      ) {
        this.#emitEvent({
          kind: "accepted",
          slotId: RUNTIME_PLAYER_SPEECH_MOUTH_OPEN_SLOT,
          value: write.moras[0]?.s ?? 0
        });
      }
    } else if (dispatch.reply.result === "rejected") {
      this.#emitEvent({
        kind: "rejected",
        code: dispatch.reply.error.code
      });
    }

    this.#diagnosticSink.record({
      event: "request.observed",
      ...connectionInfo,
      requestId: dispatch.reply.replyTo,
      requestBytes: Buffer.byteLength(text),
      result: dispatch.reply.result,
      ...(dispatch.reply.result === "rejected"
        ? { rejectionCode: dispatch.reply.error.code }
        : {})
    });

    connection.send(dispatch.reply);
  }

  #handleClientClose(
    connection: ControlChannelWebSocketConnection,
    closeInfo: ControlChannelWebSocketCloseInfo,
    connectionInfo: {
      readonly connectionId: string;
      readonly connectionGeneration: number;
      readonly connectedAtMonotonicMs: number;
    }
  ): void {
    this.#diagnosticSink.record({
      event: "connection.disconnected",
      connectionId: connectionInfo.connectionId,
      connectionGeneration: connectionInfo.connectionGeneration,
      closeReason: closeInfo.reason,
      terminalEvent: closeInfo.terminalEvent,
      connectionDurationMs: Math.max(
        0,
        this.#monotonicNowMs() - connectionInfo.connectedAtMonotonicMs
      )
    });
    if (!this.#connections.delete(connection)) {
      return;
    }
    this.neutral?.disconnect(connectionInfo.connectionGeneration);
    this.#gaze?.disconnect(connectionInfo.connectionGeneration);
    // Disconnect → 全スロット同時release (C5 §2.3): the体 eases to the生理 baseline over
    // the universal release instead of snapping — 魂を殺しても表情がすっと解けて呼吸が残る.
    const owner = connectionInfo.connectionGeneration;
    if (this.#body?.kind === "3d") this.#body.disconnect(owner);
    const preserveSpeech = this.#body !== undefined && this.#speechOwner !== undefined && owner !== this.#speechOwner;
    if (preserveSpeech) this.#overlayStore.releaseAll(this.#nowMs(), owner, true);
    else this.#overlayStore.releaseAll(this.#nowMs(), owner);
    this.#emitEvent({ kind: "disconnected" });
    this.#refreshConnectedState();
  }

  #recordTransportEvent(
    event: ControlChannelWebSocketTransportEvent,
    connectionInfo: {
      readonly connectionId: string;
      readonly connectionGeneration: number;
    }
  ): void {
    if (event.kind === "frame") {
      this.#diagnosticSink.record({
        event: "transport.frame",
        ...connectionInfo,
        frameOpcode: event.opcode,
        frameFinal: event.final,
        framePayloadBytes: event.payloadBytes
      });
      return;
    }

    this.#diagnosticSink.record({
      event: "transport.close-requested",
      ...connectionInfo,
      closeReason: event.reason,
      ...(event.framePayloadBytes === undefined
        ? {}
        : { framePayloadBytes: event.framePayloadBytes }),
      ...(event.bufferedBytes === undefined
        ? {}
        : { bufferedBytes: event.bufferedBytes }),
      ...(event.chunkBytes === undefined ? {} : { chunkBytes: event.chunkBytes })
    });
  }

  #refreshConnectedState(): void {
    if (this.#server === null || this.#listeningPort === null) {
      return;
    }

    this.#setState(
      this.#connections.size > 0
        ? {
            kind: "connected",
            port: this.#listeningPort,
            protocolVersion: runtimePlayerControlChannelProtocolVersion
          }
        : { kind: "open", port: this.#listeningPort }
    );
  }

  #setState(state: RuntimePlayerControlChannelServerState): void {
    this.#state = state;
    for (const listener of this.#stateListeners) {
      listener(state);
    }
  }

  #emitEvent(event: RuntimePlayerControlChannelServerEvent): void {
    for (const listener of this.#eventListeners) {
      listener(event);
    }
  }
}

function readRequestUrl(request: IncomingMessage): URL | null {
  if (request.url === undefined) {
    return null;
  }

  try {
    return new URL(
      request.url,
      `http://${runtimePlayerControlChannelBindAddress}`
    );
  } catch {
    return null;
  }
}

function rejectUpgrade(
  socket: Socket,
  statusCode: number,
  statusLabel: string
): void {
  socket.write(`HTTP/1.1 ${statusCode} ${statusLabel}\r\n\r\n`);
  socket.destroy();
}

async function listenOnLoopback(
  server: ReturnType<typeof createServer>,
  port: number
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen({
      host: runtimePlayerControlChannelBindAddress,
      port
    });
  });
}

function isAddressInUseError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "EADDRINUSE"
  );
}

function createWebSocketAccept(webSocketKey: string): string {
  return createHash("sha1")
    .update(`${webSocketKey}${WEBSOCKET_GUID}`)
    .digest("base64");
}

function readListeningPort(address: string | AddressInfo | null): number {
  if (typeof address === "object" && address !== null) {
    return address.port;
  }

  throw new Error("Control Channel server did not expose a TCP port.");
}
