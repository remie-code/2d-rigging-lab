import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, release } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { sha256, summarize } from "./measure.mjs";

const defaults = { start: 0, warmup: 20, frames: 80, runs: 2 };
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(Object.keys(defaults).map(key => [key, { type: "string" }]))
});
const config = { ...defaults };
for (const [key, value] of Object.entries(values)) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) ||
      (key !== "start" && Number(value) === 0)) throw new Error(`Invalid --${key}`);
  config[key] = Number(value);
}
if (positionals.length !== 2 || basename(positionals[0]) !== "runtime-export.json") {
  throw new Error("Usage: node run.mjs <runtime-export.json> <input.json> [--start N --warmup N --frames N --runs N]");
}
const directory = dirname(resolve(positionals[0]));
const inputPath = resolve(positionals[1]);
const root = import.meta.dirname;
const local = join(root, "local");
mkdirSync(local, { recursive: true });
const outDir = mkdtempSync(join(local, "bench-"));
const { build, version } = createRequire(new URL("../../../apps/runtime-player/package.json", import.meta.url))("vite");
await build({
  root, configFile: false, logLevel: "warn", ssr: { noExternal: true },
  build: {
    ssr: true, target: "es2023", outDir, emptyOutDir: false, minify: false,
    lib: { entry: join(root, "stage.mjs"), formats: ["es"] },
    rollupOptions: { output: { entryFileNames: "stage.mjs" } }
  }
});

const worker = join(outDir, "stage.mjs");
const git = (...args) => execFileSync("git", args, { cwd: resolve(root, "../../.."), encoding: "utf8" }).trim();
const summary = {
  startedAt: new Date().toISOString(), config,
  head: git("rev-parse", "HEAD"),
  changes: git("status", "--porcelain", "-uall", "--", "packages", "apps/runtime-player/src"),
  environment: {
    node: process.version, v8: process.versions.v8, vite: version,
    platform: process.platform, release: release(), arch: process.arch, cpu: cpus()[0].model,
    gpu: null, workerSha256: sha256(readFileSync(worker))
  },
  runs: [], pooled: {}
};
const write = (name, value) =>
  writeFileSync(join(outDir, name), JSON.stringify(value, null, 2), { flag: "wx" });
for (const mode of ["normal", "deep"]) {
  const pooled = [];
  for (let run = 1; run <= config.runs; run++) {
    const { identity, rows, ...metrics } = JSON.parse(execFileSync(process.execPath, [worker], {
      input: JSON.stringify({ directory, inputPath, config, deep: mode === "deep" }),
      encoding: "utf8", maxBuffer: 64 * 1024 * 1024
    }));
    summary.identity ??= identity;
    if (JSON.stringify(summary.identity) !== JSON.stringify(identity)) {
      throw new Error("Model, input or runtime settings changed between runs");
    }
    write(`${mode}-${run}.json`, rows);
    summary.runs.push({ mode, run, ...metrics, ...summarize(rows) });
    pooled.push(...rows);
  }
  summary.pooled[mode] = summarize(pooled);
}
write("summary.json", summary);
console.log(join(outDir, "summary.json"));
