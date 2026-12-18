import { app, dialog } from "electron";

import { runtimePlayerHostRoleLabels } from "./profile-slots/host-role";
import { resolveRuntimePlayerSlotLaunch } from "./profile-slots/role-launch-resolution";
import { acquireRuntimePlayerSlotLock } from "./profile-slots/slot-lock";
import {
  createRuntimePlayerRoleSelectionStubIo,
  presentRuntimePlayerRoleSelectionStub
} from "./role-composition/role-selection-stub";
import { createRuntimePlayerStage } from "./stage/runtime-player-stage";

export function startRuntimePlayerMain(): void {
  const launch = resolveRuntimePlayerSlotLaunch({
    argv: process.argv,
    defaultUserDataPath: app.getPath("userData")
  });
  if (launch.kind === "error") {
    exitWithFatalDialog(launch.message);
    return;
  }
  if (launch.kind === "no-role") {
    void app.whenReady().then(() =>
      presentRuntimePlayerRoleSelectionStub(createRuntimePlayerRoleSelectionStubIo())
    );
    return;
  }

  // Claim the slot and redirect Electron before ready. The resolved launch
  // retains the original userData path for legacy adoption and shared data.
  let lockResult: ReturnType<typeof acquireRuntimePlayerSlotLock>;
  try {
    lockResult = acquireRuntimePlayerSlotLock({
      slotUserDataPath: launch.slotUserDataPath,
      role: launch.role
    });
  } catch (error) {
    exitWithFatalDialog(startupErrorMessage(error));
    return;
  }
  if (!lockResult.ok) {
    exitWithFatalDialog(
      `This profile is already in use by a running ${runtimePlayerHostRoleLabels[launch.role]}.`
    );
    return;
  }
  const { lock } = lockResult;
  try {
    app.setPath("userData", launch.slotUserDataPath);
  } catch (error) {
    lock.release();
    exitWithFatalDialog(startupErrorMessage(error));
    return;
  }

  const stage = createRuntimePlayerStage(launch, {
    quit: () => app.quit(),
    getPicturesPath: () => app.getPath("pictures")
  });
  // Install shutdown handlers before starting any asynchronous setup. An
  // initialization failure follows the same flush and release path as Quit.
  app.on("before-quit", (event) => stage.handleBeforeQuit(event));
  app.once("will-quit", () => {
    try {
      stage.dispose();
    } finally {
      lock.release();
    }
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !stage.isQuitInProgress()) {
      stage.requestQuit();
    }
  });

  void app.whenReady().then(async () => {
    try {
      await stage.initialize();
      if (!stage.isQuitInProgress()) app.on("activate", stage.activate);
    } catch (error) {
      if (stage.isQuitInProgress()) return;
      dialog.showErrorBox("Runtime Player", startupErrorMessage(error));
      stage.requestQuit();
    }
  });
}

function startupErrorMessage(error: unknown): string {
  return `Runtime Player could not start. ${error instanceof Error ? error.message : String(error)}`;
}

function exitWithFatalDialog(message: string): void {
  void app.whenReady().then(() => {
    dialog.showErrorBox("Runtime Player", message);
    app.quit();
  });
}
