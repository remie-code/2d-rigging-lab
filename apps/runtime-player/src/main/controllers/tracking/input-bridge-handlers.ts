import { ipcMain, type BrowserWindow } from "electron";

import { inputBridgeChannels } from "../../../preload/input-bridge-channels";
import type {
  RuntimePlayerInputDiagnosticsSnapshot,
  RuntimePlayerInputHandshakeDiagnostics,
  RuntimePlayerInputRemoteEndpoint,
  RuntimePlayerInputStatus
} from "../../../preload/input-bridge-contract";
import { IFacialMocapUdpReceiver } from "./input-adapters/ifacialmocap/ifacialmocap-udp-receiver";
import { readInputConnectRequest } from "./input-connect-request-validation";
import { RuntimePlayerInputDiagnosticsThrottle } from "./input-diagnostics-throttle";
import {
  RuntimePlayerInputSessionState,
  stalePacketAgeMs,
  type RuntimePlayerInputSessionConfig
} from "./input-session-state";
import type { RuntimePlayerWindowSet } from "../../window-management/runtime-player-windows";

type RuntimePlayerInputReceiver = {
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
};

type RuntimePlayerInputReceiverFactoryInput = {
  readonly config: RuntimePlayerInputSessionConfig;
  readonly handlers: {
    readonly onListening: () => void;
    readonly onMessage: (
      rawFrame: string,
      remote: RuntimePlayerInputRemoteEndpoint
    ) => void;
    readonly onError: (error: Error) => void;
    readonly onStartRequestChanged: (
      diagnostics: RuntimePlayerInputHandshakeDiagnostics
    ) => void;
  };
};

export type RuntimePlayerInputReceiverFactory = (
  input: RuntimePlayerInputReceiverFactoryInput
) => RuntimePlayerInputReceiver;

export interface RegisterInputBridgeHandlersInput {
  readonly windows: RuntimePlayerWindowSet;
  readonly state?: RuntimePlayerInputSessionState;
  readonly createReceiver?: RuntimePlayerInputReceiverFactory;
  readonly nowMs?: () => number;
  readonly onTrackingFrame?: (rawFrame: string, observedMs: number) => void | Promise<void>;
  readonly onInputReset?: () => void | Promise<void>;
}

export type RuntimePlayerInputBridgeHandlersRegistration = {
  readonly state: RuntimePlayerInputSessionState;
  readonly disconnect: () => Promise<RuntimePlayerInputStatus>;
};

export function registerInputBridgeHandlers(
  input: RegisterInputBridgeHandlersInput
): RuntimePlayerInputBridgeHandlersRegistration {
  const state = input.state ?? new RuntimePlayerInputSessionState({
    ...(input.nowMs === undefined ? {} : { nowMs: input.nowMs })
  });
  const createReceiver = input.createReceiver ?? createIFacialMocapUdpReceiver;
  const throttle = new RuntimePlayerInputDiagnosticsThrottle({
    emit: publishSnapshot,
    ...(input.nowMs === undefined ? {} : { nowMs: input.nowMs })
  });
  let receiver: RuntimePlayerInputReceiver | null = null;
  let generation = 0;
  let staleTimer: NodeJS.Timeout | undefined;

  function publishSnapshot(): void {
    const status = broadcastInputSnapshot(input.windows, state);
    watchSilence(status);
  }

  // The regular throttle runs only on packet arrival. Schedule one status
  // transition after the last packet, independently of 3D observation validity.
  function watchSilence(status: RuntimePlayerInputStatus): void {
    clearTimeout(staleTimer);
    staleTimer = undefined;
    if (status.connectionState !== "receiving") return;
    const delay = stalePacketAgeMs + 1 - (status.lastPacketAgeMs ?? 0);
    const timer = setTimeout(() => {
      if (staleTimer !== timer) return;
      staleTimer = undefined;
      const current = state.getStatus();
      if (current.connectionState === "stale") {
        throttle.cancel();
        sendToControlWindow(input.windows.controlWindow, inputBridgeChannels.statusChanged, current);
      } else {
        watchSilence(current);
      }
    }, delay);
    staleTimer = timer;
  }

  async function stopReceiver(): Promise<void> {
    clearTimeout(staleTimer);
    staleTimer = undefined;
    throttle.cancel();
    const receiverToStop = receiver;
    receiver = null;

    if (receiverToStop === null) {
      return;
    }

    await receiverToStop.stop();
  }

  async function connect(request: unknown): Promise<RuntimePlayerInputStatus> {
    const config = readInputConnectRequest(request);
    const current = ++generation;
    await stopReceiver();
    if (current !== generation) return state.getStatus();
    await input.onInputReset?.();
    if (current !== generation) return state.getStatus();

    const nextReceiver = createReceiver({
      config,
      handlers: {
        onListening: () => {
          if (current !== generation) return;
          state.setListening(config);
          publishSnapshot();
        },
        onMessage: (rawFrame, remote) => {
          if (current !== generation) return;
          const observedMs = performance.now();
          state.recordReceivedFrame({ rawFrame, remote });
          void input.onTrackingFrame?.(rawFrame, observedMs);
          throttle.request();
        },
        onError: (error) => {
          if (current !== generation) return;
          state.setError(error.message);
          publishSnapshot();
        },
        onStartRequestChanged: (diagnostics) => {
          if (current !== generation) return;
          state.setHandshakeDiagnostics(diagnostics);
          publishSnapshot();
        }
      }
    });

    receiver = nextReceiver;

    try {
      await nextReceiver.start();
    } catch (error) {
      if (current !== generation) return state.getStatus();
      const failed = ++generation;
      await stopReceiver();
      if (failed !== generation) return state.getStatus();
      state.setError(toErrorMessage(error));
      publishSnapshot();
    }

    return state.getStatus();
  }

  async function disconnect(): Promise<RuntimePlayerInputStatus> {
    const current = ++generation;
    await stopReceiver();
    if (current !== generation) return state.getStatus();
    const status = state.setIdle();
    await input.onInputReset?.();
    if (current !== generation) return state.getStatus();
    publishSnapshot();
    return status;
  }

  ipcMain.handle(inputBridgeChannels.getStatus, () => state.getStatus());
  ipcMain.handle(inputBridgeChannels.connect, (_event, request: unknown) =>
    connect(request)
  );
  ipcMain.handle(inputBridgeChannels.disconnect, () => disconnect());
  ipcMain.handle(inputBridgeChannels.getDiagnostics, () =>
    state.getDiagnostics()
  );
  ipcMain.handle(inputBridgeChannels.copyDiagnostics, () =>
    state.createDiagnosticsCopyPayload()
  );

  return {
    state,
    disconnect
  };
}

function createIFacialMocapUdpReceiver(
  input: RuntimePlayerInputReceiverFactoryInput
): RuntimePlayerInputReceiver {
  return new IFacialMocapUdpReceiver({
    receivePort: input.config.receivePort,
    handlers: input.handlers,
    ...(input.config.iphoneHost === undefined
      ? {}
      : { iphoneHost: input.config.iphoneHost })
  });
}

function broadcastInputSnapshot(
  windows: RuntimePlayerWindowSet,
  state: RuntimePlayerInputSessionState
): RuntimePlayerInputStatus {
  const status = state.getStatus();

  sendToControlWindow(
    windows.controlWindow,
    inputBridgeChannels.statusChanged,
    status
  );
  sendToControlWindow(
    windows.controlWindow,
    inputBridgeChannels.diagnosticsChanged,
    state.getDiagnostics()
  );
  return status;
}

function sendToControlWindow(
  window: BrowserWindow,
  channel: string,
  payload: RuntimePlayerInputStatus | RuntimePlayerInputDiagnosticsSnapshot
): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return;
  }

  window.webContents.send(channel, payload);
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
