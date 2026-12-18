import { ipcMain } from "electron";

import { channelBridgeChannels } from "../../../preload/channel-bridge-channels";
import type {
  RuntimePlayerControlChannelActionResult,
  RuntimePlayerControlChannelConnectionState,
  RuntimePlayerControlChannelEvent,
  RuntimePlayerControlChannelStatus
} from "../../../preload/channel-bridge-contract";
import { createControlChannelWebSocketUrl } from "./control-channel/channel-url";
import type {
  RuntimePlayerControlChannelServer,
  RuntimePlayerControlChannelServerEvent,
  RuntimePlayerControlChannelServerState
} from "./control-channel/channel-server";
import type {
  RuntimePlayerControlChannelOverlayStore
} from "./control-channel/control-channel-overlay-store";
import type { RuntimePlayerWindowSet } from "../../window-management/runtime-player-windows";
import { assertControlSender, sendControlEvent } from "../../window-management/control-ipc";
import type { createChannelAutoOpenStore } from "./control-channel/channel-auto-open";

export const runtimePlayerControlChannelMaxRecentEvents = 20;
const configFailure = "Channel の接続設定を読み込めません。設定ファイルを確認して再試行してください。";
const preferenceFailure = "Channel の起動設定を読み込めません。設定ファイルを確認して再試行してください。";

export type RegisterControlChannelBridgeHandlersInput = {
  readonly windows: RuntimePlayerWindowSet;
  readonly server: RuntimePlayerControlChannelServer | null;
  readonly startup?: {
    readonly autoOpen: boolean | null;
    readonly preferences: ReturnType<typeof createChannelAutoOpenStore>;
    readonly createServer: () => Promise<RuntimePlayerControlChannelServer>;
  };
  readonly overlayStore: RuntimePlayerControlChannelOverlayStore | null;
  readonly maxRecentEvents?: number;
  readonly nowMs?: () => number;
  readonly nowIso?: () => string;
};

export function registerControlChannelBridgeHandlers(input: RegisterControlChannelBridgeHandlersInput) {
  const maxRecentEvents = input.maxRecentEvents ?? runtimePlayerControlChannelMaxRecentEvents;
  const nowMs = input.nowMs ?? Date.now;
  const nowIso = input.nowIso ?? (() => new Date().toISOString());
  const { controlWindow } = input.windows;
  const { startup } = input;
  const available = input.overlayStore !== null;
  let server = input.server;
  let autoOpen = startup?.autoOpen ?? null;
  let settingsError = startup && autoOpen === null ? preferenceFailure : null;
  let error: string | null = null;
  let revision = 0;
  let nextEventId = 1;
  const recentEvents: RuntimePlayerControlChannelEvent[] = [];
  const unsubscribers: Array<() => void> = [];
  let pending = 0;
  let tail = Promise.resolve();
  let disposal: Promise<void> | undefined;

  function buildStatus(): RuntimePlayerControlChannelStatus {
    const state: RuntimePlayerControlChannelServerState = server?.getState() ?? { kind: "closed" };
    return {
      available, autoOpen, busy: pending > 0, error, settingsError,
      temporaryPort: state.kind !== "closed" && !!server && server.preferredPort !== state.port,
      connection: toConnectionState(state),
      endpointUrl: buildEndpointUrl(server, state),
      activeOverlays: input.overlayStore?.activeOverlays(nowMs()) ?? [],
      recentEvents: [...recentEvents],
      revision: ++revision,
      updatedAtIso: nowIso()
    };
  }

  function publishStatus(): void {
    if (disposal) return;
    const status = buildStatus();
    sendControlEvent(controlWindow, channelBridgeChannels.statusChanged, { ...status, endpointUrl: null }, "control");
    sendControlEvent(controlWindow, channelBridgeChannels.statusChanged, status, "settings");
  }

  function subscribe(current: RuntimePlayerControlChannelServer) {
    unsubscribers.push(current.onStateChanged(publishStatus), current.onEvent(event => {
      recentEvents.unshift(toRendererEvent(event, nextEventId++));
      if (recentEvents.length > maxRecentEvents) recentEvents.pop();
      publishStatus();
    }));
  }
  if (server) subscribe(server);

  // One queue per Stage. In particular close cannot race a partially bound socket,
  // and shutdown drains accepted preference writes before releasing the slot.
  type Operation = "open" | "close" | boolean;
  async function perform(operation: Operation): Promise<string | null> {
    if (typeof operation === "boolean" && startup) {
      try {
        await startup.preferences.save(operation);
        autoOpen = operation;
        settingsError = null;
      } catch {
        settingsError = "Channel の起動設定を保存できません。設定ファイルを確認して再試行してください。";
      }
      return settingsError;
    }
    if (disposal) return "Channel を終了しています。";
    if (operation === "close") {
      if (server) {
        try {
          await server.close();
          error = null;
        } catch {
          error = "Channel の停止に失敗しました。もう一度停止してください。";
        }
      }
      return error;
    }
    if (startup && autoOpen === null) {
      try {
        autoOpen = await startup.preferences.load();
        settingsError = null;
      } catch {
        settingsError = preferenceFailure;
        return settingsError;
      }
    }
    if (startup && !server) {
      try {
        server = await startup.createServer();
        if (!disposal) subscribe(server);
      } catch {
        error = configFailure;
        return error;
      }
    }
    if (!server || disposal) return "Channel を終了しています。";
    try {
      await server.open();
      error = null;
    } catch {
      error = "Channel の待受を開始できません。再試行してください。";
    }
    return error;
  }

  function enqueue(operation: Operation): Promise<RuntimePlayerControlChannelActionResult> {
    if (!available || disposal || (typeof operation === "boolean" && !startup)) {
      return Promise.resolve(buildActionResult("unavailable", "Channel は利用できません。", buildStatus()));
    }
    pending++;
    publishStatus();
    const completed = tail.then(() => perform(operation)).finally(() => {
      pending--;
      publishStatus();
    });
    tail = completed.then(() => undefined, () => undefined);
    return completed.then(failure => buildActionResult(failure ? "error" : "ok",
      failure ?? (operation === "open" ? "Channel の待受を開始しました。" :
        operation === "close" ? "Channel を停止しました。" : "次回の起動設定を保存しました。"),
      buildStatus()));
  }

  ipcMain.handle(channelBridgeChannels.getStatus, event => {
    const sender = assertControlSender(event, controlWindow, "both");
    const status = buildStatus();
    return sender === controlWindow ? { ...status, endpointUrl: null } : status;
  });
  for (const [channel, operation] of [[channelBridgeChannels.openChannel, "open"],
    [channelBridgeChannels.closeChannel, "close"]] as const) {
    ipcMain.handle(channel, event => {
      const sender = assertControlSender(event, controlWindow, "both");
      return enqueue(operation).then(result => sender === controlWindow
        ? { ...result, status: { ...result.status, endpointUrl: null } } : result);
    });
  }
  ipcMain.handle(channelBridgeChannels.setAutoOpen, (event, enabled: unknown) => {
    assertControlSender(event, controlWindow, "settings");
    if (typeof enabled !== "boolean") throw new Error("起動設定が正しくありません。");
    return enqueue(enabled);
  });

  if (autoOpen) void enqueue("open");

  return {
    publishStatus,
    dispose(): Promise<void> {
      if (disposal) return disposal;
      disposal = tail.then(async () => { await server?.close(); });
      for (const unsubscribe of unsubscribers) unsubscribe();
      for (const channel of [channelBridgeChannels.getStatus, channelBridgeChannels.openChannel,
        channelBridgeChannels.closeChannel, channelBridgeChannels.setAutoOpen]) {
        ipcMain.removeHandler(channel);
      }
      return disposal;
    }
  };
}

function toConnectionState(
  state: RuntimePlayerControlChannelServerState
): RuntimePlayerControlChannelConnectionState {
  if (state.kind === "connected") {
    return { kind: "connected", protocolVersion: state.protocolVersion };
  }

  if (state.kind === "open") {
    return { kind: "open" };
  }

  return { kind: "closed" };
}

function buildEndpointUrl(
  server: RuntimePlayerControlChannelServer | null,
  state: RuntimePlayerControlChannelServerState
): string | null {
  // The listening port is only known once the server binds (Open/Connected). The
  // token comes from the server itself; it surfaces to the renderer only here.
  if (server === null || state.kind === "closed") {
    return null;
  }

  return createControlChannelWebSocketUrl({
    port: state.port,
    token: server.token
  });
}

function toRendererEvent(
  event: RuntimePlayerControlChannelServerEvent,
  id: number
): RuntimePlayerControlChannelEvent {
  if (event.kind === "accepted") {
    return { id, kind: "accepted", slotId: event.slotId, value: event.value };
  }

  if (event.kind === "rejected") {
    return { id, kind: "rejected", code: event.code };
  }

  return { id, kind: event.kind };
}

function buildActionResult(
  result: RuntimePlayerControlChannelActionResult["result"],
  message: string,
  status: RuntimePlayerControlChannelStatus
): RuntimePlayerControlChannelActionResult {
  return { result, message, status };
}
