import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HandTrackingPreferences } from "../../../preload/hand-tracking-bridge-contract";
import { isObject } from "../../stage/three-d/wire";

export const handDefaults: HandTrackingPreferences = { enabled: false, cameraId: null };

export function handPreferences(value: unknown, base?: HandTrackingPreferences): HandTrackingPreferences {
  if (!isObject(value) || Object.keys(value).some(key => !Object.hasOwn(handDefaults, key))) {
    throw new Error("手の設定の形式が正しくありません。");
  }
  const { enabled, cameraId } = { ...base, ...value };
  if (typeof enabled !== "boolean" || !(cameraId === null ||
      (typeof cameraId === "string" && cameraId.trim() !== "" && !/\p{Cc}/u.test(cameraId)))) {
    throw new Error("手の設定の値が正しくありません。");
  }
  return { enabled, cameraId };
}

export async function readHandPreferences(directory: string): Promise<HandTrackingPreferences> {
  let bytes: Buffer;
  try {
    bytes = await readFile(join(directory, "hand-tracking.json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return handDefaults;
    throw error;
  }
  const { version, ...value } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (version !== 1) throw new Error("手の設定のバージョンが違います。");
  return handPreferences(value);
}

export async function saveHandPreferences(directory: string, preferences: HandTrackingPreferences) {
  const path = join(directory, "hand-tracking.json");
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(temp, JSON.stringify({ version: 1, ...preferences }), { flag: "wx" });
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}
