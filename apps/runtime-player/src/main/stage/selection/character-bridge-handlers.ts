import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";

import { characterBridgeChannels as channels } from "../../../preload/character-bridge-channels";
import type {
  CharacterApi, CharacterSelectionStatus, RegisterCharacterRequest
} from "../../../preload/character-bridge-contract";
import type { RuntimeExportLoadResult } from "../../../preload/runtime-export-bridge-contract";
import { handleCharacterEdit } from "./character-edit";
import { assertControlSender, sendControlEvent } from "../../window-management/control-ipc";
import type { CharacterRegistry, RegistryEdit } from "../../characters/character-registry";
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
  readonly edit?: (request: RegistryEdit, stopModelId?: string) => Promise<string>;
  readonly getStatus: () => CharacterSelectionStatus;
  readonly retry: () => Promise<CharacterSelectionStatus>;
  readonly selectModel: (modelId: string) => Promise<
    RuntimeExportLoadResult | { result: "loaded" } | { result: "error"; message: string } | null
  >;
}) {
  const { controlWindow, registry } = input;

  function assertControl(event: IpcMainInvokeEvent) {
    return assertControlSender(event, controlWindow, "both");
  }

  function status(): CharacterSelectionStatus {
    const {
      recent, selectedModelId, warningMessage, requestedModelId, displayedModelId, displayedKind,
      savedModelId, supports3d, loading, errorMessage, inputWarning, previewVisible
    } = input.getStatus();
    return {
      selectedModelId, warningMessage, ...(recent && { recent }),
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
      const characters = snapshot.characters.map(({ characterId, name, thumbnail }) => ({ characterId, name, ...(thumbnail && { thumbnail }) }));
      const models = snapshot.models.map(({ modelId, characterId, name, kind }) => ({
        modelId, characterId, name, kind: kind ?? "2d"
      }));
      return { list: { characters, models, revision: snapshot.revision }, status: status() };
    } catch {
      return { list: null, status: status() };
    }
  });

  function publishList() {
    sendControlEvent(controlWindow, channels.listChanged, null);
  }

  ipcMain.handle(channels.edit, async (event, raw: unknown) => {
    const assertSettings = () => assertControlSender(event, controlWindow, "settings");
    assertSettings();
    if (!input.edit) throw new Error("Stage closed.");
    const result = await handleCharacterEdit(raw, assertSettings, registry, input.edit);
    if (result.result === "saved") publishList();
    return result;
  });

  ipcMain.handle(channels.register, async (event, request: unknown): ReturnType<CharacterApi["register"]> => {
    assertControlSender(event, controlWindow, "settings");
    const registration = parseRegistration(request);
    const is3d = registration.kind === "3d";
    const choice = await dialog.showOpenDialog(assertControlSender(event, controlWindow, "settings"), is3d ? {
      title: "3Dモデルを登録（model.stage3d.json）",
      buttonLabel: "モデルを登録",
      properties: ["openFile"],
      filters: [{ name: "3D model manifest", extensions: ["json"] }]
    } : {
      title: "2D書き出しフォルダーを選択",
      buttonLabel: "モデルを登録",
      properties: ["openDirectory"]
    });
    assertControlSender(event, controlWindow, "settings");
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
        message: "対応する avatar.bundle と同じフォルダーにある正しい model.stage3d.json を選んでください。"
      };
      return {
        result: "error",
        message: `正しい2D書き出しフォルダーを選んでください（${toRuntimeExportLoadError(error).code}）。`
      };
    }
    assertControlSender(event, controlWindow, "settings");
    try {
      const model = await registry.register({ ...registration, directoryPath, packageId });
      publishList();
      // Another Stage can add this export after the dialog's list snapshot.
      if (model.name !== registration.modelName) {
        return { result: "registered", modelId: model.modelId, existingName: model.name };
      }
      return { result: "registered", modelId: model.modelId };
    } catch {
      return {
        result: "error",
        message: "モデルを登録できません。保存先と、ほかの人物に登録済みではないかを確認してください。"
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
    publishList,
    publishStatus() {
      sendControlEvent(controlWindow, channels.statusChanged, status());
    }
  };
}
