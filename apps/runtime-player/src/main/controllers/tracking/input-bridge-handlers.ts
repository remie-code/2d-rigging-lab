import { ipcMain } from "electron";
import type { InputPreferencesStatus } from "../../../preload/input-preferences-bridge-contract";
import { assertControlSender, sendControlEvent } from "../../window-management/control-ipc";

import { inputBridgeChannels } from "../../../preload/input-bridge-channels";
import type {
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
  readonly getPreferences?: () => Promise<InputPreferencesStatus>;
  readonly state?: RuntimePlayerInputSessionState;
  readonly createReceiver?: RuntimePlayerInputReceiverFactory;
  readonly nowMs?: () => number;
  readonly onTrackingFrame?: (rawFrame: string, observedMs: number) => void | Promise<void>;
  /** Intent is independent of UDP binding, packet arrival and face errors. */
  readonly onConnect?: () => void;
  readonly onDisconnect?: () => Promise<void>;
  readonly onInputReset?: () => void | Promise<void>;
}

export type RuntimePlayerInputBridgeHandlersRegistration = {
  readonly state: RuntimePlayerInputSessionState;
  readonly startAutoReceive: () => Promise<void>;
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
  let stopping = Promise.resolve();
  let starting: { manual: boolean; result: Promise<RuntimePlayerInputStatus> } | undefined;
  let closed = false;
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
        sendControlEvent(input.windows.controlWindow, inputBridgeChannels.statusChanged, current);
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

    if (receiverToStop) stopping = receiverToStop.stop();
    await stopping;
  }

  async function connect(request: unknown, automatic = false): Promise<RuntimePlayerInputStatus> {
    if (closed || (automatic && generation !== 0)) return state.getStatus();
    if (request === undefined) {
      if (starting) {
        // A manual start during the initial settings read overrides opt-out
        // without binding twice or resetting a calibration in progress.
        if (!automatic) starting.manual = true;
        return starting.result;
      }
      if (receiver && state.getStatus().connectionState !== "error") return state.getStatus();
    }
    const config = request === undefined ? undefined : readInputConnectRequest(request);
    const attempt = { manual: !automatic, result: Promise.resolve(state.getStatus()) };
    starting = attempt;
    try {
      attempt.result = beginReceive(attempt, config);
      return await attempt.result;
    } finally {
      if (starting === attempt) starting = undefined;
    }
  }

  async function beginReceive(
    attempt: { manual: boolean }, config?: RuntimePlayerInputSessionConfig
  ): Promise<RuntimePlayerInputStatus> {
    const current = ++generation;
    if (!config) {
      const prefs = await input.getPreferences?.();
      if (current !== generation) return state.getStatus();
      if (prefs?.saveState === "read-error" || (!attempt.manual && prefs?.preferences.autoReceive === false)) {
        return state.getStatus();
      }
      config = readInputConnectRequest(prefs?.preferences);
    }
    input.onConnect?.();
    await stopReceiver();
    if (current !== generation) return state.getStatus();
    await input.onInputReset?.();
    if (current !== generation) return state.getStatus();

    state.setIdle();
    try {
      receiver = createReceiver({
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
            state.setError(error.message, undefined, config);
            publishSnapshot();
          },
          onStartRequestChanged: (diagnostics) => {
            if (current !== generation) return;
            state.setHandshakeDiagnostics(diagnostics);
            publishSnapshot();
          }
        }
      });
      await receiver.start();
    } catch (error) {
      if (current !== generation) return state.getStatus();
      const failed = ++generation;
      await stopReceiver();
      if (failed !== generation) return state.getStatus();
      state.setError(toErrorMessage(error), undefined, config);
      publishSnapshot();
    }

    return state.getStatus();
  }

  async function disconnect(): Promise<RuntimePlayerInputStatus> {
    starting = undefined;
    const current = ++generation;
    const hands = input.onDisconnect?.();
    await stopReceiver();
    if (current !== generation) return state.getStatus();
    const status = state.setIdle();
    await input.onInputReset?.();
    if (current !== generation) return state.getStatus();
    publishSnapshot();
    await hands;
    return current === generation ? status : state.getStatus();
  }

  ipcMain.handle(inputBridgeChannels.getStatus, event => {
    assertControlSender(event, input.windows.controlWindow, "both");
    return state.getStatus();
  });
  ipcMain.handle(inputBridgeChannels.connect, (event, request: unknown) => {
    assertControlSender(event, input.windows.controlWindow, request === undefined ? "both" : "settings");
    return connect(request);
  });
  ipcMain.handle(inputBridgeChannels.disconnect, event => {
    assertControlSender(event, input.windows.controlWindow, "both");
    return disconnect();
  });
  ipcMain.handle(inputBridgeChannels.getDiagnostics, event => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    return state.getDiagnostics();
  });
  ipcMain.handle(inputBridgeChannels.copyDiagnostics, event => {
    assertControlSender(event, input.windows.controlWindow, "settings");
    return state.createDiagnosticsCopyPayload();
  });

  return {
    state,
    startAutoReceive: async () => { await connect(undefined, true); },
    disconnect: () => {
      closed = true;
      return disconnect();
    }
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

  sendControlEvent(
    windows.controlWindow,
    inputBridgeChannels.statusChanged,
    status
  );
  sendControlEvent(
    windows.controlWindow,
    inputBridgeChannels.diagnosticsChanged,
    state.getDiagnostics(),
    "settings"
  );
  return status;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
