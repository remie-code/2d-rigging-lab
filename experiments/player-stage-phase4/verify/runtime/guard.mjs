import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { checkSpout2Resources } from "../../../../apps/runtime-player/scripts/check-spout2-resources.mjs";
import { checkStage3dResources } from "../../../../apps/runtime-player/scripts/check-stage3d-resources.mjs";

export const base = resolve(import.meta.dirname, "../../../../apps/runtime-player/local/Phase4");
export const roles = ["trackingHost", "autonomousHost"];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const isolated = "d6f597c329da9be755f8353602bd60fbdae5ade888c4ee1c019fbe4675f25e65";
export const digest = data => createHash("sha256").update(data).digest("hex");
export const browserFile = "browser-source/browser-source-config.json";
export const channelFile = "channel/channel-config.json";
export const activeFile = "input-profiles/ifacialmocap/profiles.json";
const selectionFile = "stage-selection/runtime-player.json";
const windowFile = "window-state/runtime-player.json";
const host = "slots/tracking-default/";
const partner = "slots/autonomous-default/";
export const frame = { logicalWidth: 1620, logicalHeight: 1920, pixelWidth: 1080, pixelHeight: 1280 };

export function check(ok) {
  if (!ok) throw Error("Isolation or restoration check failed");
}

export function inputs(args) {
  const [mode, a, manifest, b, data] = args;
  check(args.length === 5 && ["--run", "--replay"].includes(mode) &&
    uuid.test(a) && uuid.test(b) && sha.test(manifest) && sha.test(data));
  return { replay: mode === "--replay", inspection: join(base, "deploy", a, "inspection"), manifest,
    source: join(base, "migration", b, "probe/data"), data };
}

export function regular(path, directory = false) {
  const entry = lstatSync(path);
  check(realpathSync.native(path) === path &&
    (directory ? entry.isDirectory() : entry.isFile() && entry.nlink === 1));
  return path;
}

export const json = path => JSON.parse(readFileSync(regular(path), "utf8"));

// Enumerate before comparing. No path from an external manifest is used to open a file.
export function files(root, prefix = "") {
  const names = [];
  for (const entry of readdirSync(regular(resolve(root, prefix), true), { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) names.push(...files(root, name + "/"));
    else {
      regular(join(root, name));
      names.push(name);
    }
  }
  return names.sort();
}

export function validatePackage(manifest, actual) {
  check(manifest.registry === "isolated" && manifest.isolatedManifestSha256 === isolated &&
    sha.test(manifest.productionManifestSha256) && same(actual, manifest.files) &&
    sha.test(manifest.sha256.exe) && sha.test(manifest.sha256.asar) &&
    actual["Runtime Player.exe"] === manifest.sha256.exe &&
    actual["resources/app.asar"] === manifest.sha256.asar);
  for (const [key, expected] of [["stage3d", 130], ["spout2", 2]]) {
    const prefix = "resources/" + key + "/";
    const part = Object.entries(actual).filter(([name]) => name.startsWith(prefix));
    check(part.length === expected &&
      same(Object.fromEntries(part.map(([name, hash]) => [name.slice(prefix.length), hash])), manifest[key]));
  }
}

export async function verifiedApp({ inspection, manifest }) {
  regular(inspection, true);
  const raw = readFileSync(regular(join(inspection, "manifest.json")));
  check(digest(raw) === manifest);
  const app = join(inspection, "win-unpacked");
  const hashes = files(app).map(name => [name, digest(readFileSync(join(app, name)))]);
  validatePackage(JSON.parse(raw), Object.fromEntries(hashes));
  await checkSpout2Resources(join(app, "resources/spout2"), true);
  await checkStage3dResources(join(app, "resources/stage3d"), true);
  return app;
}

export function permitted(name) {
  if (name.includes("\\") || name.includes(":") || name.split("/").some(part => /^\.+$/.test(part))) return false;
  if (name === "character-registry.json") return true;
  const root = [host, partner].find(value => name.startsWith(value));
  if (!root) return false;
  const path = name.slice(root.length);
  if ([selectionFile, windowFile, "outputs/browser.json", "outputs/spout2.json"].includes(path)) return true;
  if (root === host) return [activeFile, "outputs/frame.json"].includes(path) ||
    /^(model-mapping-profiles|dynamics-tuning-profiles)\/[^/]+\/[^/]+\.json$/.test(path);
  return /^physiology-profiles\/[^/]+\/[^/]+\.json$/.test(path) ||
    /^(neutral-motions|speech-motions|speech-motion-archive)\/[^/]+\.json$/.test(path);
}

export function approvedSource({ source, data }) {
  const entries = files(source).map(name => {
    check(permitted(name));
    const bytes = readFileSync(join(source, name));
    return [name, bytes];
  });
  check(digest(JSON.stringify(entries.map(([name, bytes]) => [name, digest(bytes)]))) === data);
  return new Map(entries);
}

// Keep motion inputs in memory and omit asset identifiers and descriptions.
export function neutralClips(entries) {
  const clips = [];
  for (const [name, bytes] of entries) {
    if (!name.startsWith(partner + "neutral-motions/")) continue;
    const { mode, clip, stageAxes } = JSON.parse(bytes);
    check(["sustained", "temporary"].includes(mode) && clip);
    clips.push({ mode, clip, stageAxes });
  }
  return clips;
}

export function readPlan(entries) {
  const read = path => JSON.parse(entries.get(path));
  const registry = read("character-registry.json");
  const active = read(host + activeFile);
  check(registry.version === 2 && registry.characters.length === 2 && registry.models.length === 3 &&
    new Set(registry.models.map(m => m.modelId)).size === 3 && active.activeProfileId &&
    active.profiles.filter(p => p.profileId === active.activeProfileId).length === 1 &&
    active.profiles.every(p => p.transport === "udp" && p.source === "ifacialmocap" &&
      !("iphoneHost" in p || "receivePort" in p)));
  const settings = read(host + "outputs/frame.json");
  check(settings.version === 1 && same(settings.frame, frame));
  const result = [host, partner].map(root => {
    const selected = read(root + selectionFile);
    check(selected.migration.state === "complete" && read(root + windowFile).windows);
    const model = registry.models.find(m => m.modelId === selected.selectedModelId);
    check(model?.kind === "2d" && selected.framing[model.modelId]);
    for (const kind of ["spout2", "browser"]) {
      const route = read(root + "outputs/" + kind + ".json");
      check(route.version === 1 && route.enabled === ((kind === "spout2") === (root === host)));
    }
    return { model, framing: selected.framing };
  });
  const three = registry.models.find(m => m.kind === "3d");
  check(result[0].model.characterId !== result[1].model.characterId &&
    three?.characterId === result[0].model.characterId && result[0].framing[three.modelId] &&
    three.directoryPath.endsWith(join("avatar-player-model", "remie")));
  return { trackingHost: result[0], autonomousHost: result[1], three, profile: active.activeProfileId };
}

// Do not copy any real endpoints. Compare only in memory, including changed non-default ports.
export function normalEndpoints() {
  const slots = join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player/slots");
  return [json(join(slots, "tracking-default", browserFile)), json(join(slots, "autonomous-default", browserFile)),
    json(join(slots, "autonomous-default", channelFile))];
}

export function verifyEndpoints(endpoints, normal) {
  const ports = new Set([17308, 17309, 17310, 49983]);
  const tokens = new Set();
  check(normal.length === 3 && endpoints.length === 3);
  for (const { preferredPort, token } of normal) {
    check(Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort <= 65535 &&
      /^[A-Za-z0-9_-]{24,128}$/.test(token.trim()));
    ports.add(preferredPort);
    tokens.add(token.trim());
  }
  for (const { preferredPort, token } of endpoints) {
    check(Number.isInteger(preferredPort) && preferredPort >= 49152 && preferredPort <= 65535 &&
      !ports.has(preferredPort) && /^[A-Za-z0-9_-]{43}$/.test(token) && !tokens.has(token));
    ports.add(preferredPort);
    tokens.add(token);
  }
}

export function makeEndpoints(ports, normal) {
  const result = ports.map((preferredPort, i) => ({
    schemaVersion: "runtime-player-" + (i === 2 ? "control-channel" : "browser-source") + "-config-v1",
    updatedAtIso: new Date().toISOString(), preferredPort, token: randomBytes(32).toString("base64url")
  }));
  verifyEndpoints(result, normal);
  return result;
}

function fresh(parent, name) {
  const path = join(regular(parent, true), name);
  mkdirSync(path);
  return regular(path, true);
}

export function createRun() {
  const verify = join(regular(base, true), "verify");
  if (!lstatSync(verify, { throwIfNoEntry: false })) mkdirSync(verify);
  return fresh(verify, randomUUID());
}

export function prepare(run, entries, endpoints) {
  check(dirname(run) === join(base, "verify") && uuid.test(basename(run)));
  const data = fresh(run, "data");
  const slots = { trackingHost: "test-" + randomUUID(), autonomousHost: "test-" + randomUUID() };
  check(slots.trackingHost !== slots.autonomousHost);
  const initial = new Map();
  function install(name, bytes) {
    const path = join(data, name);
    mkdirSync(dirname(path), { recursive: true });
    regular(dirname(path), true);
    writeFileSync(path, bytes, { flag: "wx" });
    initial.set(name, bytes);
  }
  for (const [name, bytes] of entries) {
    check(permitted(name));
    install(name.replace(host, "slots/" + slots.trackingHost + "/")
      .replace(partner, "slots/" + slots.autonomousHost + "/"), bytes);
  }
  const [off, browser, channel] = endpoints;
  for (const [role, file, config] of [[roles[0], browserFile, off], [roles[1], browserFile, browser],
    [roles[1], channelFile, channel]]) {
    install("slots/" + slots[role] + "/" + file, Buffer.from(JSON.stringify(config)));
  }
  return { run, data, slots, initial, endpoints };
}

// Only the first replay round can add one calibration. Read through Player's validator
// and require byte identity on the second launch. Never accept it in normal trials.
export async function pinCalibration(ctx, profile, api) {
  const prefix = "slots/" + ctx.slots.trackingHost;
  const name = prefix + "/three-d-calibration/" + digest(profile) + ".json";
  check(!ctx.initial.has(name));
  const file = regular(join(ctx.data, name));
  check(await new api.CalibrationStore(join(ctx.data, prefix), profile).read());
  ctx.initial.set(name, readFileSync(file));
}

// A settled round returns to both initial 2D selections. Window geometry and timestamps
// can legitimately change as Electron places the windows. Do not discard the rest.
export function restored({ data, slots, initial }, first, api) {
  const windowState = bytes => {
    const raw = JSON.parse(bytes);
    if (!api) return raw;
    const parsed = api.parseRuntimePlayerWindowStateDocument(raw);
    check(parsed.ok && !parsed.warningMessages.length);
    return parsed.document;
  };
  const names = files(data);
  if (first) check(same(names, [...initial.keys()].sort()));
  for (const [name, before] of initial) {
    const after = readFileSync(regular(join(data, name)));
    if (!first && name.endsWith("/" + windowFile)) {
      const { windows, stageMotion, stageEnvironment } = windowState(before);
      const next = windowState(after);
      check(Object.keys(windows).every(key => next.windows[key]?.bounds) && next.stageView?.transform &&
        same(stageMotion, next.stageMotion) && same(stageEnvironment, next.stageEnvironment));
    } else if (!first && name.endsWith("/" + selectionFile)) check(same(JSON.parse(before), JSON.parse(after)));
    else check(before.equals(after));
  }
  for (const name of names) {
    if (initial.has(name)) continue;
    const [, slot, dir] = name.split("/");
    if (name.startsWith("slots/")) check(Object.values(slots).includes(slot) &&
      !["slot.lock", "three-d-calibration", "outputs", "input-profiles", "stage-selection",
        "browser-source", "model-mapping-profiles", "channel", "startup-state"].includes(dir));
  }
}
