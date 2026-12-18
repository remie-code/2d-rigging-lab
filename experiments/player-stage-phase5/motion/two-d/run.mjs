import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { serialize } from "node:v8";
import { base, approvedSource, readPlan, activeFile, frame, digest, regular } from "../../../player-stage-phase4/verify/runtime/guard.mjs";

const root = import.meta.dirname;
const player = createRequire(new URL("../../../../apps/runtime-player/package.json", import.meta.url));
const gpu = process.argv[2] === "--gpu";
assert.deepEqual(process.argv.slice(2), gpu ? ["--gpu"] : []);
const source = join(base, "migration", "8abf9efe-cfa3-49eb-b2ea-d90dd3569041", "probe/data");
const data = "b5ad286a45e6cb00decb880f5969c7882b290888cea82df56533583420c0a603";
const entries = approvedSource({ source, data });
assert.equal(entries.size, 108);
const { trackingHost, profile } = readPlan(entries);
const slot = "slots/tracking-default/";
const read = name => JSON.parse(entries.get(slot + name));
const inputProfile = read(activeFile).profiles.find(p => p.profileId === profile);
const settings = read("window-state/runtime-player.json").stageMotion.settings;
const baseTransform = trackingHost.framing[trackingHost.model.modelId];
const path = regular(trackingHost.model.directoryPath, true);
const reference = join(root, "../../../player-3d-runtime/local/dynamics-pendulum");
const hashes = JSON.parse(readFileSync(join(reference, "sources.json")));
const recordings = {};
for (const segment of [1, 2, 7]) {
  const bytes = readFileSync(join(root, "../../../player-tracking-recorder/recordings", segment + ".json"));
  assert.equal(digest(bytes), hashes[segment]);
  recordings[segment] = JSON.parse(bytes).frames;
}

const local = join(root, "local");
mkdirSync(local, { recursive: true });
const dir = mkdtempSync(join(regular(local, true), "run-"));
console.log(dir);
for (const key of ["motion", "main", "capture"]) {
  await player("vite").build({
    root, configFile: false, logLevel: "warn", define: { global: "globalThis" },
    build: {
      ssr: key !== "capture", target: "es2023",
      lib: { entry: join(root, key + ".mjs"), formats: ["cjs"], fileName: () => key + ".cjs" },
      outDir: dir, emptyOutDir: false, minify: false,
      rollupOptions: { external: ["electron"], output: { entryFileNames: key + ".cjs" } }
    },
    ssr: { noExternal: true }
  });
}
const { prepare } = player(join(dir, "motion.cjs"));
const fixture = await prepare({ path, slotPath: join(source, slot), inputProfile, settings, baseTransform, recordings });
assert.equal(approvedSource({ source, data }).size, 108);
writeFileSync(join(dir, "poses.json"), JSON.stringify(fixture.cases, null, 2));
console.log("Verified", fixture.cases.length, "poses.");
if (gpu) {
  const profileDir = join(dir, "profile");
  mkdirSync(profileDir);
  writeFileSync(join(dir, "fixture.bin"), serialize({ ...fixture, frame }));
  const env = { ...process.env, APPDATA: profileDir, LOCALAPPDATA: profileDir };
  for (const key of ["ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) delete env[key];
  const child = spawnSync(player("electron"), [join(dir, "main.cjs"), "--user-data-dir=" + profileDir],
    { cwd: dir, env, stdio: "inherit", windowsHide: true, timeout: 120000 });
  if (child.error) throw child.error;
  assert.equal(child.status, 0);
}
