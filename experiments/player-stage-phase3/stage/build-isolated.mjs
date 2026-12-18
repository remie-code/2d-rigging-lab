// Windows x64. Always package in a new local directory, never launch.
// Default: build native/spout2/build.ps1 and apps/player-3d/build.ps1 with
// -Isolated first. For a normal-registry candidate, pass --production-helper
// <fresh out/production directory> and build Unity without -Isolated.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync,
  unlinkSync, writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, normalize, resolve } from "node:path";
import { checkSpout2Resources } from "../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";

assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
const args = process.argv.slice(2);
const isolated = args.length === 0;
if (!isolated) {
  assert.ok(args.length === 2 && args[0] === "--production-helper" && args[1],
    "Usage: node build-isolated.mjs [--production-helper <directory>]");
}
const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const require = createRequire(join(player, "package.json"));
const { build: config, name, version, type, main } = require("./package.json");
const electron = dirname(require("electron"));
const local = join(import.meta.dirname, "local");
mkdirSync(local, { recursive: true });
const projectDir = mkdtempSync(join(local, isolated ? "player-" : "candidate-"));
console.log(isolated ? "Isolated registry:" : "Production registry:", projectDir);

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const sha = file => digest(readFileSync(file));
function snapshot(dir) {
  const files = readdirSync(dir, { recursive: true }).filter(file => statSync(join(dir, file)).isFile());
  return Object.fromEntries(files.sort().map(file => [file.replaceAll("\\", "/"), sha(join(dir, file))]));
}

const helper = isolated ? join(player, "native/spout2/out/isolated") : resolve(args[1]);
const spout = join(projectDir, "spout2");
mkdirSync(spout);
copyFileSync(join(helper, isolated ? "spout2-sender-isolated.exe" : "spout2-sender.exe"),
  join(spout, "spout2-sender.exe"));
copyFileSync(join(helper, "Spout2-LICENSE.txt"), join(spout, "Spout2-LICENSE.txt"));
const unity = resolve(player, "../player-3d/local", isolated ? "build-isolated" : "build");
await checkSpout2Resources(spout, isolated);
await checkStage3dResources(unity, isolated);
const unityFiles = snapshot(unity);

const out = join(projectDir, "out");
const vite = join(dirname(require.resolve("electron-vite/package.json")), "bin/electron-vite.js");
execFileSync(process.execPath, [vite, "build", "--outDir", out], { cwd: player, stdio: "inherit" });
const bundles = snapshot(out);
// The production bundles include their dependencies. Keep workspace source,
// tests and the production extraResources out of the isolated project.
writeFileSync(join(projectDir, "package.json"), JSON.stringify({ name, version, type, main }));
const output = join(projectDir, "package");
const { build } = require("electron-builder");
await build({
  projectDir, dir: true, win: [], x64: true, publish: "never",
  config: {
    ...config,
    directories: { output },
    electronVersion: require("electron/package.json").version,
    electronDist: electron,
    win: { ...config.win, icon: join(player, config.win.icon) },
    extraResources: [
      { from: spout, to: "spout2" },
      { from: unity, to: "stage3d" }
    ],
    beforePack: async () => {
      await checkSpout2Resources(spout, isolated);
      await checkStage3dResources(unity, isolated);
    },
    afterExtract: async ({ appOutDir }) => {
      assert.equal(appOutDir, join(output, "win-unpacked"));
      // Custom unpacked Electron distributions retain these two defaults.
      for (const file of ["version", "resources/default_app.asar"]) {
        const copy = join(appOutDir, file);
        assert.equal(sha(copy), sha(join(electron, file)));
        unlinkSync(copy);
      }
    }
  }
});

const app = join(projectDir, "win-unpacked");
renameSync(join(output, "win-unpacked"), app);
const resources = join(app, "resources");
assert.deepEqual(readdirSync(resources).sort(), ["app.asar", "spout2", "stage3d"]);
assert.deepEqual(snapshot(join(resources, "stage3d")), unityFiles);
assert.deepEqual(snapshot(join(resources, "spout2")), snapshot(spout));
const archive = join(resources, "app.asar");
const builder = require.resolve("app-builder-lib", { paths: [require.resolve("electron-builder")] });
const asar = require(require.resolve("@electron/asar", { paths: [builder] }));
const packed = file => asar.extractFile(archive, normalize(file));
const entries = readdirSync(out, { recursive: true }).map(file => join("out", file));
assert.deepEqual(asar.listPackage(archive).map(path => path.slice(1)).sort(),
  ["package.json", "out", ...entries].sort());
assert.equal(JSON.parse(packed("package.json")).main, main);
for (const [file, hash] of Object.entries(bundles)) {
  assert.equal(digest(packed("out/" + file)), hash, file);
}
const sha256 = {
  exe: sha(join(app, "Runtime Player.exe")),
  asar: sha(archive),
  main: digest(packed("out/main/main.js"))
};
writeFileSync(join(projectDir, "manifest.json"), JSON.stringify({
  registry: isolated ? "isolated" : "production",
  node: process.version, electron: require("electron/package.json").version,
  builder: require("electron-builder/package.json").version,
  sha256, bundles, spout2: snapshot(spout), stage3d: unityFiles,
  ...(!isolated && { files: snapshot(app) })
}, null, 2) + "\n");
console.log({ app, sha256 });
