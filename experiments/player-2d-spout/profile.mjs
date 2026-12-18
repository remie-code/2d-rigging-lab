import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parameters } from "./motion.mjs";

const root = import.meta.dirname;
const dir = resolve(process.argv[2]);
const { fps, warmupMs } = JSON.parse(readFileSync(join(dir, "config.json")));
const { frames } = JSON.parse(readFileSync(join(dir, "leg-0.json")));
const { build } = createRequire(new URL("../../apps/runtime-player/package.json", import.meta.url))("vite");
await build({
  root, configFile: false, logLevel: "warn", ssr: { noExternal: true },
  build: {
    ssr: true, target: "es2023", outDir: dir, emptyOutDir: false, minify: false,
    lib: { entry: join(root, "profile-input.mjs"), formats: ["es"] },
    rollupOptions: { output: { entryFileNames: "input.mjs" } }
  }
});
const { createEvaluator } = await import(pathToFileURL(join(dir, "input.mjs")));
const deep = process.argv[3] === "deep";
const evaluate = await createEvaluator(deep);
let previous;
const rows = [];
for (const { slot, time } of frames) {
  const timestamp = slot * 1000 / fps;
  const profile = evaluate(slot, timestamp - (previous ?? timestamp), parameters(slot, fps));
  previous = timestamp;
  if (time >= warmupMs) rows.push(profile);
}
const means = samples => Object.fromEntries(Object.keys(samples[0]).filter(k =>
  typeof samples[0][k] === "number").map(k => [
    k, +(samples.reduce((sum, row) => sum + row[k], 0) / samples.length).toFixed(4)
  ]));
const summary = {
  node: process.version, deep, count: rows.length, means: means(rows),
  core: rows[0].runtimeCoreProfile && means(rows.map(r => r.runtimeCoreProfile))
};
console.log(summary);
writeFileSync(join(dir, deep ? "node-deep.json" : "node-profile.json"), JSON.stringify({ summary, rows }, null, 2));
