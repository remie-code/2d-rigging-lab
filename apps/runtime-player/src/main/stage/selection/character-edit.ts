import { open } from "node:fs/promises";
import { dialog, nativeImage, type BrowserWindow } from "electron";
import type { CharacterEdit, CharacterEditResult } from "../../../preload/character-bridge-contract";
import { RegistryConflict, type CharacterRegistry, type RegistryEdit } from "../../characters/character-registry";
import { readStage3dManifest } from "../../models/three-d/stage3d-manifest";
import { loadRuntimeExportDirectory } from "../../runtime-export-loader/runtime-export-directory-loader";

function validId(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function parse(input: unknown): CharacterEdit {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid request.");
  const r = input as Record<string, unknown>;
  const keys = Object.keys(r);
  const exact = (...fields: string[]) => keys.length === fields.length + 1 && fields.every(f => keys.includes(f));
  const name = typeof r.name === "string" && !r.name.includes("\0") ? r.name.trim() : "";
  if (r.action === "addCharacter" && name && exact("name")) return { action: r.action, name };
  if (!Number.isSafeInteger(r.expectedRevision) || Number(r.expectedRevision) < 1) throw new Error("Invalid revision.");
  switch (r.action) {
    case "renameModel":
    case "renameCharacter": {
      const key = r.action === "renameModel" ? "modelId" : "characterId";
      if (name && validId(r[key]) && exact(key, "name", "expectedRevision")) return { ...r, name } as CharacterEdit;
      break;
    }
    case "removeModel":
    case "removeCharacter": {
      const key = r.action === "removeModel" ? "modelId" : "characterId";
      if (validId(r[key]) && (exact(key, "expectedRevision") ||
          (validId(r.stopModelId) && exact(key, "expectedRevision", "stopModelId")))) return r as CharacterEdit;
      break;
    }
    case "relocate":
      if (validId(r.modelId) && exact("modelId", "expectedRevision")) return r as CharacterEdit;
      break;
    case "chooseThumbnail":
    case "clearThumbnail":
      if (validId(r.characterId) && exact("characterId", "expectedRevision")) return r as CharacterEdit;
  }
  throw new Error("Invalid character edit.");
}

export async function thumbnailFromFile(file: string) {
  const handle = await open(file, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error("Invalid image size.");
    const image = nativeImage.createFromBuffer(await handle.readFile());
    if (image.isEmpty()) throw new Error("Invalid image.");
    const { width, height } = image.getSize();
    const ratio = Math.min(1, 192 / Math.max(width, height));
    const result = image.resize({
      width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)), quality: "best"
    });
    if (result.isEmpty()) throw new Error("Invalid resized image.");
    return "data:image/png;base64," + result.toPNG().toString("base64");
  } finally {
    await handle.close();
  }
}

export async function handleCharacterEdit(
  raw: unknown, sender: () => BrowserWindow, registry: Pick<CharacterRegistry, "read">,
  commit: (edit: RegistryEdit, stopModelId?: string) => Promise<string>
): Promise<CharacterEditResult> {
  const request = parse(raw);
  const parent = sender();
  let edit: RegistryEdit;
  try {
    if (request.action === "chooseThumbnail" || request.action === "clearThumbnail") {
      let thumbnail: string | null = null;
      if (request.action === "chooseThumbnail") {
        const choice = await dialog.showOpenDialog(parent, {
          title: "画像を選択（ステージで保存したPNGも使用できます）", properties: ["openFile"],
          filters: [{ name: "画像", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif"] }]
        });
        sender();
        if (choice.canceled || !choice.filePaths[0]) return { result: "canceled" };
        thumbnail = await thumbnailFromFile(choice.filePaths[0]);
      }
      edit = { ...request, action: "setThumbnail", thumbnail };
    } else if (request.action === "relocate") {
      const registered = (await registry.read()).models.find(m => m.modelId === request.modelId);
      if (!registered) throw new RegistryConflict("登録が見つかりません。一覧を更新してください。", true);
      const threeD = registered.kind === "3d";
      const choice = await dialog.showOpenDialog(sender(), threeD ? {
        title: "model.stage3d.json を選択", properties: ["openFile"], filters: [{ name: "3D", extensions: ["json"] }]
      } : { title: "2Dモデルのフォルダーを選択", properties: ["openDirectory"] });
      sender();
      if (choice.canceled || !choice.filePaths[0]) return { result: "canceled" };
      const target = threeD ? await readStage3dManifest(choice.filePaths[0]) :
        await loadRuntimeExportDirectory(choice.filePaths[0]);
      edit = { ...request, directoryPath: target.directoryPath, kind: registered.kind,
        packageId: "packageId" in target ? target.packageId : target.payload.summary.packageId };
    } else {
      edit = request as RegistryEdit;
    }
    sender();
    const id = await commit(edit, "stopModelId" in request ? request.stopModelId : undefined);
    return { result: "saved", id };
  } catch (error) {
    sender();
    if (error instanceof RegistryConflict && error.reload) {
      return { result: "error", reload: true, message: "登録内容が変わりました。一覧を更新し、対象を確認してください。" };
    }
    return { result: "error", message: error instanceof RegistryConflict ? error.message :
      request.action === "chooseThumbnail" ? "画像の読み込みまたは保存に失敗しました。画像と保存先を確認してください。" :
      "変更を保存できませんでした。参照先とステージの状態を確認して一覧を更新してください。" };
  }
}
