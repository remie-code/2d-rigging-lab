import { registerPlaceholderBridgeHandlers } from "../placeholder-bridge-handlers";
import { registerControlWindows } from "../window-management/settings-window";
import { runtimePlayerHostRoleLabels, type RuntimePlayerHostRole } from "../profile-slots/host-role";
import type { RuntimePlayerStageViewBridgeRegistration } from "../stage-view-bridge-handlers";
import {
  attachRuntimePlayerControlWindowRecovery,
  showRuntimePlayerControlWindow,
  type RuntimePlayerQuitController
} from "../window-management/control-window-recovery";
import {
  registerRuntimePlayerTrayMenu,
  type RuntimePlayerTrayMenuRegistration
} from "../window-management/runtime-player-tray-menu";
import {
  attachRuntimePlayerWindowStateTracking,
  createRuntimePlayerWindows
} from "../window-management/runtime-player-windows";
import {
  composeRuntimePlayerControlWindowTitle,
  composeRuntimePlayerStageWindowTitle,
  composeRuntimePlayerTrayTooltip
} from "../window-management/window-title";
import type { RuntimePlayerWindowStateController } from "../window-state/window-state-controller";

export function createStageWindows(input: {
  readonly role: RuntimePlayerHostRole;
  readonly windowState: RuntimePlayerWindowStateController;
  readonly quitController: RuntimePlayerQuitController;
  readonly getCapabilities: Parameters<typeof registerControlWindows>[1];
}) {
  const { role, windowState, quitController } = input;
  const windows = createRuntimePlayerWindows({
    windowState: windowState.getDocument(),
    getWindowStateDocument: () => windowState.getDocument(),
    controlWindowHeight: { trackingHost: 332, autonomousHost: 256 }[role],
    controlWindowTitle: composeRuntimePlayerControlWindowTitle({ role }),
    stageWindowTitle: composeRuntimePlayerStageWindowTitle({ role })
  });
  attachRuntimePlayerWindowStateTracking({ windows, windowState });
  const controls = registerControlWindows(windows.controlWindow, input.getCapabilities);
  registerPlaceholderBridgeHandlers({
    windows,
    role: { id: role, label: runtimePlayerHostRoleLabels[role] }
  });
  const requestQuit = () => quitController.requestQuit();
  attachRuntimePlayerControlWindowRecovery({
    controlWindow: windows.controlWindow,
    isExplicitQuitInProgress: () => quitController.isQuitInProgress(),
    requestQuit,
    closeStageWindow: () => windows.stageWindowLifecycle.closeStageWindow()
  });

  let tray: RuntimePlayerTrayMenuRegistration | undefined;
  let modelName: string | null = null;
  const showControl = () => showRuntimePlayerControlWindow(windows.controlWindow);
  const applyWindowTitles = (): void => {
    if (!windows.controlWindow.isDestroyed()) {
      windows.controlWindow.setTitle(composeRuntimePlayerControlWindowTitle({ role, modelName }));
    }
    // Read the current preview each time, including after it was reopened.
    if (!windows.stageWindow.isDestroyed()) {
      windows.stageWindow.setTitle(composeRuntimePlayerStageWindowTitle({ role, modelName }));
    }
  };

  return {
    windows,
    showControl,
    stopControls: controls.dispose,
    applyWindowTitles,
    applyRecoveredEnvironment(): void {
      // Keep the current desktop layout until windows are reopened.
      if (!windows.stageWindow.isDestroyed()) {
        windows.stageWindow.setAlwaysOnTop(windowState.getStageAlwaysOnTop());
      }
    },
    setLoadedModelName(name: string | null): void {
      modelName = name;
      applyWindowTitles();
      tray?.refresh();
    },
    refreshTray: () => tray?.refresh(),
    registerTray(stageView: RuntimePlayerStageViewBridgeRegistration): void {
      tray = registerRuntimePlayerTrayMenu({
        actions: {
          showControl,
          focusStage: () => {
            void stageView.focusStage();
            return true;
          },
          disableClickThrough: () => stageView.disableClickThrough(),
          quit: requestQuit
        },
        getClickThroughRecoveryState: () => ({
          enabled: stageView.getCaptureState().clickThroughEnabled
        }),
        getToolTip: () => composeRuntimePlayerTrayTooltip({ role, modelName })
      });
    },
    dispose(): void {
      controls.dispose();
      tray?.dispose();
      tray = undefined;
    }
  };
}
