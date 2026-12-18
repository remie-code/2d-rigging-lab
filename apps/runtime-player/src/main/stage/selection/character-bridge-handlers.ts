import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

import { characterBridgeChannels as channels } from "../../../preload/character-bridge-channels";
import type {
  CharacterApi, CharacterSelectionStatus, RegisterCharacterRequest
} from "../../../preload/character-bridge-contract";
import type { RuntimeExportLoadResult } from "../../../preload/runtime-export-bridge-contract";
import type { CharacterRegistry } from "../../characters/character-registry";
import { readStage3dManifest } from "../../models/three-d/stage3d-manifest";
import { loadRuntimeExportDirectory } from "../../runtime-export-loader/runtime-export-directory-loader";
import { toRuntimeExportLoadError } from "../../runtime-export-loader/runtime-export-errors";

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function isName(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !value.includes("\0");
}

function parseRegistration(input: unknown): RegisterCharacterRequest {
  if (typeof input === "object" && input !== null && !Array.isArray(input) &&
      Object.keys(input).length === ("kind" in input ? 3 : 2) &&
      "modelName" in input && isName(input.modelName)) {
    const modelName = input.modelName.trim();
    const kind = "kind" in input ? input.kind : "2d";
    if (kind !== "2d" && kind !== "3d") throw new Error("Invalid model kind.");
    const model = "kind" in input ? { modelName, kind } as const : { modelName };
    if ("characterName" in input && isName(input.characterName)) {
      return { ...model, characterName: input.characterName.trim() };
    }
    if ("characterId" in input && isId(input.characterId)) {
      return { ...model, characterId: input.characterId };
    }
  }
  throw new Error("Invalid character registration.");
}

export function registerCharacterBridgeHandlers(input: {
  readonly controlWindow: BrowserWindow;
  readonly registry: Pick<CharacterRegistry, "read" | "register">;
  readonly getStatus: () => CharacterSelectionStatus;
  readonly retry: () => Promise<CharacterSelectionStatus>;
  readonly selectModel: (modelId: string) => Promise<
    RuntimeExportLoadResult | { result: "loaded" } | { result: "error"; message: string } | null
  >;
}) {
  const { controlWindow, registry } = input;

  function assertControl(event: IpcMainInvokeEvent): void {
    if (controlWindow.isDestroyed() || event.sender !== controlWindow.webContents ||
        event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
      throw new Error("Only the Control window can manage characters.");
    }
  }

  function status(): CharacterSelectionStatus {
    const {
      selectedModelId, warningMessage, requestedModelId, displayedModelId, displayedKind,
      savedModelId, supports3d, loading, errorMessage, inputWarning, previewVisible
    } = input.getStatus();
    return {
      selectedModelId, warningMessage,
      ...(requestedModelId !== undefined && { requestedModelId }),
      ...(displayedModelId !== undefined && { displayedModelId }),
      ...(displayedKind !== undefined && { displayedKind }),
      ...(savedModelId !== undefined && { savedModelId }),
      ...(supports3d !== undefined && { supports3d }),
      ...(loading !== undefined && { loading }),
      ...(errorMessage !== undefined && { errorMessage }),
      ...(inputWarning !== undefined && { inputWarning }),
      ...(previewVisible !== undefined && { previewVisible })
    };
  }

  ipcMain.handle(channels.read, async (event): ReturnType<CharacterApi["read"]> => {
    assertControl(event);
    try {
      const snapshot = await registry.read();
      const characters = snapshot.characters.map(({ characterId, name }) => ({ characterId, name }));
      const models = snapshot.models.map(({ modelId, characterId, name, kind }) => ({
        modelId, characterId, name, kind: kind ?? "2d"
      }));
      return { list: { characters, models }, status: status() };
    } catch {
      return { list: null, status: status() };
    }
  });

  ipcMain.handle(channels.register, async (event, request: unknown): ReturnType<CharacterApi["register"]> => {
    assertControl(event);
    const registration = parseRegistration(request);
    const is3d = registration.kind === "3d";
    const choice = await dialog.showOpenDialog(controlWindow, is3d ? {
      title: "Register 3D Model (model.stage3d.json)",
      buttonLabel: "Register Model",
      properties: ["openFile"],
      filters: [{ name: "3D model manifest", extensions: ["json"] }]
    } : {
      title: "Register 2D Runtime Export",
      buttonLabel: "Register Model",
      properties: ["openDirectory"]
    });
    const picked = choice.filePaths[0];
    if (choice.canceled || !picked) return { result: "canceled" };

    let directoryPath: string;
    let packageId: string;
    try {
      if (is3d) {
        ({ directoryPath, packageId } = await readStage3dManifest(picked));
      } else {
        const loaded = await loadRuntimeExportDirectory(picked);
        directoryPath = loaded.directoryPath;
        packageId = loaded.payload.summary.packageId;
      }
    } catch (error) {
      if (is3d) return {
        result: "error",
        message: "Choose a valid model.stage3d.json with its matching avatar.bundle."
      };
      return {
        result: "error",
        message: `Choose a valid Runtime Export folder (${toRuntimeExportLoadError(error).code}).`
      };
    }
    assertControl(event);
    try {
      const model = await registry.register({ ...registration, directoryPath, packageId });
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
      if ("message" in outcome) return { result: "error", message: outcome.message };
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
