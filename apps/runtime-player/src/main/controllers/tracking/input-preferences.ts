import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ipcMain, type BrowserWindow } from "electron";

import { inputPreferencesBridgeChannels as channels } from "../../../preload/input-preferences-bridge-channels";
import type { InputPreferences, InputPreferencesStatus } from "../../../preload/input-preferences-bridge-contract";
import { assertControlSender, sendControlEvent } from "../../window-management/control-ipc";
import { readInputConnectRequest } from "./input-connect-request-validation";
import { IFACIALMOCAP_DEFAULT_UDP_PORT } from "./input-adapters/ifacialmocap/ifacialmocap-udp-start-request";

const defaults: InputPreferences = {
  autoReceive: true, motionMirror: true, trackedStance: true, receivePort: IFACIALMOCAP_DEFAULT_UDP_PORT, iphoneHost: ""
};

function validate(value: unknown, base?: InputPreferences): InputPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).some(key => !Object.hasOwn(defaults, key))) {
    throw new Error("入力設定の形式が正しくありません。");
  }
  const settings = { ...base, ...value };
  const { autoReceive, motionMirror, trackedStance } = settings;
  if (typeof autoReceive !== "boolean" || typeof motionMirror !== "boolean" ||
    typeof trackedStance !== "boolean" || typeof settings.receivePort !== "number" || typeof settings.iphoneHost !== "string") {
    throw new Error("入力設定の値が正しくありません。");
  }
  const { receivePort, iphoneHost } = readInputConnectRequest(settings);
  return { autoReceive, motionMirror, trackedStance, receivePort, iphoneHost: iphoneHost ?? "" };
}

async function read(path: string): Promise<InputPreferences> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaults;
    throw error;
  }
  const { version, ...settings } = JSON.parse(text);
  if (version !== 1) throw new Error("入力設定のバージョンが違います。");
  return validate({ trackedStance: true, ...settings });
}

export function registerInputPreferences(input: {
  readonly controlWindow: BrowserWindow;
  readonly userDataPath: string;
  readonly onThreeDMotionChanged: () => void;
  readonly onMirrorChanged: () => void;
}) {
  const path = join(input.userDataPath, "input-preferences.json");
  let status: InputPreferencesStatus = { preferences: defaults, revision: 0, saveState: "saved" };
  let loading: Promise<void> | undefined;
  let recovering = false;
  let pending = Promise.resolve();
  let closed = false;

  function set(preferences: InputPreferences, saveState: InputPreferencesStatus["saveState"], errorMessage?: string) {
    const mirrorChanged = status.preferences.motionMirror !== preferences.motionMirror;
    const stanceChanged = status.preferences.trackedStance !== preferences.trackedStance;
    status = { preferences, revision: status.revision + 1, saveState, ...(errorMessage ? { errorMessage } : {}) };
    if (closed) return;
    if (mirrorChanged || stanceChanged) input.onThreeDMotionChanged();
    if (mirrorChanged) input.onMirrorChanged();
    sendControlEvent(input.controlWindow, channels.statusChanged, status);
  }

  async function load() {
    let preferences: InputPreferences;
    try {
      preferences = await read(path);
    } catch {
      set(status.preferences, "read-error", "入力設定を読み込めません。ファイルを確認して再読込してください。");
      return;
    }
    set(preferences, "saved");
  }

  async function getStatus() {
    await (loading ??= load());
    return status;
  }

  async function save(preferences: InputPreferences) {
    set(preferences, "saving");
    const revision = status.revision;
    // Serialize replacements. An older write cannot mark a newer edit saved.
    pending = pending.then(async () => {
      const temp = path + "." + randomUUID() + ".tmp";
      try {
        await mkdir(input.userDataPath, { recursive: true });
        await writeFile(temp, JSON.stringify({ version: 1, ...preferences }), { flag: "wx" });
        await rename(temp, path);
      } catch {
        await unlink(temp).catch(() => {});
        if (revision === status.revision) set(preferences, "save-error", "入力設定を保存できません。再試行してください。");
        return;
      }
      if (revision === status.revision) set(preferences, "saved");
    });
    await pending;
    return status;
  }

  function readOrRecover() {
    if (!closed && !recovering && status.saveState === "read-error") {
      recovering = true;
      loading = load().finally(() => { recovering = false; });
    }
    return getStatus();
  }

  ipcMain.handle(channels.getStatus, event => {
    assertControlSender(event, input.controlWindow, "both");
    return readOrRecover();
  });
  ipcMain.handle(channels.update, async (event, patch: unknown) => {
    assertControlSender(event, input.controlWindow, "settings");
    await getStatus();
    assertControlSender(event, input.controlWindow, "settings");
    if (closed || status.saveState === "read-error") return status;
    return save(validate(patch, status.preferences));
  });
  ipcMain.handle(channels.retrySave, event => {
    assertControlSender(event, input.controlWindow, "settings");
    return !closed && status.saveState === "save-error" ? save(status.preferences) : status;
  });
  ipcMain.handle(channels.reload, event => {
    assertControlSender(event, input.controlWindow, "settings");
    return readOrRecover();
  });

  return {
    getStatus,
    getMotionMirror: () => status.preferences.motionMirror,
    getTrackedStance: () => status.preferences.trackedStance,
    flush: () => pending,
    close: async () => {
      closed = true;
      await Promise.all([pending, loading]);
    }
  };
}
