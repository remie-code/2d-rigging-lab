import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import {
  isStage3dPackageId,
  type CharacterRegistry,
  type RegisteredModel
} from "../../characters/character-registry";

const manifestName = "model.stage3d.json";
const bundleName = "avatar.bundle";

export type Stage3dManifest = {
  readonly manifestPath: string;
  readonly directoryPath: string;
  readonly packageId: string;
  readonly modelName: string;
  readonly sha256: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasBindings<K extends string>(value: unknown, count: number, fields: readonly K[]): value is Record<K, string>[] {
  return Array.isArray(value) && value.length === count && value.every((entry: unknown) =>
    isRecord(entry) && fields.every(field => {
      const text = entry[field];
      return typeof text === "string" && text.trim().length > 0;
    })
  );
}

const legacyShapes = ["Blink", "EyeSmile", "Mouth_A", "Mouth_I", "Mouth_U", "Mouth_E", "Mouth_O"];
const faceShapes = [
  ...legacyShapes, "GazeLeft", "GazeRight", "GazeUp", "GazeDown", "Wink.L", "Wink.R", "MouthSmile",
  "Ink_A", "Ink_I", "Ink_U", "Ink_E", "Ink_O"
];
const expressiveShapes = [...faceShapes, "Startled", "WrySmile", "MouthFlat"];

function hasBodyBindings(value: unknown, swingCount: number | undefined): boolean {
  if (swingCount !== undefined) return hasBindings(value, 15 + swingCount, ["role", "path"]);
  const legs = ["LowerLeg.L", "Foot.L", "LowerLeg.R", "Foot.R"];
  if (!Array.isArray(value) || !hasBindings(value, value.length, ["role", "path"])) return false;
  const tracked = value.filter(bone => legs.includes(bone.role));
  return value.length - tracked.length === 85 &&
    (tracked.length === 0 || (tracked.length === legs.length && new Set(tracked.map(b => b.role)).size === legs.length));
}

// The three optional expressions are one complete Portrait set, in any order.
function hasShapeBindings(value: unknown, version: 1 | 2): boolean {
  const roles = version === 1 ? legacyShapes :
    Array.isArray(value) && value.length === expressiveShapes.length ? expressiveShapes : faceShapes;
  if (!hasBindings(value, roles.length, ["role", "renderer", "name"])) return false;
  const missing = new Set(roles);
  const names = new Set<string>();
  for (const { role, renderer, name } of value) {
    if (!missing.delete(role) || renderer !== (role.startsWith("Ink_") ? "Ink" : "Portrait")) return false;
    const key = renderer + "/" + name;
    if (names.has(key)) return false;
    names.add(key);
  }
  return true;
}

// StageCamera stores single precision values. Test the same range after rounding.
function cameraNumber(value: unknown): number {
  return typeof value === "number" ? Math.fround(value) : NaN;
}

// Unity validates the complete role set and resolves each binding on the prefab.
function parseManifest(bytes: Buffer) {
  // Preserve any BOM so JSON.parse rejects it, just as the exporter contract requires.
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || value.schemaVersion !== 1 || value.unityVersion !== "2022.3.22f1" ||
      value.target !== "StandaloneWindows64" || value.bundle !== bundleName || value.asset !== "avatar") {
    throw new Error("Unsupported 3D model manifest or bundle.");
  }
  if (!isRecord(value.motion) || (value.motion.version !== 1 && value.motion.version !== 2)) {
    throw new Error("Missing or unsupported 3D motion settings. Expected motion.version 1 or 2.");
  }
  const pivots = value.motion.version === 2;
  const swings = value.motion.swings;
  if (pivots ? (!Array.isArray(swings) || swings.length > 32 || !hasBindings(swings, swings.length, ["role", "parent"]) ||
      "hair" in value.motion || "tie" in value.motion) : "swings" in value.motion) {
    throw new Error("Invalid 3D motion settings for this version.");
  }
  const { modelId, displayName, sha256, camera } = value;
  if (!isStage3dPackageId(modelId) || typeof displayName !== "string" ||
      displayName.length < 1 || displayName.length > 128 || displayName.trim() !== displayName ||
      /\p{Cc}/u.test(displayName)) {
    throw new Error("Invalid 3D model ID or display name.");
  }
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error("Invalid 3D bundle SHA-256.");
  }
  if (!isRecord(camera)) throw new Error("Missing 3D camera settings.");
  const distance = cameraNumber(camera.distanceM);
  const fov = cameraNumber(camera.verticalFovDeg);
  if (!Number.isFinite(cameraNumber(camera.heightM)) || !Number.isFinite(distance) || distance <= 0 ||
      !Number.isFinite(fov) || fov <= 0 || fov >= 180) {
    throw new Error("Invalid 3D camera settings.");
  }
  if (!hasBodyBindings(value.bones, pivots && Array.isArray(swings) ? swings.length : undefined) ||
      ("fingers" in value && !hasBindings(value.fingers, 30, ["role", "path"])) ||
      ("sleeves" in value && !hasBindings(value.sleeves, 4, ["role", "path"])) ||
      !hasBindings(value.renderers, pivots ? 3 : 2, ["role", "path"]) ||
      !hasShapeBindings(value.shapes, value.motion.version)) {
    throw new Error("Incomplete 3D model bindings.");
  }
  return { packageId: modelId, modelName: displayName, sha256 };
}

async function adjacentFile(directoryPath: string, name: string) {
  // A user-selected directory may be a junction. Unity requires ordinary
  // files at both fixed names inside the resolved directory.
  const file = path.join(directoryPath, name);
  if (await realpath(file) !== file || !(await lstat(file)).isFile()) {
    throw new Error("Expected a regular file in the 3D model directory: " + name);
  }
  return file;
}

async function verifyDirectory(directoryPath: string): Promise<Stage3dManifest> {
  const manifestPath = await adjacentFile(directoryPath, manifestName);
  const metadata = parseManifest(await readFile(manifestPath));
  const bundle = await adjacentFile(directoryPath, bundleName);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(bundle)) hash.update(chunk);
  if (hash.digest("hex") !== metadata.sha256) throw new Error("3D bundle SHA-256 mismatch.");
  return { manifestPath, directoryPath, ...metadata };
}

export async function readStage3dManifest(selectedPath: string): Promise<Stage3dManifest> {
  if (!path.isAbsolute(selectedPath) || path.basename(selectedPath) !== manifestName ||
      !selectedPath.endsWith(manifestName)) {
    throw new Error("Select model.stage3d.json using its absolute path.");
  }
  return verifyDirectory(await realpath(path.dirname(selectedPath)));
}

export async function registerStage3dModel(
  registry: Pick<CharacterRegistry, "register">,
  manifestPath: string,
  owner: { readonly characterId?: string; readonly characterName?: string } = {}
): Promise<RegisteredModel> {
  const { directoryPath, packageId, modelName } = await readStage3dManifest(manifestPath);
  return registry.register({ ...owner, kind: "3d", directoryPath, packageId, modelName });
}

export async function resolveStage3dModel(
  model: Pick<RegisteredModel, "kind" | "directoryPath" | "packageId">
): Promise<Stage3dManifest> {
  if (model.kind !== "3d") throw new Error("Expected a registered 3D model.");
  if (await realpath(model.directoryPath) !== model.directoryPath) {
    throw new Error("The registered 3D model directory has moved.");
  }
  const verified = await verifyDirectory(model.directoryPath);
  if (verified.packageId !== model.packageId) {
    throw new Error("The 3D model no longer matches its registration.");
  }
  return verified;
}
