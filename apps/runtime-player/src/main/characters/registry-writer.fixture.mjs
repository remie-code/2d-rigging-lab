import { once } from "node:events";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { createCharacterRegistry } from "./character-registry.ts";

// Stop at the actual commit syscall in this process only. Retries run normally.
const [directory, input, phase] = process.argv.slice(2);
const rename = fs.rename;
fs.rename = async (source, target) => {
  fs.rename = rename;
  syncBuiltinESMExports();
  if (phase === "failure") {
    throw Object.assign(new Error("Failed to replace registry"), { code: "EIO" });
  }
  if (phase === "after") await rename(source, target);
  process.send({ paused: phase, source });
  await once(process, "message");
  if (phase === "before") await rename(source, target);
};
syncBuiltinESMExports();

try {
  const registry = createCharacterRegistry(directory);
  const operation = JSON.parse(input);
  if (phase === "reading") {
    const lease = await registry.acquireUse("2d", operation.directoryPath);
    process.send({ paused: phase });
    await once(process, "message");
    lease.release();
  } else {
    const result = "expectedRevision" in operation
      ? await registry.renameCharacter(operation)
      : await registry.register(operation);
    process.send({ result });
  }
} catch (error) {
  process.send({ error: error.message });
} finally {
  process.disconnect();
}
