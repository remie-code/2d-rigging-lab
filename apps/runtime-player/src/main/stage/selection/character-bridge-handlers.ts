import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

import { characterBridgeChannels as channels } from "../../../preload/character-bridge-channels";
import type {
  CharacterApi, CharacterSelectionStatus, RegisterCharacterRequest
} from "../../../preload/character-bridge-contract";
import type { RuntimeExportLoadResult } from "../../../preload/runtime-export-bridge-contract";
import type { CharacterRegistry } from "../../characters/character-registry";
import { loadRuntimeExportDirectory } from "../../runtime-export-loader/runtime-export-directory-loader";
import { toRuntimeExportLoadError } from "../../runtime-export-loader/runtime-export-errors";

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function isName(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !value.includes("\0");
}

function parseRegistration(input: unknown): RegisterCharacterRequest {
  if (typeof input === "object" && input !== null && Object.keys(input).length === 2 &&
      "modelName" in input && isName(input.modelName)) {
    const modelName = input.modelName.trim();
    if ("characterName" in input && isName(input.characterName)) {
      return { modelName, characterName: input.characterName.trim() };
    }
    if ("characterId" in input && isId(input.characterId)) {
      return { modelName, characterId: input.characterId };
    }
  }
  throw new Error("Invalid character registration.");
}

export function registerCharacterBridgeHandlers(input: {
  readonly controlWindow: BrowserWindow;
  readonly registry: Pick<CharacterRegistry, "read" | "register">;
  readonly getStatus: () => CharacterSelectionStatus;
  readonly retry: () => Promise<CharacterSelectionStatus>;
  readonly selectModel: (modelId: string) => Promise<RuntimeExportLoadResult | null>;
}) {
  const { controlWindow, registry } = input;

  function assertControl(event: IpcMainInvokeEvent): void {
    if (controlWindow.isDestroyed() || event.sender !== controlWindow.webContents ||
        event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("Only the Control window can manage characters.");
    }
  }

  function status(): CharacterSelectionStatus {
    const { selectedModelId, warningMessage } = input.getStatus();
    return { selectedModelId, warningMessage };
  }

  ipcMain.handle(channels.read, async (event): ReturnType<CharacterApi["read"]> => {
    assertControl(event);
    try {
      const snapshot = await registry.read();
      const characters = snapshot.characters.map(({ characterId, name }) => ({ characterId, name }));
      const models = snapshot.models.map(({ modelId, characterId, name }) => ({ modelId, characterId, name }));
      return { list: { characters, models }, status: status() };
    } catch {
      return { list: null, status: status() };
    }
  });

  ipcMain.handle(channels.register, async (event, request: unknown): ReturnType<CharacterApi["register"]> => {
    assertControl(event);
    const registration = parseRegistration(request);
    const choice = await dialog.showOpenDialog(controlWindow, {
      title: "Register 2D Runtime Export",
      buttonLabel: "Register Model",
      properties: ["openDirectory"]
    });
    const directory = choice.filePaths[0];
    if (choice.canceled || !directory) return { result: "canceled" };

    let loaded;
    try {
      loaded = await loadRuntimeExportDirectory(directory);
    } catch (error) {
      return {
        result: "error",
        message: `Choose a valid Runtime Export folder (${toRuntimeExportLoadError(error).code}).`
      };
    }
    assertControl(event);
    try {
      const model = await registry.register({
        ...registration,
        directoryPath: loaded.directoryPath,
        packageId: loaded.payload.summary.packageId
      });
      return { result: "registered", modelId: model.modelId };
    } catch {
      return {
        result: "error",
        message: "Could not register this model. Refresh the list and check if another character already uses it."
      };
    }
  });

  ipcMain.handle(channels.select, async (event, modelId: unknown): ReturnType<CharacterApi["select"]> => {
    assertControl(event);
    if (!isId(modelId)) throw new Error("Invalid model ID.");
    // Stage resolves this ID against the registry inside its ordered selection workflow.
    let outcome;
    try {
      outcome = await input.selectModel(modelId);
    } catch {
      return { result: "error", message: "Could not select this model. Check its export and retry." };
    }
    if (!outcome) return { result: "error", message: "Model unavailable. Refresh the list and try again." };
    if (outcome.result === "error") {
      return { result: "error", message: `Could not load this model (${outcome.runtimeExport.error.code}).` };
    }
    return { result: outcome.result };
  });

  ipcMain.handle(channels.retry, async (event): ReturnType<CharacterApi["retry"]> => {
    assertControl(event);
    await input.retry();
    return status();
  });

  return {
    publishStatus() {
      if (!controlWindow.isDestroyed() && !controlWindow.webContents.isDestroyed()) {
        controlWindow.webContents.send(channels.statusChanged, status());
      }
    }
  };
}
