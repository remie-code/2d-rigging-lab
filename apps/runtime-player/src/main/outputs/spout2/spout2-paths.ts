import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

export function resolveSpout2Paths({
  mainDirectory = path.dirname(fileURLToPath(import.meta.url)),
  isPackaged = app.isPackaged,
  resourcesPath = process.resourcesPath
} = {}) {
  const helperDirectory = isPackaged
    ? path.join(resourcesPath, "spout2")
    : path.resolve(mainDirectory, "../../native/spout2/out/production");
  return {
    preloadPath: path.resolve(mainDirectory, "../preload/spout2-preload.cjs"),
    helperPath: path.join(helperDirectory, "spout2-sender.exe")
  };
}
