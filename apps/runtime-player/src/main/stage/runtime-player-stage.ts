import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import { defaultStageFrame } from "../../shared/stage-frame";
import { RuntimePlayerBrowserSourceConfigStore } from "../broadcast-source/browser-source-config-store";
import { createCharacterRegistry } from "../characters/character-registry";
import { registerDynamicsTuningBridgeHandlers } from "../dynamics-tuning-bridge-handlers";
import { DynamicsTuningProfileStore } from "../dynamics-tuning-profiles/dynamics-tuning-profile-store";
import { RuntimePlayerDynamicsTuningState } from "../dynamics-tuning-profiles/dynamics-tuning-state";
import { RuntimePlayerBodyFollowState } from "../models/two-d/mapping/body-follow-state";
import { RuntimePlayerLiveMappingState } from "../models/two-d/mapping/live-mapping-state";
import { createHandNative } from "../controllers/tracking/hand-native";
import { RuntimePlayerVowelLipsyncState } from "../controllers/tracking/vowel-lipsync-estimator";
import { ModelMappingProfileStore } from "../models/two-d/mapping/profiles/model-mapping-profile-store";
import { createBrowserSourceOutput } from "../outputs/browser-source-output";
import { registerOutputBridgeHandlers } from "../outputs/output-bridge-handlers";
import { createOutputManager, type OutputManager } from "../outputs/output-manager";
import { createSpout2Output } from "../outputs/spout2/spout2-output";
import { resolveSpout2Paths } from "../outputs/spout2/spout2-paths";
import { registerPhysiologyBridgeHandlers } from "../physiology-bridge-handlers";
import { PhysiologyProfileStore } from "../physiology-profiles/physiology-profile-store";
import { RuntimePlayerPhysiologyState } from "../physiology-profiles/physiology-state";
import { adoptRuntimePlayerLegacyDefaults } from "../profile-slots/legacy-adoption";
import type { RuntimePlayerSlotLaunch } from "../profile-slots/role-launch-resolution";
import { createPreferredPortFactory } from "../profile-slots/slot-preferred-port";
import { bindAutonomousThreeD } from "../role-composition/autonomous-three-d";
import {
  composeRuntimePlayerInputSubsystem,
  type RuntimePlayerInputSubsystem
} from "../role-composition/input-subsystem";
import { registerStagePngCaptureBridgeHandlers } from "../stage-png-capture/stage-png-capture-bridge-handlers";
import { resolveRuntimePlayerStagePngCaptureFolderPath } from "../stage-png-capture/stage-png-capture-file-name";
import { registerRuntimeVariantBridgeHandlers } from "../variant-controller/runtime-variant-bridge-handlers";
import {
  RuntimePlayerQuitController,
  type RuntimePlayerCloseEvent
} from "../window-management/control-window-recovery";
import { loadRuntimePlayerWindows } from "../window-management/runtime-player-windows";
import { RuntimePlayerWindowStateController } from "../window-state/window-state-controller";
import {
  RuntimePlayerWindowStateStore,
  type RuntimePlayerWindowStateStoreSnapshot
} from "../window-state/window-state-store";
import { createStageSelection } from "./selection/stage-selection";
import { createStageChannel } from "./stage-channel";
import { createStageModel } from "./stage-model";
import { createStageOutput, type StageOutput } from "./stage-output";
import { createStageWindows } from "./stage-windows";

// One Stage per claimed slot. Its lifetime includes startup, model exchanges
// and preview recreation. Electron owns the windows and process-wide IPC.
export function createRuntimePlayerStage(
  launch: Extract<RuntimePlayerSlotLaunch, { kind: "role-resolved" }>,
  host: { readonly quit: () => void; readonly getPicturesPath: () => string }
) {
  const { slotUserDataPath: userDataPath, role, preferredPort } = launch;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let windowState: RuntimePlayerWindowStateController | undefined;
  let stageWindows: ReturnType<typeof createStageWindows> | undefined;
  let preparingSlot: ReturnType<typeof prepareSlot> | undefined;
  let outputManager: OutputManager | undefined;
  let outputBridge: ReturnType<typeof registerOutputBridgeHandlers> | undefined;
  let stageOutput: StageOutput | undefined;
  let inputSubsystem: RuntimePlayerInputSubsystem | null = null;
  let channel: Awaited<ReturnType<typeof createStageChannel>> | undefined;
  let model: ReturnType<typeof createStageModel> | undefined;
  let savingModel: Promise<void> | undefined;
  let protectLegacyWindowState = () => false;

  async function saveModelAndSelection(): Promise<void> {
    if (model) return model.flushPendingProfileSave();
    // Quit can arrive while the legacy copy or selection migration still
    // owns the slot, before the model has taken over selection saves.
    const slot = await preparingSlot;
    await slot?.selection.flush();
  }

  const flushModel = () => savingModel ??= saveModelAndSelection();

  const quitController = new RuntimePlayerQuitController({
    quit: host.quit,
    disconnectInput: async () => inputSubsystem?.disconnect(),
    flushModelMappingProfile: flushModel,
    flushWindowState: async () => {
      // A retry may still be reading the original pair after an interrupted
      // slot copy. Capture its recovered settings before the last write.
      if (protectLegacyWindowState()) await flushModel().catch(() => undefined);
      await windowState?.finish();
    },
    disposeOutputs: async () => {
      try {
        await model?.shutdown();
      } finally {
        await Promise.allSettled([channel?.dispose(), outputManager?.dispose()]);
      }
    }
  });

  async function prepareSlot() {
    const { defaultUserDataPath, slotUserDataPath, slotName } = launch;
    let legacyAdoptionFailed = false;
    if (launch.adoptsLegacyDefaults) {
      try {
        await adoptRuntimePlayerLegacyDefaults({ defaultUserDataPath, slotUserDataPath });
      } catch {
        legacyAdoptionFailed = true;
      }
      signal.throwIfAborted();
    }
    const registry = createCharacterRegistry(defaultUserDataPath);
    let initialWindowState: RuntimePlayerWindowStateStoreSnapshot | undefined;
    const selection = createStageSelection({
      defaultUserDataPath, slotUserDataPath, slotName, registry, legacyAdoptionFailed,
      onReadLegacyWindowState(snapshot) {
        if (!windowState) {
          initialWindowState = snapshot;
          return;
        }
        windowState.recoverLegacyWindowState(snapshot);
        if (signal.aborted) return;
        stageWindows?.applyRecoveredEnvironment();
        stageOutput?.resetStageMotion();
        stageOutput?.requestStageMotionRepublish();
      }
    });
    await selection.initialize();
    return { registry, selection, initialWindowState };
  }

  async function initialize(): Promise<void> {
    signal.throwIfAborted();
    preparingSlot = prepareSlot();
    const { registry, selection, initialWindowState } = await preparingSlot;
    signal.throwIfAborted();
    const store = new RuntimePlayerWindowStateStore({ userDataPath });
    const snapshot = initialWindowState ?? await store.getSnapshot();
    signal.throwIfAborted();
    protectLegacyWindowState = () => selection.getStatus().protectLegacyWindowState;
    windowState = new RuntimePlayerWindowStateController({ store, snapshot, protectLegacyWindowState });
    stageWindows = createStageWindows({
      role, windowState, quitController,
      getCapabilities: () => ({
        tracking: inputSubsystem?.startAutoReceive !== undefined,
        channel: inputSubsystem?.getControlChannelOverlayStore() != null
      })
    });
    const { windows } = stageWindows;

    const browser = createBrowserSourceOutput(new RuntimePlayerBrowserSourceConfigStore({
      userDataPath,
      createPreferredPort: createPreferredPortFactory(preferredPort)
    }));
    const runtimeVariantBridge = registerRuntimeVariantBridgeHandlers({ windows });
    stageOutput = createStageOutput({
      windows,
      windowState,
      getFrame: () => outputManager?.getFrame() ?? defaultStageFrame,
      browserSourceServer: browser,
      runtimeVariantBridge,
      onCaptureStateChanged: stageWindows.refreshTray,
      onStageWindowReopened: stageWindows.applyWindowTitles,
      focusThreeDPreview: () => model?.focusThreeDPreview() ?? null,
      isThreeD: () => model?.isThreeD() ?? false,
      getInputSubsystem: () => inputSubsystem
    });
    const spoutPaths = resolveSpout2Paths();
    outputManager = createOutputManager({
      runtime: null,
      helperPath: spoutPaths.helperPath,
      slotUserDataPath: userDataPath,
      browser,
      spout2: createSpout2Output({
        slotName: launch.slotName,
        ...spoutPaths,
        getFrame: () => outputManager?.getSpout2Frame() ?? defaultStageFrame
      }),
      onFrameChanged(frame) {
        if (signal.aborted) return;
        stageOutput?.stageViewBridge.publishFrame(frame);
        stageOutput?.requestStageMotionRepublish();
      },
      connectOutput: stageOutput.connectOutput
    });
    await outputManager.restoreFrame();
    signal.throwIfAborted();
    outputBridge = registerOutputBridgeHandlers({
      controlWindow: windows.controlWindow,
      manager: outputManager
    });
    void outputManager.restore();

    const bodyFollowState = new RuntimePlayerBodyFollowState();
    const vowelLipsyncState = new RuntimePlayerVowelLipsyncState();
    const physiologyState = new RuntimePlayerPhysiologyState({
      isAvailable: () => inputSubsystem?.providesPhysiology ?? false
    });
    inputSubsystem = composeRuntimePlayerInputSubsystem(role, {
      windows,
      userDataPath,
      // Channel creation uses this subsystem's overlay store and finishes before selection.
      bindAutonomousThreeD: (runtime, context) => bindAutonomousThreeD(runtime, context, channel?.threeD),
      createHandNative: () => createHandNative({
        packaged: app.isPackaged, resourcesPath: process.resourcesPath ?? "",
        defaultUserDataPath: launch.defaultUserDataPath,
        ...(app.isPackaged && { appDataPath: app.getPath("appData") })
      }),
      bodyFollowState,
      vowelLipsyncState,
      liveMappingState: new RuntimePlayerLiveMappingState(),
      modelMappingProfileStore: new ModelMappingProfileStore({ userDataPath }),
      liveParameters: stageOutput.liveParameters,
      resetStageMotion: stageOutput.resetStageMotion,
      requestStageMotionRepublish: stageOutput.requestStageMotionRepublish,
      physiologyConfigProvider: () => physiologyState.getPhysiologyConfig()
    });
    void inputSubsystem.startAutoReceive?.();
    const physiologyBridge = registerPhysiologyBridgeHandlers({
      windows,
      physiologyState,
      profileStore: new PhysiologyProfileStore({ userDataPath })
    });
    channel = await createStageChannel({
      windows,
      userDataPath,
      preferredPort,
      overlayStore: inputSubsystem.getControlChannelOverlayStore(),
      signal
    });
    signal.throwIfAborted();
    const dynamicsTuningState = new RuntimePlayerDynamicsTuningState();
    const dynamicsTuningBridge = registerDynamicsTuningBridgeHandlers({
      windows,
      tuningState: dynamicsTuningState,
      profileStore: new DynamicsTuningProfileStore({ userDataPath }),
      publishEffectiveProfile: stageOutput.publishDynamicsTuningProfile
    });

    model = createStageModel({
      windows,
      outputManager,
      executable: app.isPackaged
        ? path.join(process.resourcesPath, "stage3d", "Stage3D.exe")
        : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../player-3d/local/build/Stage3D.exe"),
      runtimeArgs: ["-force-d3d11", "-logFile", path.join(userDataPath, "stage3d.log")],
      registry,
      selection,
      windowState,
      inputSubsystem,
      bodyFollowState,
      vowelLipsyncState,
      dynamicsTuningBridge,
      dynamicsTuningState,
      physiologyBridge,
      runtimeVariantBridge,
      stageOutput,
      setLoadedModelName: stageWindows.setLoadedModelName,
      setChannelModel: channel.setChannelModel
    });
    registerStagePngCaptureBridgeHandlers({
      windows,
      getRuntimeExportStatus: model.getStatus,
      getCaptureFolderPath: () =>
        resolveRuntimePlayerStagePngCaptureFolderPath(host.getPicturesPath())
    });
    stageWindows.registerTray(stageOutput.stageViewBridge);
    await loadRuntimePlayerWindows(windows);
  }

  function stopDelivery(): void {
    if (signal.aborted) return;
    lifetime.abort();
    stageWindows?.stopControls();
    outputBridge?.dispose();
    model?.dispose();
    stageOutput?.dispose();
  }

  return {
    initialize,
    activate: () => stageWindows?.showControl(),
    isQuitInProgress: () => signal.aborted || quitController.isQuitInProgress(),
    requestQuit: () => quitController.requestQuit(),
    handleBeforeQuit(event: RuntimePlayerCloseEvent): void {
      stopDelivery();
      void quitController.handleBeforeQuit(event);
    },
    dispose(): void {
      stopDelivery();
      stageWindows?.dispose();
      void channel?.dispose();
    }
  };
}
