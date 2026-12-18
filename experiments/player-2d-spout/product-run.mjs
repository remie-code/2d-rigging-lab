import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";
import { isolatedRun, verifyModel } from "./product-check.mjs";

const root = import.meta.dirname;
const player = createRequire(new URL("../../apps/runtime-player/package.json", import.meta.url));
const { build, version } = player("vite");
const { dir, slotName, helper, probe, hashes } = isolatedRun("product");
const entries = {
  main: "product-main.mjs",
  reference: "preload.mjs",
  product: "../../apps/runtime-player/src/preload/spout2-preload.ts"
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
  hashes[key] = sha256(readFileSync(join(dir, key + ".cjs")));
}
writeFileSync(join(dir, "build.json"), JSON.stringify({ slotName, hashes, vite: version }, null, 2));
const result = spawnSync(player("electron"), [
  join(dir, "main.cjs"), "--user-data-dir=" + join(dir, "profile"), slotName, helper, probe
], { cwd: dir, stdio: "inherit", windowsHide: true, timeout: 90000 });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("Electron exited " + result.status);
const reference = readFileSync(join(dir, "reference.rgba"));
const report = {};
for (const key of ["first", "restart"]) {
  report[key] = verifyModel(dir, reference, readFileSync(join(dir, key + ".rgba")));
}
writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
console.log(report);
