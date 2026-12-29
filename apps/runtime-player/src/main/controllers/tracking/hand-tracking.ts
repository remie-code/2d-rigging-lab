import { ipcMain, type BrowserWindow } from "electron";
import { handTrackingBridgeChannels as channels } from "../../../preload/hand-tracking-bridge-channels";
import type { HandCamera, HandTrackingStatus } from "../../../preload/hand-tracking-bridge-contract";
import type { ThreeDHandChannel } from "../../stage/three-d/three-d-runtime";
import { assertControlSender, sendControlEvent } from "../../window-management/control-ipc";
import type { HandNative } from "./hand-native";
import { handDefaults, handPreferences, readHandPreferences, saveHandPreferences } from "./hand-preferences";
import { HandRun } from "./hand-run";

export function registerHandTracking(input: {
  controlWindow: BrowserWindow;
  userDataPath: string;
  native?: HandNative | undefined;
  getMotionMirror: () => boolean;
}) {
  const { controlWindow, userDataPath, native } = input;
  let status: HandTrackingStatus = {
    preferences: handDefaults, revision: 0, state: "off", connected: false,
    saveState: "saved", message: "手のトラッキングはオフです。"
  };
  let closed = false;
  let binding: { channel: ThreeDHandChannel | undefined } | undefined;
  let loading: Promise<void> | undefined;
  let pending = Promise.resolve();
  let listing: { controller: AbortController; result: Promise<HandCamera[]> } | undefined;
  let viewer: BrowserWindow | undefined;

  function publish(change: Partial<HandTrackingStatus>) {
    status = { ...status, ...change, revision: status.revision + 1 };
    if (!closed) sendControlEvent(controlWindow, channels.statusChanged, status);
  }

  function report(state: HandTrackingStatus["state"], message: string) {
    if (state !== status.state || message !== status.message) publish({ state, message });
  }

  const run = native && new HandRun(native, report, frame => {
    if (viewer && !viewer.isDestroyed() && !viewer.webContents.isDestroyed()) {
      viewer.webContents.send(channels.preview, frame);
    }
  });

  function clearPreview() {
    const old = viewer;
    viewer = undefined;
    if (!old) return;
    old.removeListener("closed", clearPreview);
    if (!old.isDestroyed() && !old.webContents.isDestroyed()) {
      old.webContents.removeListener("did-start-loading", clearPreview);
      old.webContents.removeListener("render-process-gone", clearPreview);
    }
    run?.setPreview(false);
  }

  function reconcile() {
    if (closed) return;
    const { enabled, cameraId } = status.preferences;
    const channel = binding?.channel;
    if (status.connected && enabled && cameraId && channel && run) {
      run.select({ cameraId, channel, mirror: input.getMotionMirror() });
      return;
    }
    clearPreview();
    void run?.stop();
    if (status.saveState === "read-error") report("error", "手の設定を読み込めません。設定ファイルを確認してください。");
    else if (!enabled) report("off", "手のトラッキングはオフです。");
    else if (!channel || !run) report("unavailable", "手のトラッキングに対応した 3D モデルを選択してください。");
    else if (!cameraId) report("idle", "手のトラッキング用のカメラを選択してください。");
    else report("idle", "接続すると手のトラッキングを開始します。");
  }

  function load() {
    return loading ??= readHandPreferences(userDataPath).then(
      preferences => publish({ preferences }),
      () => publish({ saveState: "read-error" })
    ).then(reconcile);
  }

  function connect() {
    if (closed || status.connected) return;
    publish({ connected: true });
    if (loading) reconcile();
    else void load();
  }

  async function disconnect() {
    if (status.connected) publish({ connected: false });
    clearPreview();
    listing?.controller.abort();
    const stopped = run?.stop();
    reconcile();
    await Promise.allSettled([stopped, listing?.result]);
  }

  ipcMain.handle(channels.getStatus, async event => {
    assertControlSender(event, controlWindow, "both");
    await load();
    return status;
  });

  ipcMain.handle(channels.update, async (event, patch: unknown) => {
    assertControlSender(event, controlWindow, "settings");
    await load();
    assertControlSender(event, controlWindow, "settings");
    if (closed || status.saveState === "read-error") return status;
    const preferences = handPreferences(patch, status.preferences);
    if (preferences.cameraId !== status.preferences.cameraId) clearPreview();
    publish({ preferences, saveState: "saving" });
    reconcile();
    // State changes (including camera failures) can advance revision during a save.
    // Only a newer settings object supersedes this write.
    pending = pending.then(async () => {
      try {
        await saveHandPreferences(userDataPath, preferences);
        if (status.preferences === preferences) publish({ saveState: "saved" });
      } catch {
        if (status.preferences === preferences) publish({ saveState: "save-error" });
      }
    });
    await pending;
    return status;
  });

  ipcMain.handle(channels.listCameras, async event => {
    assertControlSender(event, controlWindow, "settings");
    if (closed || !binding?.channel || !native) return [];
    if (!listing) {
      const controller = new AbortController();
      const result = native.list(controller.signal).finally(() => { listing = undefined; });
      listing = { controller, result };
    }
    return listing.result;
  });

  ipcMain.handle(channels.setPreview, (event, enabled: unknown) => {
    const sender = assertControlSender(event, controlWindow, "settings");
    if (typeof enabled !== "boolean") throw new Error("プレビューの指定が正しくありません。");
    clearPreview();
    if (!enabled || closed || !run || !binding?.channel || !status.connected ||
        !status.preferences.enabled || !status.preferences.cameraId) return;
    viewer = sender;
    sender.once("closed", clearPreview);
    sender.webContents.once("did-start-loading", clearPreview);
    sender.webContents.once("render-process-gone", clearPreview);
    run.setPreview(true);
  });

  return {
    connect,
    disconnect,
    refreshMotionMirror: reconcile,
    bind(channel?: ThreeDHandChannel) {
      const current = { channel };
      binding = current;
      reconcile();
      return () => {
        if (binding !== current) return;
        binding = undefined;
        listing?.controller.abort();
        reconcile();
      };
    },
    flush: () => pending,
    async close() {
      closed = true;
      await Promise.all([disconnect(), loading, pending]);
    }
  };
}
