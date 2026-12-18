import { BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";

import {
  spout2Channels as channels,
  spout2FrameBytes,
  type Spout2Command,
  type Spout2Update
} from "../../../preload/spout2-contract";
import { validateRuntimePlayerSlotName } from "../../profile-slots/slot-name";
import type { StageOutputSink } from "../../stage/stage-output";
import type { ConnectOutput, Spout2OutputEndpoint } from "../output-endpoint";
import { openSpout2Sender } from "./spout2-sender";

interface Spout2Options {
  readonly slotName: string;
  readonly helperPath: string;
  readonly preloadPath: string;
}

export function createSpout2Output(options: Spout2Options): Spout2OutputEndpoint {
  const validation = validateRuntimePlayerSlotName(options.slotName);
  if (!validation.ok) throw new Error(validation.reason);
  const senderName = `RiggingLab-Stage-${options.slotName}`;
  let session: ReturnType<typeof createSession> | undefined;
  return {
    senderName,
    async start(connect, onError) {
      if (session) throw new Error("Spout2 is already active");
      session = createSession(options, senderName, connect, onError);
      await session.start();
    },
    async stop() {
      const previous = session;
      if (!previous) return;
      await previous.stop();
      if (session === previous) session = undefined;
    }
  };
}

function createSession(
  options: Spout2Options,
  senderName: string,
  connect: ConnectOutput,
  onError: (message: string) => void
) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: options.preloadPath,
      offscreen: true,
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  const contents = window.webContents;
  const ipc = contents.ipc;
  let sender: ReturnType<typeof openSpout2Sender> | undefined;
  let disconnect: (() => void) | undefined;
  let closing: Promise<void> | undefined;
  let stopped = false;
  let running = false;
  let generation = 0;
  let replay: Spout2Command[] | null = [];
  let writing = Promise.resolve();
  let rejectStart: (error: Error) => void;
  let timer: NodeJS.Timeout;

  function stop() {
    if (closing) return closing;
    stopped = true;
    clearTimeout(timer);
    if (!running) rejectStart(new Error("Spout2 start cancelled"));
    closing = Promise.resolve().then(async () => {
      try {
        disconnect?.();
        disconnect = undefined;
      } finally {
        try {
          ipc.removeHandler(channels.pixels);
          ipc.removeAllListeners(channels.ready);
          ipc.removeAllListeners(channels.failure);
          if (!window.isDestroyed()) window.destroy();
        } finally {
          await sender?.stop();
        }
      }
    }).catch((error) => {
      // A late close after the deadline must still allow the owner's retry.
      closing = undefined;
      throw error;
    });
    return closing;
  }

  function fail(cause: unknown) {
    if (stopped) return;
    const error = cause instanceof Error ? cause : new Error(String(cause));
    if (!running) rejectStart(error);
    // The owner also awaits stop(), including on startup failure.
    void stop().catch(() => {});
    if (running) onError(error.message);
  }

  function send(commands: readonly Spout2Command[]) {
    try {
      contents.send(channels.update, { generation, commands } satisfies Spout2Update);
    } catch (error) {
      fail(error);
    }
  }

  function publish(command: Spout2Command) {
    if (stopped) return;
    if (command.kind === "load" || command.kind === "clear") generation++;
    if (replay) replay.push(command);
    else send([command]);
  }

  const sink: StageOutputSink = {
    publishRuntimeExportLoaded: (payload, selection, dynamics = null) =>
      publish({ kind: "load", payload, selection: selection ?? null, dynamics }),
    clearRuntimeExport: () => publish({ kind: "clear" }),
    publishActiveVariantSelection: (selection) => publish({ kind: "variants", selection }),
    publishDynamicsTuningProfile: (dynamics) => publish({ kind: "dynamics", dynamics }),
    publishLiveParameterFrame: (frame) => publish({ kind: "live", frame }),
    clearLatestFrame: () => publish({ kind: "reset" }),
    publishStageDisplayState: ({ stageView }) =>
      publish({ kind: "display", transform: stageView.transform })
  };

  function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
    return !stopped && event.sender === contents && event.senderFrame === contents.mainFrame;
  }

  function start() {
    return new Promise<void>((resolve, reject) => {
      rejectStart = reject;
      timer = setTimeout(() => fail("Spout2 startup timed out"), 15000);
      try {
        sender = openSpout2Sender(options.helperPath, senderName, () => {
          if (stopped) return;
          clearTimeout(timer);
          running = true;
          resolve();
        }, fail);
        contents.setFrameRate(60);
        contents.setWindowOpenHandler(() => ({ action: "deny" }));
        contents.on("will-navigate", (event) => event.preventDefault());
        contents.on("preload-error", (_event, _path, error) => fail(error));
        contents.on("render-process-gone", (_event, details) =>
          fail(`Spout2 renderer exited: ${details.reason}`));
        contents.on("unresponsive", () => fail("Spout2 renderer unresponsive"));
        window.on("closed", () => fail("Spout2 window closed"));
        ipc.on(channels.failure, (event, message) => {
          if (trusted(event)) fail(message);
        });
        ipc.on(channels.ready, (event) => {
          if (!trusted(event) || !replay) return;
          try {
            disconnect = connect(sink);
            send(replay);
            replay = null;
          } catch (error) {
            fail(error);
          }
        });
        ipc.handle(channels.pixels, (event, version: number, pixels: Uint8Array) => {
          if (!trusted(event) || !generation || version !== generation) return;
          if (!(pixels instanceof Uint8Array) || pixels.byteLength !== spout2FrameBytes) {
            fail("Invalid Spout2 frame");
            return;
          }
          // At most two requests can be outstanding. A model exchange can
          // invalidate the second image while the first is still writing.
          writing = writing.then(() => {
            if (!stopped && version === generation) return sender?.write(pixels);
          }).catch(fail);
          return writing;
        });
        void window.loadURL("data:text/html,<canvas></canvas>").catch(fail);
      } catch (error) {
        fail(error);
      }
    });
  }
  return { start, stop };
}
