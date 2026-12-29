import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { electron: fileURLToPath(new URL("./electron.ts", import.meta.url)) } },
  cacheDir: process.env.W3_D_CACHE,
  test: {
    include: [
      "experiments/hand-tracking-parity/regression/roles.test.ts",
      "apps/runtime-player/src/main/role-composition/input-subsystem.test.ts",
      "apps/runtime-player/src/main/stage/three-d/hand-delivery.test.ts",
      "apps/runtime-player/src/main/outputs/spout2/runtime-spout2.test.ts",
      "apps/runtime-player/src/main/stage/stage-model.test.ts",
      "apps/runtime-player/src/main/stage/stage-output.test.ts"
    ],
    fileParallelism: false,
    setupFiles: ["./experiments/hand-tracking-parity/regression/no-udp.ts"]
  }
});
