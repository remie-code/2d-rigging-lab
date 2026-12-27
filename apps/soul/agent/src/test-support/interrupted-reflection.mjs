// This child only runs under the isolated forced-exit test. No production venue is involved.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createReflectionWorkspace } from "../mind/reflection-workspace.mjs";

const tempDir = process.argv[2];
if (!process.send || !tempDir) throw new Error("Expected a test parent and a private fixture directory");
process.once("disconnect", () => process.exit(1));
const workspace = createReflectionWorkspace({ roleId: "fixture", tempDir });
workspace.accept([Buffer.from("synthetic screen")]);
const room = await workspace.prepare([{
  seq: 1, startMs: 0, endMs: 1, appendedAtMs: 0,
  speaker: "you", displayName: undefined, speakerId: undefined, text: "合成の会話"
}]);
await writeFile(join(room.root, "reflection.json"), JSON.stringify({ message: "合成の伝言" }), { flag: "wx" });
process.send(room.root);
