import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";

export function isolatedTransport(nativeDir, read = readFileSync) {
  const senderExe = "probe-sync-isolated.exe";
  const watchExe = "watch-isolated.exe";
  const hashes = {};
  for (const file of [senderExe, watchExe]) {
    const bytes = read(join(nativeDir, file));
    const has = name => bytes.includes(name + "\0");
    if (has("SpoutSenderNames") || has("ActiveSenderName") ||
        !has("RiggingLabPhase2SenderList") || !has("RiggingLabPhase2Active")) {
      throw new Error("Expected private Spout sender list and active sender in " + file);
    }
    hashes[file] = sha256(bytes);
  }
  return { senderExe, watchExe, hashes, namePrefix: "RiggingLab-Phase2-" + randomBytes(8).toString("hex") };
}
