import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readInput } from "../inputs/read.mjs";
import { assertRetained, differences, fingerprint, sha256 } from "./compare.mjs";

const root = import.meta.dirname;
const baseCommit = "4e78939dab6509ab11e4104246ab7171b1980848";
const [mode, name, model, inputPath, spec] = process.argv.slice(2);
if (!["capture", "compare"].includes(mode) || !spec || process.argv.length !== 7) {
  throw new Error("run.mjs capture|compare NAME EXPORT_DIR INPUT_JSON START:COUNT,...|BASELINE_NAME");
}

function directory(id) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid local run name");
  return join(root, "local", id);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", cwd: resolve(root, "../../..") }).trim();
const head = git("rev-parse", "HEAD");
const changes = git("status", "--porcelain", "-uall", "--", "packages", "apps/runtime-player/src");
if (mode === "capture" && (head !== baseCommit || changes)) {
  throw new Error("Capture requires the clean Wave 0 runtime and Player sources");
}
const expected = mode === "compare"
  ? JSON.parse(readFileSync(join(directory(spec), "report.json"), "utf8")) : null;
if (mode === "compare" && (expected?.mode !== "capture" || expected.head !== baseCommit)) {
  throw new Error("Expected a Wave 0 capture");
}
const { modelId, frames, inputId, settingsId } = await readInput(inputPath);
const windows = expected?.identity.windows ?? spec.split(",").map(s => s.split(":").map(Number));
for (const window of windows) {
  const [start, count] = window;
  if (window.length !== 2 || !window.every(Number.isSafeInteger) || start < 0 ||
      count < 2 || start + count > frames.length) throw new Error("Invalid or incomplete window");
}
const output = directory(name);
mkdirSync(join(root, "local"), { recursive: true });
mkdirSync(output);
const write = (file, bytes) => writeFileSync(join(output, file), bytes, { flag: "wx" });
const { build } = createRequire(new URL("../../../apps/runtime-player/package.json", import.meta.url))("vite");
await build({
  root, configFile: false, logLevel: "warn", ssr: { noExternal: true },
  build: {
    ssr: true, target: "es2023", outDir: output, emptyOutDir: false, minify: false,
    lib: { entry: join(root, "player.mjs"), formats: ["es"] },
    rollupOptions: { output: { entryFileNames: "player.mjs" } }
  }
});
const player = await import(pathToFileURL(join(output, "player.mjs")));
const { payload } = await player.loadRuntimeExportDirectory(model);
const { packageRevision } = payload.summary;
if (!["self-r2242", "chappy-r844"].includes(modelId) || !modelId.endsWith(`-r${packageRevision}`)) {
  throw new Error("Unexpected model or revision");
}
const { paths } = payload.artifacts.manifest;
const identity = {
  format: "quality-v1", modelId, revision: packageRevision, windows,
  inputId: inputId ?? null, settingsId: settingsId ?? null,
  inputSha256: sha256(readFileSync(inputPath)),
  manifestSha256: sha256(readFileSync(join(model, "runtime-export.json"))),
  modelSha256: sha256(readFileSync(join(model, paths.model))),
  atlasSha256: sha256(readFileSync(join(model, paths.atlas))),
  textureSha256: sha256(payload.texturePage.bytes),
  evaluationOptions: player.defaultRuntimeEvaluationOptions(),
  initialization: "default variant/tuning, packageLoad snapshot per window, then render-frame without resets"
};

const rows = [];
for (const [start, count] of windows) {
  const { initial, evaluate } = player.createPlayer(payload);
  const snapshot = fingerprint(initial);
  rows.push({ start, frameIndex: "packageLoad", ...snapshot });
  const retained = [];
  for (let i = 0; i < count; i++) {
    const frameIndex = start + i;
    const result = evaluate(frames[frameIndex]);
    const hashes = fingerprint(result);
    const row = { start, frameIndex, ...hashes };
    if (i === 0 || i === Math.floor(count / 2)) retained.push({ frameIndex, result, hashes });
    if (i === Math.floor(count / 2) || (start === windows[0][0] && (i === 0 || i === count - 1))) {
      const png = player.preview(result);
      write(`window-${start}-frame-${frameIndex}.png`, png);
      row.png = sha256(png);
    }
    rows.push(row);
  }
  assertRetained(initial, snapshot, "packageLoad");
  for (const old of retained) assertRetained(old.result, old.hashes, old.frameIndex);
}

const report = {
  mode, head, changes, node: process.version,
  playerSha256: sha256(readFileSync(join(output, "player.mjs"))), identity, rows
};
if (expected) {
  report.baseline = spec;
  report.mismatches = differences(expected, report);
  if (report.mismatches.length) process.exitCode = 1;
}
const json = JSON.stringify(report, null, 2);
write("report.json", json);
console.log({
  name, identity, rows: rows.length, reportSha256: sha256(json),
  first: rows[1], mismatches: report.mismatches?.length, firstDifference: report.mismatches?.[0]
});
