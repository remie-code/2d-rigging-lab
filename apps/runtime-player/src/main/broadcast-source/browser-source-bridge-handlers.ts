import { ipcMain } from "electron";
import { assertControlSender, sendControlEvent } from "../window-management/control-ipc";

import { browserSourceBridgeChannels } from "../../preload/browser-source-bridge-channels";
import type {
  RuntimePlayerBrowserSourceStatus
} from "../../preload/browser-source-status-contract";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";

export type RuntimePlayerBrowserSourceStatusProvider = {
  readonly getStatus: () => RuntimePlayerBrowserSourceStatus;
  readonly onStatusChanged: (
    listener: (status: RuntimePlayerBrowserSourceStatus) => void
  ) => () => void;
};

export type RuntimePlayerBrowserSourceBridgeRegistration = {
  readonly dispose: () => void;
};

export function registerBrowserSourceBridgeHandlers(input: {
  readonly windows: RuntimePlayerWindowSet;
  readonly statusProvider: RuntimePlayerBrowserSourceStatusProvider;
}): RuntimePlayerBrowserSourceBridgeRegistration {
  const { controlWindow } = input.windows;
  ipcMain.handle(browserSourceBridgeChannels.getStatus, event => {
    const sender = assertControlSender(event, controlWindow, "both");
    return forWindow(input.statusProvider.getStatus(), sender !== controlWindow);
  });

  const unsubscribe = input.statusProvider.onStatusChanged(status => {
    sendControlEvent(controlWindow, browserSourceBridgeChannels.statusChanged, forWindow(status, false), "control");
    sendControlEvent(controlWindow, browserSourceBridgeChannels.statusChanged, forWindow(status, true), "settings");
  });

  return { dispose: unsubscribe };
}

function forWindow(status: RuntimePlayerBrowserSourceStatus, settings: boolean): RuntimePlayerBrowserSourceStatus {
  // A renderer error, boot message or script source may itself name the authenticated URL.
  const clean = (text: string) => text.replace(/(?:https?|wss?):\/\/\S+|token=[^&\s]+/gi, "[URL]");
  const client = status.latestClientDiagnostic;
  const renderer = status.latestRendererDiagnostics;
  return {
    ...status,
    statusLabel: clean(status.statusLabel),
    browserSourceUrl: settings ? status.browserSourceUrl : null,
    errorMessage: status.errorMessage && clean(status.errorMessage),
    runtimeExport: {
      ...status.runtimeExport, statusLabel: clean(status.runtimeExport.statusLabel),
      summary: settings ? status.runtimeExport.summary : null
    },
    latestClientDiagnostic: settings && client ? {
      ...client, message: client.message && clean(client.message), source: client.source && clean(client.source)
    } : null,
    latestRendererDiagnostics: settings && renderer ? {
      ...renderer, message: renderer.message && clean(renderer.message)
    } : null
  };
}
