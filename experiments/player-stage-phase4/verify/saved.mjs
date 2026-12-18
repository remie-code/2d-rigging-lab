// Read-only Wave 0 inventory. Never log input, errors, filenames, URLs or OBS identifiers.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function requireValid(condition) {
  if (!condition) throw new Error("Missing, invalid or ambiguous saved state");
}

function iniValue(text, section, key) {
  let active = false;
  const values = [];
  for (const line of text.split(/\r?\n/).map(line => line.trim())) {
    if (line.startsWith("[")) active = line === `[${section}]`;
    if (active && line.startsWith(key + "=")) values.push(line.slice(key.length + 1));
  }
  requireValid(values.length === 1 && values[0]);
  return values[0];
}

export function selection(user, global) {
  const files = [user, global].map(text => {
    const stem = iniValue(text, "Basic", "SceneCollectionFile");
    requireValid(!/[\\/:"<>|?*\x00-\x1f]/.test(stem) && !/^\.+$/.test(stem));
    return /\.json$/i.test(stem) ? stem : stem + ".json";
  });
  requireValid(files[0] === files[1]);
  const studio = iniValue(user, "BasicWindow", "PreviewProgramMode");
  requireValid(["true", "false"].includes(studio));
  return {
    file: files[0], studio: studio === "true",
    matches: name => [user, global].every(text => iniValue(text, "Basic", "SceneCollection") === name)
  };
}

function endpoint(config, channel = false) {
  const kind = channel ? "control-channel" : "browser-source";
  requireValid(config.schemaVersion === `runtime-player-${kind}-config-v1` &&
    typeof config.token === "string" && /^[A-Za-z0-9_-]{24,128}$/.test(config.token.trim()) &&
    Number.isInteger(config.preferredPort) && config.preferredPort > 0 && config.preferredPort <= 65535);
  return { port: config.preferredPort, secret: config.token.trim(), channel };
}

function compare(url, target) {
  const u = new URL(url);
  return {
    outerWhitespace: url.trim() !== url,
    matches: u.protocol === (target.channel ? "ws:" : "http:") &&
      u.hostname === "127.0.0.1" && Number(u.port) === target.port &&
      !u.username && !u.password && !u.hash &&
      u.pathname === (target.channel ? "/channel" : "/stage") &&
      u.searchParams.size === 1 && u.searchParams.get("token") === target.secret
  };
}

const number = n => Number.isFinite(n) ? n : null;
const pair = obj => [number(obj?.x), number(obj?.y)];
function placement(item) {
  return {
    pos: pair(item.pos), scale: pair(item.scale), rotation: number(item.rot), align: number(item.align),
    cropLTRB: [item.crop_left, item.crop_top, item.crop_right, item.crop_bottom].map(number),
    bounds: pair(item.bounds), boundsType: number(item.bounds_type), boundsCrop: item.bounds_crop === true,
    normalBlend: item.blend_type === "normal" && item.blend_method === "default"
  };
}

export function inventory(obs, player) {
  const targets = [endpoint(player.tracking), endpoint(player.autonomous)];
  const channel = endpoint(player.channel, true);
  requireValid(new Set([...targets, channel].map(t => t.port)).size === 3);
  const sources = [...obs.sources, ...(obs.groups ?? [])];
  const sceneSources = sources.filter(s => s.id === "scene");
  const scenes = obs.scene_order.map(({ name }) => sceneSources.find(s => s.name === name));
  requireValid(scenes.every(Boolean) && new Set(scenes).size === sceneSources.length &&
    scenes.length === sceneSources.length);
  const index = new Map(sources.map(s => [s.uuid, s]));
  requireValid(sources.every(s => typeof s.uuid === "string" && s.uuid) &&
    index.size === sources.length && !obs.canvases?.length);
  const locate = name => {
    const found = scenes.filter(scene => scene.name === name);
    requireValid(found.length === 1);
    return scenes.indexOf(found[0]);
  };
  const current = locate(obs.current_scene);
  const program = locate(obs.current_program_scene);
  const roles = new Map();
  const definitions = [];
  let otherSpout = 0;
  let otherLocalStage = 0;
  for (const source of sources) {
    const settings = source.settings;
    let role, details;
    if (source.id === "spout_capture") {
      const sender = settings.spoutsenders;
      if (sender === "RiggingLab-Stage-remie-phase3") details = { explicit: "trial" };
      else if (sender === "RiggingLab-Stage-tracking-default") details = { explicit: "normal" };
      else { otherSpout++; continue; }
      role = "spout";
      details.compositeMode = number(settings.compositemode);
    } else if (source.id === "browser_source" && !settings.is_local_file && URL.canParse(settings.url)) {
      const url = new URL(settings.url);
      if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) continue;
      const slot = targets.findIndex(t => t.port === Number(url.port));
      if (slot < 0) {
        if (url.pathname === "/stage") otherLocalStage++;
        continue;
      }
      role = slot === 0 ? "trackingBrowser" : "autonomousBrowser";
      details = compare(settings.url, targets[slot]);
    } else continue;
    roles.set(source, role);
    requireValid(source.filters === undefined || Array.isArray(source.filters));
    definitions.push({ role, ...details, enabled: source.enabled === true, filters: source.filters?.length ?? 0 });
  }
  const rows = scenes.map((scene, i) => {
    const row = { sceneOrder: i + 1, current: i === current, program: i === program, nested: 0, items: [] };
    let budget = 10000;
    function visit(parent, visible, chain) {
      requireValid(!chain.includes(parent) && Array.isArray(parent.settings.items));
      for (const item of parent.settings.items) {
        if (item.group_item_backup === true) continue;
        const source = index.get(item.source_uuid);
        requireValid(--budget >= 0 && source && typeof item.visible === "boolean");
        const shown = visible && item.visible;
        if (["scene", "group"].includes(source.id)) {
          row.nested++;
          visit(source, shown, [...chain, parent]);
        } else if (roles.has(source)) {
          row.items.push({ role: roles.get(source), visible: shown, depth: chain.length, ...placement(item) });
        }
      }
    }
    visit(scene, true, []);
    return row;
  });
  const overlap = { both: 0, browserOnly: 0, spoutOnly: 0, neither: 0, duplicateScenes: 0 };
  for (const row of rows) {
    const visible = row.items.filter(it => it.visible).map(it => it.role);
    const browser = visible.includes("trackingBrowser");
    const spout = visible.includes("spout");
    overlap[spout ? (browser ? "both" : "spoutOnly") : (browser ? "browserOnly" : "neither")]++;
    if (visible.length !== new Set(visible).size) overlap.duplicateScenes++;
  }
  return {
    savedOnly: true, canvas: [number(obs.resolution?.x), number(obs.resolution?.y)],
    defaultPorts: targets[0].port === 17308 && targets[1].port === 17309 && channel.port === 17310,
    cockpit: compare(player.cockpit, channel),
    separateCredentials: new Set([...targets, channel].map(t => t.secret)).size === 3,
    definitions, otherSpout, otherLocalStage, overlap, rows
  };
}

function read(path) {
  return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
}
const json = path => JSON.parse(read(path));
export function output(path, kind, readSetting = json) {
  try {
    const setting = readSetting(join(path, "outputs", kind + ".json"));
    requireValid(setting.version === 1 && typeof setting.enabled === "boolean");
    return setting.enabled ? "saved-on" : "saved-off";
  } catch (error) {
    if (error.code === "ENOENT") return kind === "browser" ? "default-on" : "default-off";
    throw error;
  }
}

function inspect() {
  const obs = join(process.env.APPDATA, "obs-studio");
  const selected = selection(read(join(obs, "user.ini")), read(join(obs, "global.ini")));
  const collection = json(join(obs, "basic", "scenes", selected.file));
  requireValid(selected.matches(collection.name));
  const slots = join(process.env.APPDATA, "@private-2d-rigging-lab", "runtime-player", "slots");
  const player = {};
  const outputs = {};
  for (const role of ["tracking", "autonomous"]) {
    const slot = join(slots, role + "-default");
    player[role] = json(join(slot, "browser-source", "browser-source-config.json"));
    outputs[role] = { browser: output(slot, "browser"), spout2: output(slot, "spout2") };
  }
  player.channel = json(join(slots, "autonomous-default", "channel", "channel-config.json"));
  player.cockpit = json(new URL("../../../apps/soul/agent/cockpit-settings.local.json", import.meta.url)).lastChannelUrl;
  // The installed legacy Player may not honor these newer output flags.
  return { selectionAgrees: true, studio: selected.studio, candidateOutputSettings: outputs,
    ...inventory(collection, player) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(inspect()));
  } catch {
    console.error("Saved inventory unavailable or ambiguous. No connection attempted.");
    process.exitCode = 1;
  }
}
