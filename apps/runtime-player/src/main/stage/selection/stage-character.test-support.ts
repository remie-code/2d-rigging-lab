import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { expect, vi } from "vitest";

import { createCharacterBridge } from "../../../preload/character-bridge";
import type { BrowserWindow } from "electron";
import { bindSettingsWindow } from "../../window-management/control-ipc";
import { characterBridgeChannels } from "../../../preload/character-bridge-channels";
import { physiologyBridgeChannels } from "../../../preload/physiology-bridge-channels";
import type { PhysiologyStatus } from "../../../preload/physiology-bridge-contract";
import type { CharacterEdit } from "../../../preload/character-bridge-contract";
import { runtimeExportBridgeChannels as exportsIpc } from "../../../preload/runtime-export-bridge-channels";
import { stageViewBridgeChannels as viewIpc } from "../../../preload/stage-view-bridge-channels";
import type {
  RuntimePlayerStageViewTransform, RuntimePlayerWindowBounds
} from "../../../preload/runtime-player-bridge-contract";
import { RuntimePlayerBrowserSourceServer } from "../../broadcast-source/browser-source-server";
import { RuntimePlayerControlChannelServer } from "../../controllers/autonomous/control-channel/channel-server";
import { RuntimePlayerControlChannelDiagnosticLog } from "../../controllers/autonomous/control-channel/fire-diagnostics";
import { IFacialMocapUdpReceiver } from "../../controllers/tracking/input-adapters/ifacialmocap/ifacialmocap-udp-receiver";
import type { RuntimePlayerHostRole } from "../../profile-slots/host-role";
import { resolveRuntimePlayerSlotLaunch } from "../../profile-slots/role-launch-resolution";
import { createRuntimePlayerStage } from "../runtime-player-stage";

// Each Stage would have a separate Electron process. Keep its windows, IPC
// registrations and dialog choices isolated even during parallel startup.
type Handler = (event: unknown, request?: unknown, expected?: unknown) => unknown;
const settingsOnly = new Set<string>([characterBridgeChannels.edit, characterBridgeChannels.register,
  exportsIpc.openDirectory, viewIpc.resetView, viewIpc.setAlwaysOnTop, viewIpc.updateStageMotionSettings]);
class Desktop {
  windows: FakeWindow[] = [];
  settings?: FakeWindow;
  handlers = new Map<string, Handler>();
  showOpenDialog = vi.fn();

  async invoke(channel: string, request?: unknown, window = settingsOnly.has(channel) ? this.settings! : this.windows[0]!,
    expected?: unknown) {
    const handler = this.handlers.get(channel);
    if (!handler) throw new Error(`Missing IPC handler: ${channel}`);
    const sender = window.webContents;
    return handler({ sender, senderFrame: sender.mainFrame }, request, expected);
  }
}
const desktop = new AsyncLocalStorage<Desktop>();

class FakeWindow extends EventEmitter {
  webContents = { mainFrame: {}, isDestroyed: () => false, send: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn() };
  private bounds: RuntimePlayerWindowBounds;
  constructor({ x = 0, y = 0, width, height }: RuntimePlayerWindowBounds) {
    super();
    this.bounds = { x, y, width, height };
    desktop.getStore()!.windows.push(this);
  }
  getBounds = () => ({ ...this.bounds });
  setBounds(bounds: RuntimePlayerWindowBounds) {
    const previous = this.bounds;
    this.bounds = { ...bounds };
    if (previous.x !== bounds.x || previous.y !== bounds.y) this.emit("move");
    if (previous.width !== bounds.width || previous.height !== bounds.height) this.emit("resize");
  }
  isDestroyed = () => false;
  isMinimized = () => false;
  private visible = true;
  isVisible = () => this.visible;
  show = () => { this.visible = true; };
  showInactive = this.show;
  focus = vi.fn();
  hide = () => { this.visible = false; };
  setIgnoreMouseEvents = vi.fn();
  setAlwaysOnTop = vi.fn();
  setTitle = vi.fn();
  loadFile = vi.fn();
  loadURL = vi.fn();
}

vi.mock("electron", () => ({
  app: { isPackaged: false },
  screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 720 } }) },
  get BrowserWindow() { return FakeWindow; },
  get dialog() { return { showOpenDialog: desktop.getStore()!.showOpenDialog }; },
  ipcMain: {
    handle: (name: string, handler: Handler) => desktop.getStore()!.handlers.set(name, handler),
    removeHandler: (name: string) => desktop.getStore()!.handlers.delete(name)
  },
  ipcRenderer: {
    invoke: (name: string, request?: unknown) => desktop.getStore()!.invoke(name, request)
  }
}));
vi.mock("../../window-management/runtime-player-tray-menu", () => ({
  registerRuntimePlayerTrayMenu: () => ({ refresh: vi.fn(), dispose: vi.fn() })
}));

const running = new Set<() => Promise<void>>();

export function isolateStages() {
  // Never advance the debounce timers. Exchange and shutdown must drain edits.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(RuntimePlayerControlChannelDiagnosticLog.prototype, "record").mockImplementation(() => {});
  vi.spyOn(RuntimePlayerControlChannelServer.prototype, "open").mockRejectedValue(new Error("Channel disabled"));
  vi.spyOn(IFacialMocapUdpReceiver.prototype, "start").mockResolvedValue(undefined);
  vi.spyOn(RuntimePlayerBrowserSourceServer.prototype, "start")
    .mockImplementation(async function (this: RuntimePlayerBrowserSourceServer) {
      return this.getStatus();
    });
}

export async function closeStages() {
  await Promise.all([...running].map(quit => quit()));
}

export async function launchStage(defaultUserDataPath: string, role: RuntimePlayerHostRole = "trackingHost") {
  const launch = resolveRuntimePlayerSlotLaunch({ defaultUserDataPath, argv: [`--role=${role}`] });
  if (launch.kind !== "role-resolved") throw new Error("Invalid test role");
  const context = new Desktop();
  const run = <T>(action: () => T) => desktop.run(context, action);
  let onQuit!: () => void;
  const flushed = new Promise<void>(resolve => { onQuit = resolve; });
  const stage = createRuntimePlayerStage(launch, { quit: onQuit, getPicturesPath: () => defaultUserDataPath });
  let unbind = () => {};
  const quit = () => run(async () => {
    unbind();
    stage.handleBeforeQuit({ preventDefault: vi.fn() });
    await flushed;
    stage.dispose();
    running.delete(quit);
  });
  running.add(quit);
  await run(stage.initialize);
  context.settings = run(() => new FakeWindow({ x: 0, y: 0, width: 1000, height: 656 }));
  unbind = bindSettingsWindow(context.windows[0] as unknown as BrowserWindow, context.settings as unknown as BrowserWindow);
  const characters = createCharacterBridge();
  const choose = (directory: string) =>
    context.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [directory] });

  return {
    slot: launch.slotUserDataPath,
    quit,
    controlSend: context.windows[0]!.webContents.send,
    previewSend: context.windows[1]!.webContents.send,
    previewVisible: context.windows[1]!.isVisible,
    previewBounds: context.windows[1]!.getBounds,
    movePreview: (bounds: RuntimePlayerWindowBounds) => run(() => context.windows[1]!.setBounds(bounds)),
    state: () => run(() => context.invoke(viewIpc.getState)),
    focusPreview: () => run(() => context.invoke(viewIpc.focusStage)),
    resetView: () => run(() => context.invoke(viewIpc.resetView)),
    alwaysOnTop: (value: boolean) => run(() => context.invoke(viewIpc.setAlwaysOnTop, value)),
    setReaction: (reaction: number) => run(() => context.invoke(viewIpc.updateStageMotionSettings, { reaction })),
    read: () => run(characters.read),
    physiology: () => run(() => context.invoke(physiologyBridgeChannels.getStatus, undefined, context.settings)) as Promise<PhysiologyStatus>,
    gaze: (tone: number, expected: PhysiologyStatus["runtimeExport"]) => run(() => context.invoke(
      physiologyBridgeChannels.updateTone, { section: "gaze", field: "dwell", tone }, context.settings, expected)),
    edit: (request: CharacterEdit, directory?: string) => {
      if (directory) choose(directory);
      return run(() => characters.edit!(request));
    },
    retry: () => run(characters.retry),
    select: (modelId: string) => run(() => characters.select(modelId)),
    async register(directory: string, name: string, kind: "2d" | "3d" = "2d") {
      choose(directory);
      const result = await run(() => characters.register({
        characterName: name, modelName: name, ...(kind === "3d" && { kind })
      }));
      expect(result).toMatchObject({ result: "registered" });
      if (result.result !== "registered") throw new Error("Registration failed");
      return result.modelId;
    },
    open(directory: string) {
      choose(directory);
      return run(() => context.invoke(exportsIpc.openDirectory));
    },
    restore: () => run(() => context.invoke(exportsIpc.restoreLastDirectory, { reason: "startup" })),
    payload: () => run(() => context.invoke(exportsIpc.getLoadedPayload, undefined, context.windows[1])),
    view: () => run(() => context.invoke(viewIpc.getViewTransform)),
    adjust: (transform: RuntimePlayerStageViewTransform) =>
      run(() => context.invoke(viewIpc.reportViewTransform, transform, context.windows[1]))
  };
}
