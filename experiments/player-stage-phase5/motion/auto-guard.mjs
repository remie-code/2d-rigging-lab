import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { check, files, json, regular, restored } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { baselinePins, checkIsolation, inputs, launchOptions, preferences, root, scope, validateNetwork } from "../runtime/guard.mjs";

const candidate = ["cef6d2a9-4751-451c-9afe-7b902480b40f", "ba823aab9110d54ab4fbd7ec3d06702edea33df0fb43ade60c44b25ad23b8573"];
const role = "trackingHost";
const prefix = ctx => "slots/" + ctx.slots[role] + "/";
const prefFile = ctx => prefix(ctx) + "input-preferences.json";
export const expected = port => ({ ...preferences(port), autoReceive: true });

export function request(args) {
  check(args.length === 2 && args[0] === "--auto-receive");
  return inputs(["--minimized", ...candidate, ...baselinePins.slice(2), args[1]]);
}

// The common runner pins autoReceive=false. Obtain both launches through its
// full checks before changing exactly this one field in the new private copy.
export function prepareAuto(ctx) {
  checkIsolation(ctx);
  const trials = ["first", "restart"].map(name => {
    const dir = join(ctx.run, name);
    mkdirSync(dir);
    return { dir, options: launchOptions({ ...ctx, dir, mode: "--minimized" }, role) };
  });
  const key = prefFile(ctx);
  const path = regular(join(ctx.data, key));
  const before = ctx.initial.get(key);
  check(same(JSON.parse(before), { version: 1, ...preferences(ctx.receivePort) }));
  const after = Buffer.from(JSON.stringify({ ...JSON.parse(before), autoReceive: true }));
  const approved = new Map(ctx.initial);
  approved.set(key, after);
  writeFileSync(path, after);
  return { ...ctx, initial: approved, trials };
}

export function checkAuto(ctx, trial, restart) {
  const { options, dir } = trial;
  validateNetwork(ctx);
  check(scope(ctx.slots[role], dir).restart === restart && dirname(dir) === ctx.run &&
    dirname(ctx.run) === root && ctx.data === join(ctx.run, "data") && options.cwd === dir &&
    options.executablePath === join(ctx.appDir, "Runtime Player.exe") &&
    ["APPDATA", "LOCALAPPDATA", "TEMP", "TMP"].every(key => options.env[key] === dir) &&
    same(options.args, ["--user-data-dir=" + ctx.data, "--profile=" + ctx.slots[role],
      "--role=trackingHost", "--remote-debugging-address=127.0.0.1", "--disable-background-networking"]));
  const key = prefFile(ctx);
  check(same(JSON.parse(ctx.initial.get(key)), { version: 1, ...expected(ctx.receivePort) }));
  // The other six generated files and all copied application settings stay
  // pinned to the buffers verified before enabling automatic receive.
  for (const [name, before] of ctx.initial) {
    if (name === prefix(ctx) + "stage-selection/runtime-player.json" ||
        name === prefix(ctx) + "window-state/runtime-player.json") continue;
    check(readFileSync(regular(join(ctx.data, name))).equals(before));
  }
}

export function migratedSelection(before, model) {
  const { characterId, kind, modelId } = model;
  check(before.schemaVersion === "runtime-player-stage-selection-v1" && before.selectedModelId === modelId &&
    kind === "2d" && characterId && !before.recent);
  return { ...before, schemaVersion: "runtime-player-stage-selection-v2", recent: [{ characterId, kind, modelId }] };
}

export function verifyAfter(ctx, api) {
  const selection = prefix(ctx) + "stage-selection/runtime-player.json";
  const window = prefix(ctx) + "window-state/runtime-player.json";
  const { model, framing } = ctx.plan.trackingHost;
  const initial = new Map(ctx.initial);
  initial.set(selection, Buffer.from(JSON.stringify(migratedSelection(JSON.parse(initial.get(selection)), model))));
  restored({ ...ctx, initial }, false, api);
  const before = JSON.parse(initial.get(window));
  const after = json(join(ctx.data, window));
  const parsed = api.parseRuntimePlayerWindowStateDocument(after);
  check(parsed.ok && !parsed.warningMessages.length && same(parsed.document, after) &&
    same(Object.keys(before.windows).sort(), Object.keys(after.windows).sort()) &&
    new Date(after.updatedAtIso).toISOString() === after.updatedAtIso &&
    (same(after.stageView, before.stageView) || same(after.stageView.transform, framing[model.modelId])) &&
    same({ ...before, windows: after.windows, stageView: after.stageView, updatedAtIso: after.updatedAtIso }, after));
  for (const name of files(ctx.data)) {
    if (initial.has(name) || /^character-registry\.json\.(lock|[a-f0-9]{64}\.use)$/.test(name)) continue;
    // Electron may add caches to the active slot. Never allow new documents,
    // any entry in an unused slot or files in the private settings directories.
    const rel = name.slice(prefix(ctx).length);
    check(name.startsWith(prefix(ctx)) && !/\.(json|bak|tmp)$/i.test(basename(name)) &&
      !/^(slot\.lock|input-profiles|input-preferences\.json|three-d-calibration|model-mapping-profiles|dynamics-tuning-profiles|physiology-profiles|neutral-motions|speech-motions|speech-motion-archive|outputs|channel|browser-source|startup-state|stage-selection|window-state)$/i.test(rel.split("/")[0]));
  }
  return { checked: initial.size, trackingOnly: true, unchangedPartner: true };
}
