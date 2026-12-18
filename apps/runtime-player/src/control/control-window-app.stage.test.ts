import { describe, expect, it, vi } from "vitest";

import type { CharacterApi, CharacterSelectionStatus } from "../preload/character-bridge-contract";
import type { PhysiologyStatus } from "../preload/physiology-bridge-contract";
import type { RuntimePlayerApi } from "../preload/runtime-player-bridge-contract";
import { connectControlWindowPhysiologyStatusBridge, connectControlWindowTrackingBridge } from "./control-window-app";
import { subscribeStageSettingsWarning } from "./stage-settings-warning";

describe("Control Stage settings outside Overview", () => {
  it("keeps preview visibility and a later 3D failure ahead of a delayed 2D read", async () => {
    const saved = { selectedModelId: "day", warningMessage: null };
    const current: CharacterSelectionStatus = {
      selectedModelId: "sky", displayedModelId: "sky", displayedKind: "3d", warningMessage: null,
      previewVisible: false
    };
    const failed: CharacterSelectionStatus = {
      ...current, displayedModelId: null, displayedKind: null, errorMessage: "3D runtime stopped."
    };
    const onStatusChanged = vi.fn<CharacterApi["onStatusChanged"]>().mockReturnValue(vi.fn());
    const onWarning = vi.fn();
    const onStatus = vi.fn();
    const dispose = subscribeStageSettingsWarning({
      read: async () => ({ list: null, status: saved }), onStatusChanged
    }, onWarning, onStatus);
    const emit = onStatusChanged.mock.calls[0]![0];
    emit(current);
    emit(failed);
    await Promise.resolve();
    expect(onStatus.mock.calls).toEqual([[current], [failed]]);
    expect(onWarning.mock.calls).toEqual([[null], ["3D runtime stopped."]]);
    emit(saved);
    expect(onWarning).toHaveBeenLastCalledWith(null);
    dispose();
    emit(failed);
    expect(onStatus).toHaveBeenCalledTimes(3);
    expect(onWarning).toHaveBeenCalledTimes(3);
  });

  it("keeps a newer save warning, clears it on recovery and unsubscribes", async () => {
    const saved = { selectedModelId: "day", warningMessage: null };
    const unsubscribe = vi.fn();
    const onStatusChanged = vi.fn<CharacterApi["onStatusChanged"]>().mockReturnValue(unsubscribe);
    const onWarning = vi.fn();
    const dispose = subscribeStageSettingsWarning({
      read: async () => ({ list: null, status: saved }), onStatusChanged
    }, onWarning);
    const emit = onStatusChanged.mock.calls[0]![0];
    emit({ ...saved, warningMessage: "Could not save framing." });
    await Promise.resolve();
    expect(onWarning.mock.calls).toEqual([["Could not save framing."]]);
    emit(saved);
    expect(onWarning).toHaveBeenLastCalledWith(null);
    dispose();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("reports an existing migration warning when leaving Overview", async () => {
    const status: CharacterSelectionStatus = { selectedModelId: null, warningMessage: "Migration pending." };
    const onWarning = vi.fn();
    const dispose = subscribeStageSettingsWarning({
      read: async () => ({ list: null, status }),
      onStatusChanged: () => vi.fn()
    }, onWarning);
    await Promise.resolve();
    expect(onWarning).toHaveBeenCalledWith(status.warningMessage);
    dispose();
  });
});

describe("Control drive discovery", () => {
  const tracking = { available: false } as PhysiologyStatus;
  const autonomous = { available: true } as PhysiologyStatus;
  function setup(getStatus: RuntimePlayerApi["physiology"]["getStatus"]) {
    const unsubscribe = vi.fn();
    const onStatusChanged = vi.fn<RuntimePlayerApi["physiology"]["onStatusChanged"]>()
      .mockReturnValue(unsubscribe);
    const onStatus = vi.fn();
    const onError = vi.fn();
    const connection = connectControlWindowPhysiologyStatusBridge({
      runtimePlayer: { physiology: { getStatus, onStatusChanged } },
      onStatus, onError
    });
    return { ...connection, onStatus, onError, unsubscribe, notify: onStatusChanged.mock.calls[0]![0] };
  }

  it("reports an initial IPC failure and recovers on explicit retry without an event", async () => {
    const read = vi.fn<() => Promise<PhysiologyStatus>>()
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce(tracking);
    const bridge = setup(read);
    await Promise.resolve();
    expect(bridge.onError).toHaveBeenCalledOnce();
    expect(bridge.onStatus).not.toHaveBeenCalled();
    bridge.retry();
    await Promise.resolve();
    expect(bridge.onStatus).toHaveBeenCalledWith(tracking);
    bridge.dispose();
    expect(bridge.unsubscribe).toHaveBeenCalledOnce();
  });

  it.each(["success", "error"])("keeps the newer autonomous notification over a delayed %s", async (result) => {
    const bridge = setup(async () => {
      if (result === "error") throw new Error("Late rejection");
      return tracking;
    });
    bridge.notify(autonomous);
    await Promise.resolve();
    expect(bridge.onStatus.mock.calls).toEqual([[autonomous]]);
    expect(bridge.onError).not.toHaveBeenCalled();
    bridge.dispose();
  });

  it("discards stale reads after a second attempt or disposal", async () => {
    const read = vi.fn<() => Promise<PhysiologyStatus>>()
      .mockResolvedValueOnce(tracking)
      .mockResolvedValueOnce(autonomous)
      .mockRejectedValueOnce(new Error("Closed"));
    const bridge = setup(read);
    bridge.retry();
    await Promise.resolve();
    expect(bridge.onStatus.mock.calls).toEqual([[autonomous]]);
    bridge.retry();
    bridge.dispose();
    await Promise.resolve();
    expect(bridge.onError).not.toHaveBeenCalled();
  });
});

describe("Control tracking availability", () => {
  function setup(physiologyAvailable: boolean | undefined) {
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const read = vi.fn(async () => "initial");
    const status = { getStatus: read, onStatusChanged: subscribe };
    const runtimePlayer = {
      input: { ...status, getDiagnostics: read, onDiagnosticsChanged: subscribe },
      inputProfile: status,
      modelMapping: status
    } as unknown as Pick<RuntimePlayerApi, "input" | "inputProfile" | "modelMapping">;
    const onInput = vi.fn();
    const onDiagnostics = vi.fn();
    const onProfile = vi.fn();
    const onMapping = vi.fn();
    const dispose = connectControlWindowTrackingBridge({
      runtimePlayer, physiologyAvailable, onInput, onDiagnostics, onProfile, onMapping, onError: vi.fn()
    });
    return { read, subscribe, unsubscribe, dispose, onInput, onDiagnostics, onProfile, onMapping };
  }

  it.each([undefined, true])("skips absent handlers while availability is %s", (available) => {
    const { read, subscribe } = setup(available);
    expect(read).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("reads all four tracking snapshots and releases subscriptions", async () => {
    const bridge = setup(false);
    await Promise.resolve();
    expect(bridge.read).toHaveBeenCalledTimes(4);
    expect(bridge.onInput).toHaveBeenCalledWith("initial", true);
    expect(bridge.onDiagnostics).toHaveBeenCalledOnce();
    expect(bridge.onProfile).toHaveBeenCalledOnce();
    expect(bridge.onMapping).toHaveBeenCalledOnce();
    bridge.dispose?.();
    expect(bridge.unsubscribe).toHaveBeenCalledTimes(4);
  });
});
