import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import { assertControlSender, bindSettingsWindow, sendControlEvent } from "./control-ipc";

function makeWindow() {
  const closed = vi.fn(() => false);
  const destroyed = vi.fn(() => false);
  const send = vi.fn();
  const window = {
    isDestroyed: closed,
    webContents: { mainFrame: {}, send, isDestroyed: destroyed }
  } as unknown as BrowserWindow;
  const sender = window.webContents;
  return { window, send, closed, destroyed, event: { sender, senderFrame: sender.mainFrame } };
}

describe("Control IPC", () => {
  it("grants each scope only to the live, bound top-level senders", () => {
    const control = makeWindow();
    const settings = makeWindow();
    const other = makeWindow();
    bindSettingsWindow(control.window, settings.window);
    expect(assertControlSender(control.event, control.window, "control")).toBe(control.window);
    expect(assertControlSender(settings.event, control.window, "settings")).toBe(settings.window);
    expect(() => assertControlSender(settings.event, control.window, "control")).toThrow();
    expect(() => assertControlSender(control.event, control.window, "settings")).toThrow();
    for (const event of [
      other.event, { ...settings.event, senderFrame: null },
      { ...control.event, senderFrame: other.event.senderFrame }, {} as IpcMainInvokeEvent
    ]) expect(() => assertControlSender(event, control.window, "both")).toThrow();
    settings.destroyed.mockReturnValue(true);
    expect(() => assertControlSender(settings.event, control.window, "both")).toThrow();
    settings.destroyed.mockReturnValue(false);
    control.closed.mockReturnValue(true);
    expect(() => assertControlSender(settings.event, control.window, "both")).toThrow();
    sendControlEvent(control.window, "status", 0);
    expect(settings.send).not.toHaveBeenCalled();
  });

  it("ignores late cleanup of an old settings window and directs private events only to the intended window", () => {
    const control = makeWindow();
    const old = makeWindow();
    const settings = makeWindow();
    const releaseOld = bindSettingsWindow(control.window, old.window);
    const release = bindSettingsWindow(control.window, settings.window);
    releaseOld();
    expect(() => assertControlSender(old.event, control.window, "both")).toThrow();
    expect(assertControlSender(settings.event, control.window, "both")).toBe(settings.window);
    sendControlEvent(control.window, "status", 1);
    sendControlEvent(control.window, "public", 2, "control");
    sendControlEvent(control.window, "private", 3, "settings");
    release();
    sendControlEvent(control.window, "status", 4);
    expect(old.send).not.toHaveBeenCalled();
    expect(control.send.mock.calls).toEqual([["status", 1], ["public", 2], ["status", 4]]);
    expect(settings.send.mock.calls).toEqual([["status", 1], ["private", 3]]);
  });
});
