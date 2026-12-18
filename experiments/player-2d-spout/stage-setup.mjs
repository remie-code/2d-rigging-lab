import assert from "node:assert/strict";
import { cpSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { sha256 } from "../runtime-core-performance/bench/measure.mjs";
import { isolatedRun } from "./product-check.mjs";
import { stageRole } from "./stage-guards.mjs";

const player = join(import.meta.dirname, "../../apps/runtime-player");
const model = "C:/workspace/remie/rigging/second-rigging-6-sol/runtime-export";

export function prepareStage(role = "trackingHost") {
  stageRole(role);
  const { dir, helper: source, ...rest } = isolatedRun("stage");
  const helper = join(dir, "native/spout2/out/production/spout2-sender.exe");
  const profile = join(dir, "profile");
  const appData = join(dir, "appData");
  const slot = join(profile, "slots", rest.slotName);
  const config = { ...rest, dir, helper, profile, appData, slot, role, model: join(dir, "model") };
  for (const path of [profile, appData, dirname(helper)]) mkdirSync(path, { recursive: true });
  copyFileSync(source, helper);
  copyFileSync(join(dirname(source), "Spout2-LICENSE.txt"), join(dirname(helper), "Spout2-LICENSE.txt"));
  copyFileSync(join(player, "package.json"), join(dir, "package.json"));
  const out = join(dir, "out");
  cpSync(join(player, "out"), out, { recursive: true });
  const files = readdirSync(out, { recursive: true, withFileTypes: true });
  const bundles = {};
  for (const entry of files.filter(file => file.isFile())) {
    const path = join(entry.parentPath, entry.name);
    bundles[path.slice(out.length + 1).replaceAll("\\", "/")] = sha256(readFileSync(path));
    assert(!entry.name.toLowerCase().endsWith(".exe"));
  }
  for (const key of ["main/main.js", "preload/spout2-preload.cjs", "renderer/control/index.html"]) {
    assert(bundles[key], "Missing integration build " + key);
  }
  cpSync(model, config.model, { recursive: true });
  writeFileSync(join(dir, "stage.json"), JSON.stringify({ ...config, bundles }, null, 2));
  return config;
}

export function electronLaunch(config, entry) {
  const { dir, slotName, profile, appData } = config;
  const env = { ...process.env, APPDATA: appData, LOCALAPPDATA: appData };
  for (const key of ["ELECTRON_RENDERER_URL", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS"]) delete env[key];
  return {
    exe: createRequire(join(player, "package.json"))("electron"),
    args: [join(import.meta.dirname, entry), "--user-data-dir=" + profile,
      "--role=" + stageRole(config.role), "--profile=" + slotName],
    options: { cwd: dir, env, windowsHide: true, stdio: "inherit", timeout: 100000 }
  };
}
