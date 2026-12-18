import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeExportLoadedPayload } from "../../preload/runtime-export-bridge-contract";
import { runtimeVariantBridgeChannels as ipc } from "../../preload/runtime-variant-bridge-channels";
import { bindSettingsWindow } from "../window-management/control-ipc";
import type { RuntimePlayerWindowSet } from "../window-management/runtime-player-windows";
import { registerRuntimeVariantBridgeHandlers } from "./runtime-variant-bridge-handlers";

type Handler = (event: unknown, request?: unknown) => unknown;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) }
}));

function payload(packageId: string) {
  const variants = [{ variantId: "var_a", displayName: "A" }, { variantId: "var_b", displayName: "B" }];
  const model = { drawables: [], variants: { defaultActiveSelections: [], variantGroups: [
    { variantGroupId: "vgrp_single", mode: "singleSelect", variants, defaultActive: { kind: "singleSelect", variantId: "var_a" } },
    { variantGroupId: "vgrp_multi", mode: "multiToggle", variants, defaultActive: { kind: "multiToggle", variantIds: [] } }
  ] } };
  return { summary: { packageId }, artifacts: { model } } as unknown as RuntimeExportLoadedPayload;
}

function setup() {
  const window = () => ({
    isDestroyed: () => false, webContents: { isDestroyed: () => false, mainFrame: {}, send: vi.fn() }
  }) as unknown as BrowserWindow;
  const controlWindow = window(), settings = window(), stageWindow = window();
  const unbind = bindSettingsWindow(controlWindow, settings);
  const bridge = registerRuntimeVariantBridgeHandlers({ windows: { controlWindow, stageWindow } as RuntimePlayerWindowSet });
  function invoke(channel: string, request?: unknown, from = settings, frame = from.webContents.mainFrame) {
    return handlers.get(channel)!({ sender: from.webContents, senderFrame: frame }, request);
  }
  return { bridge, invoke, unbind, settings, controlWindow, stageWindow };
}

const commands = [
  [ipc.selectSingle, { variantGroupId: "vgrp_single", variantId: "var_b" }],
  [ipc.toggleMulti, { variantGroupId: "vgrp_multi", variantId: "var_b", active: true }],
  [ipc.resetToDefault, {}]
] as const;

describe("variant IPC ownership", () => {
  it("publishes only to Settings and Stage and permits changes only from the current settings main frame", () => {
    const { bridge, settings, controlWindow, stageWindow, unbind, invoke } = setup();
    const status = bridge.setRuntimeExportPayload(payload("a"));
    for (const window of [settings, stageWindow]) {
      expect(window.webContents.send).toHaveBeenCalledWith(ipc.statusChanged, status);
      expect(invoke(ipc.getStatus, undefined, window)).toEqual(status);
    }
    expect(controlWindow.webContents.send).not.toHaveBeenCalled();
    expect(() => invoke(ipc.getStatus, undefined, controlWindow)).toThrow("ウィンドウ");
    for (const [channel, data] of commands) {
      const request = { ...data, generation: status.generation };
      for (const source of [controlWindow, stageWindow]) {
        expect(() => invoke(channel, request, source)).toThrow("ウィンドウ");
      }
      expect(() => invoke(channel, request, settings, stageWindow.webContents.mainFrame)).toThrow("ウィンドウ");
      expect(invoke(channel, request)).toMatchObject({ result: "ok" });
    }
    unbind();
    expect(() => invoke(ipc.resetToDefault, { generation: status.generation })).toThrow("ウィンドウ");
  });

  it.each(commands)("rejects late %s after replacement, identical-ID reload, clear or a missing generation", (channel, data) => {
    const { bridge, invoke } = setup();
    const first = bridge.setRuntimeExportPayload(payload("a"));
    const second = bridge.setRuntimeExportPayload(payload("b"));
    const replace = (generation?: number) => invoke(channel, { ...data, generation });
    expect(replace(first.generation)).toMatchObject({ result: "error", status: second });
    const reloaded = bridge.setRuntimeExportPayload(payload("b"));
    expect(replace(second.generation)).toMatchObject({ result: "error", status: reloaded });
    expect(replace()).toMatchObject({ result: "error" });
    expect(bridge.getStatus()).toEqual(reloaded);
    expect(replace(reloaded.generation)).toMatchObject({ result: "ok" });
    const cleared = bridge.clearRuntimeExport();
    expect(replace(reloaded.generation)).toMatchObject({ result: "error", status: cleared });
  });
});
