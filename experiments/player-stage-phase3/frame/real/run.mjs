import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { checkPrivateRegistry } from "../../../player-2d-spout/product-check.mjs";
import { check } from "./check.mjs";

const root = import.meta.dirname;
const player = createRequire(new URL("../../../../apps/runtime-player/package.json", import.meta.url));
const { build, version } = player("vite");
const gpu = process.argv[2] === "--gpu";
assert.deepEqual(process.argv.slice(2), gpu ? ["--gpu"] : []);
const helper = join(root, "../../../../apps/runtime-player/native/spout2/out/isolated/spout2-sender-isolated.exe");
const probe = join(root, "../../../player-2d-spout/native/out/probe-sync-isolated.exe");
const hashes = {};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
for (const [key, path] of Object.entries({ helper, probe })) {
  const bytes = readFileSync(path);
  checkPrivateRegistry(bytes, path);
  hashes[key] = digest(bytes);
}
mkdirSync(join(root, "local"), { recursive: true });
const dir = mkdtempSync(join(root, "local", gpu ? "run-" : "build-"));
console.log(dir);
const entries = {
  main: "main.mjs", capture: "capture.mjs",
  spout: "../../../../apps/runtime-player/src/preload/spout2-preload.ts"
};
for (const [key, path] of Object.entries(entries)) {
  await build({
    root, configFile: false, logLevel: "warn", define: { global: "globalThis" },
    build: {
      ssr: key === "main", target: "es2023",
      lib: { entry: join(root, path), formats: ["cjs"], fileName: () => key + ".cjs" },
      outDir: dir, emptyOutDir: false, minify: false,
      rollupOptions: { external: ["electron"], output: { entryFileNames: key + ".cjs" } }
    },
    ssr: { noExternal: true }
  });
  hashes[key] = digest(readFileSync(join(dir, key + ".cjs")));
}
const slotName = "test-" + randomUUID();
writeFileSync(join(dir, "build.json"), JSON.stringify({ helper, probe, slotName, hashes, vite: version }, null, 2));
if (gpu) {
  const profile = join(dir, "profile");
  mkdirSync(profile);
  cpSync("C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export", join(dir, "model"), { recursive: true });
  const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile };
  for (const key of ["ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) delete env[key];
  const result = spawnSync(player("electron"), [join(dir, "main.cjs"), "--user-data-dir=" + profile],
    { cwd: dir, env, stdio: "inherit", windowsHide: true, timeout: 120000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0);
  check(dir);
}
