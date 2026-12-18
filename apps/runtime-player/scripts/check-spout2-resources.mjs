import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function checkSpout2Binary(binary, directory, isolated) {
  const license = await readFile(join(directory, "Spout2-LICENSE.txt"), "utf8");
  // SDK 2.007.017 LICENSE, the shared SpoutDX.cpp / SpoutSenderNames.cpp /
  // SpoutSharedMemory.cpp notice and the separate SpoutFrameCount.cpp notice.
  const digest = createHash("sha256").update(license.replaceAll("\r\n", "\n")).digest("hex");
  if (digest !== "251b75ad4ae79cca7cfab4745cdb8d6d981fffd67ccde748c9f2f22be45919be") {
    throw new Error(`Missing or unexpected Spout2 license notices in ${directory}`);
  }
  for (const key of ["SpoutSenderNames", "ActiveSenderName"]) {
    if (binary.includes(key + "\0") === isolated) {
      throw new Error(`Unexpected production Spout2 registry keys in ${directory}`);
    }
  }
  for (const key of ["RiggingLabPhase2SenderList", "RiggingLabPhase2Active"]) {
    if (binary.includes(key + "\0") !== isolated) {
      throw new Error(`Unexpected isolated Spout2 registry keys in ${directory}`);
    }
  }
}

export async function checkSpout2Resources(directory, isolated = false) {
  const sender = await readFile(join(directory, "spout2-sender.exe"));
  if (!sender.includes("Expected send NAME WIDTH HEIGHT or inspect NAME\0")) {
    throw new Error("Build an inspect-capable sender with native/spout2/build.ps1");
  }
  if (!sender.includes("inspect-live\0")) {
    throw new Error("Build an inspect-live-capable sender with native/spout2/build.ps1");
  }
  await checkSpout2Binary(sender, directory, isolated);
}

// electron-builder silently skips missing extraResources. Fail packaging while
// still allowing development without the Windows SDK or the optional sender.
export default async function checkProductionSender() {
  await checkSpout2Resources(fileURLToPath(new URL("../native/spout2/out/production/", import.meta.url)));
}
