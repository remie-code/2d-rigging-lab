import { readFile } from "node:fs/promises";

// electron-builder silently skips missing extraResources. Fail packaging while
// still allowing development without the Windows SDK or the optional sender.
export default async function checkSpout2Resources() {
  const root = new URL("../native/spout2/out/production/", import.meta.url);
  const sender = await readFile(new URL("spout2-sender.exe", root));
  const license = await readFile(new URL("Spout2-LICENSE.txt", root), "utf8");
  if (!license.trim() ||
      !sender.includes("SpoutSenderNames\0") || !sender.includes("ActiveSenderName\0")) {
    throw new Error("Build the production sender and license with native/spout2/build.ps1");
  }
}
