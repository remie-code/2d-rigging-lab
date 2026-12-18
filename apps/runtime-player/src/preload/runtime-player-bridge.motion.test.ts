import { expect, it, vi } from "vitest";
import type { RuntimePlayerApi } from "./runtime-player-bridge-contract";
import { installRuntimePlayerBridge } from "./runtime-player-bridge";
import { modelMappingBridgeChannels } from "./model-mapping-bridge-channels";
import { dynamicsTuningBridgeChannels } from "./dynamics-tuning-bridge-channels";
import { physiologyBridgeChannels } from "./physiology-bridge-channels";

const mocks = vi.hoisted(() => ({ exposeInMainWorld: vi.fn(), invoke: vi.fn() }));
vi.mock("electron", () => ({ contextBridge: mocks, ipcRenderer: mocks }));

it("forwards the displayed export on each motion update, reset and save retry", () => {
  installRuntimePlayerBridge();
  const api = mocks.exposeInMainWorld.mock.calls[0]![1] as RuntimePlayerApi;
  const model = { packageId: "fixture", packageRevision: 3, loadedAtIso: "current", modelDisplayName: "fixture" };
  api.modelMapping.regenerateAutoMapping(model);
  api.modelMapping.resetToAutoMap(model);
  api.modelMapping.retryProfileSave(model);
  api.modelMapping.updateSlot({ slotId: "body-z", reset: true }, model);
  api.modelMapping.setVowelLipsyncEnabled({ enabled: true }, model);
  api.dynamicsTuning.updateGroup({ groupId: "hair", damping: 4 }, model);
  api.dynamicsTuning.resetGroup({ groupId: "hair" }, model);
  api.dynamicsTuning.retryProfileSave(model);
  api.physiology.updateTone({ section: "gaze", field: "dwell", tone: .75 }, model);
  api.physiology.setStagePresenceEnabled({ enabled: true }, model);
  api.physiology.resetSection({ section: "gaze" }, model);
  api.physiology.retryProfileSave(model);
  expect(mocks.invoke.mock.calls).toEqual([
    [modelMappingBridgeChannels.regenerateAutoMapping, model],
    [modelMappingBridgeChannels.resetToAutoMap, model],
    [modelMappingBridgeChannels.retryProfileSave, model],
    [modelMappingBridgeChannels.updateSlot, { slotId: "body-z", reset: true }, model],
    [modelMappingBridgeChannels.setVowelLipsyncEnabled, { enabled: true }, model],
    [dynamicsTuningBridgeChannels.updateGroup, { groupId: "hair", damping: 4 }, model],
    [dynamicsTuningBridgeChannels.resetGroup, { groupId: "hair" }, model],
    [dynamicsTuningBridgeChannels.retryProfileSave, model],
    [physiologyBridgeChannels.updateTone, { section: "gaze", field: "dwell", tone: .75 }, model],
    [physiologyBridgeChannels.setStagePresenceEnabled, { enabled: true }, model],
    [physiologyBridgeChannels.resetSection, { section: "gaze" }, model],
    [physiologyBridgeChannels.retryProfileSave, model]
  ]);
});
