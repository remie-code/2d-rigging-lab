import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import checkProductionSender, { checkSpout2Binary } from "./check-spout2-resources.mjs";
import { includeHandResources } from "./check-hand-resources.mjs";

export async function checkStage3dResources(directory, isolated = false) {
  // extraResources copies the entire Unity tree. A user export accidentally
  // placed beside the executable must never be distributed with the player.
  const files = await readdir(directory, { recursive: true });
  if (files.some(file => /\.(bundle|stage3d\.json|onnx)$/i.test(file))) {
    throw new Error("Remove model exports from the Stage3D build directory before packaging");
  }
  for (const file of [
    "Stage3D.exe",
    "UnityPlayer.dll",
    "UnityCrashHandler64.exe",
    "MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll",
    "Stage3D_Data/Managed/Assembly-CSharp.dll",
    "Stage3D_Data/Managed/RiggingLab.Stage3D.Format.dll",
    "Stage3D_Data/globalgamemanagers"
  ]) {
    const info = await stat(join(directory, file));
    if (!info.isFile() || !info.size) throw new Error(`Invalid Stage3D runtime file: ${file}`);
  }
  const data = join(directory, "Stage3D_Data");
  const appInfo = await readFile(join(data, "app.info"), "utf8");
  const product = isolated ? "Stage3D-isolated" : "Stage3D";
  if (appInfo.trim().replaceAll("\r\n", "\n") !== "RiggingLab\n" + product) {
    throw new Error(`Expected the ${product} Unity build in ${directory}`);
  }
  const entry = JSON.parse(await readFile(join(data, "RuntimeInitializeOnLoads.json"), "utf8"));
  if (!entry.root.some(item => item.assemblyName === "Assembly-CSharp" &&
      item.className === "StagePlayer" && item.methodName === "Launch")) {
    throw new Error("Missing Stage3D entry point. Rebuild with apps/player-3d/build.ps1");
  }
  const plugin = await readFile(join(data, "Plugins/x86_64/StageSpout.dll"));
  await checkSpout2Binary(plugin, directory, isolated);
}

// Only packaging requires the native runtimes. A 2D development build can run
// without either toolchain.
export default async function checkProductionResources(context) {
  await checkProductionSender();
  await checkStage3dResources(fileURLToPath(new URL("../../player-3d/local/build/", import.meta.url)));
  await includeHandResources(context);
}
