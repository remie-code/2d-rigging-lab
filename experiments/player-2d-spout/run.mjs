import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";
import { prepareCore } from "../runtime-core-performance/player/core-source.mjs";
import { isolatedTransport } from "./isolated.mjs";
import { analyze, compare, saveImages } from "./pixels.mjs";

const root = import.meta.dirname;
const player = createRequire(new URL("../../apps/runtime-player/package.json", import.meta.url));
const { build, version } = player("vite");
const { values, positionals: args } = parseArgs({
  allowPositionals: true,
  options: { isolated: { type: "boolean" }, "compare-readback": { type: "boolean" } }
});
const mode = args[0] ?? "local";
const compareReadback = values["compare-readback"];
if (compareReadback && mode !== "bench") throw new Error("--compare-readback requires bench");
if (!["local", "probe", "bench", "soak"].includes(mode)) throw new Error("Expected local, probe, bench or soak");
const soak = mode === "soak";
const bench = mode === "bench" || soak;
const isolated = values.isolated ? isolatedTransport(join(root, "native/out")) : undefined;
if (!isolated && mode !== "local" && !existsSync(join(root, "native/out/probe.exe"))) {
  throw new Error("Run native/build.ps1 first");
}
if (!isolated && bench && !existsSync(join(root, "native/out/watch.exe"))) throw new Error("Run native/build-watch.ps1 first");
mkdirSync(join(root, "out"), { recursive: true });
const dir = mkdtempSync(join(root, "out", mode + "-"));
console.log("Run directory", dir);
if (bench) {
  const fps = Number(args[1] ?? 60);
  const width = Number(args[2] ?? 1080);
  if (![30, 60].includes(fps) || ![720, 1080].includes(width)) throw new Error("Expected [30|60] [720|1080]");
  const ipcLimit = Number(args[3] ?? 2);
  if (![1, 2].includes(ipcLimit)) throw new Error("Expected IPC limit 1 or 2");
  const senderMode = args[4] ?? (isolated ? "sync" : "default");
  if (isolated && senderMode !== "sync") throw new Error("Isolation requires sync");
  if (!["sync", "default"].includes(senderMode)) throw new Error("Expected sync or default");
  const senderExe = isolated?.senderExe ?? (senderMode === "sync" ? "probe-sync.exe" : "probe.exe");
  if (!existsSync(join(root, "native/out", senderExe))) throw new Error("Missing " + senderExe);
  const sendSeconds = Number(args[5] ?? 180);
  if (soak && ![60, 180].includes(sendSeconds)) throw new Error("Expected soak duration 60 or 180");
  const legs = soak ? ["local", "send"] : ["local", "send", "send", "local"];
  if (compareReadback) legs.splice(2, 0, "readback", "readback");
  else if (!soak && width === 1080 && fps === 60) legs.push("restart");
  const config = {
    fps, width, height: width * 16 / 9, warmupMs: 2000, ipcLimit, legs, senderExe, isolated,
    durations: soak ? [8000, sendSeconds * 1000] : legs.map(() => 6000)
  };
  writeFileSync(join(dir, "config.json"), JSON.stringify(config));
}
const coreSource = prepareCore(false);
const bundleHashes = {};
for (const entry of ["main", "preload"]) {
  const input = bench && entry === "preload" ? "bench-preload" : entry;
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    define: { global: "globalThis" },
    plugins: [coreSource.plugin(entry)],
    build: {
      ssr: entry === "main",
      target: "es2023",
      lib: { entry: join(root, input + ".mjs"), formats: ["cjs"], fileName: () => entry + ".cjs" },
      outDir: dir,
      emptyOutDir: false,
      minify: false,
      rollupOptions: { external: ["electron"] }
    },
    ssr: { noExternal: true }
  });
  bundleHashes[entry] = sha256(readFileSync(join(dir, entry + ".cjs")));
}
const core = coreSource.finish();
writeFileSync(join(dir, "build.json"), JSON.stringify({ core, bundleHashes, vite: version, isolated }, null, 2));

const result = spawnSync(player("electron"), [join(dir, "main.cjs"), "--user-data-dir=" + join(dir, "profile"), bench ? "bench" : mode], {
  cwd: dir,
  stdio: "inherit",
  windowsHide: true,
  timeout: soak ? 220000 : bench ? 120000 : 90000
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("Electron exited " + result.status);
if (bench) {
  const { reportBenchmark } = await import("./bench-report.mjs");
  reportBenchmark(dir);
} else {
  const metadata = JSON.parse(readFileSync(join(dir, "render.json"), "utf8"));
  if (metadata.width !== 1080 || metadata.height !== 1920) throw new Error("Unexpected canvas size");
  if (mode === "probe" && !metadata.transport) throw new Error("No transport evidence");
  console.log(metadata);
  const stage = readFileSync(join(dir, "stage.rgba"));
  const report = { stage: analyze(stage, metadata) };
  saveImages(dir, "stage", stage, metadata);
  if (mode === "probe") {
    const received = readFileSync(join(dir, "received.rgba"));
    report.received = analyze(received, metadata);
    report.difference = compare(stage, received);
    saveImages(dir, "received", received, metadata);
  }
  console.log(report);
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
  if (report.difference?.pixels || report.stage.invalidPremultiplied ||
      !report.stage.transparent || !report.stage.opaque || !report.stage.hairPartial) {
    throw new Error("Stage alpha or transport check failed. Inspect report.json");
  }
}
