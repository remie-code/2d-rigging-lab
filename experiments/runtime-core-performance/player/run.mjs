import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { sha256 } from "../bench/measure.mjs";
import { prepareCore } from "./core-source.mjs";
import { makePlan } from "./replay.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { baseline: { type: "boolean" } } });
const plan = makePlan(positionals);
const coreSource = prepareCore(values.baseline);
const root = import.meta.dirname;
const player = createRequire(new URL("../../../apps/runtime-player/package.json", import.meta.url));
const { build, version } = player("vite");
mkdirSync(join(root, "local"), { recursive: true });
const outDir = mkdtempSync(join(root, "local", "stage-"));
console.log(outDir);
const profile = join(outDir, "profile");
mkdirSync(profile);
const bundleHashes = {};
for (const entry of ["main", "preload"]) {
  const name = entry + ".cjs";
  await build({
    root, configFile: false, logLevel: "warn", define: { global: "globalThis" },
    plugins: [coreSource.plugin(entry)],
    ssr: { noExternal: true },
    build: {
      ssr: entry === "main", target: "es2023", outDir, emptyOutDir: false, minify: false,
      lib: { entry: join(root, entry + ".mjs"), formats: ["cjs"], fileName: () => name },
      rollupOptions: { external: ["electron"] }
    }
  });
  bundleHashes[entry] = sha256(readFileSync(join(outDir, name)));
}
const core = coreSource.finish();
writeFileSync(join(outDir, "plan.json"), JSON.stringify({ ...plan, core, bundleHashes, vite: version }), { flag: "wx" });
const result = spawnSync(player("electron"), [join(outDir, "main.cjs"), "--user-data-dir=" + profile], {
  cwd: outDir, stdio: "inherit", windowsHide: true, timeout: plan.measureMs + 120000
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("Electron exited " + result.status);
const summary = JSON.parse(readFileSync(join(outDir, "summary.json"), "utf8"));
for (const model of plan.models) console.log(model, summary.results[model].measurement);
