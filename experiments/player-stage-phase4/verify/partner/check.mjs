import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify, isDeepStrictEqual as same } from "node:util";
import { ensure } from "../observe/common.mjs";
import { inventory, output, selection } from "../saved.mjs";

const filed = path => {
  ensure(realpathSync.native(path) === path, "Indirect settings path");
  return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
};
const json = path => JSON.parse(filed(path));

export function args(argv) {
  const [mode, value] = argv;
  ensure(argv.length === 2 && ["--single", "--switch"].includes(mode) &&
    /^[1-9][0-9]{0,9}$/.test(value) && Number(value) <= 0x7fffffff, "Invalid partner arguments");
  return { single: mode === "--single", pid: Number(value) };
}

export function validate(saved, pid) {
  const { lock, model, selected, browser, channel, obs, outputs } = saved;
  ensure(lock.pid === pid && lock.role === "autonomousHost" && Number.isFinite(Date.parse(lock.acquiredAtIso)),
    "Wrong slot owner");
  ensure(selected.migration.state === "complete" && selected.selectedModelId === model.modelId &&
    model.kind === "2d" && typeof model.packageId === "string" && model.packageId &&
    selected.framing[model.modelId]?.coordinateSpace === "stage-frame-center-v2", "Wrong selection");
  ensure(["saved-on", "default-on"].includes(outputs.browser) &&
    ["saved-off", "default-off"].includes(outputs.spout), "Unexpected outputs");
  const matches = obs.definitions.filter(item => item.role === "autonomousBrowser");
  ensure(obs.defaultPorts && obs.separateCredentials && obs.cockpit.matches &&
    matches.length === 1 && matches[0].matches && matches[0].enabled && !matches[0].filters,
  "Saved receivers do not match");
  ensure(browser.preferredPort === 17309 && channel.preferredPort === 17310 &&
    [browser, channel].every(c => typeof c.token === "string" && /^[A-Za-z0-9_-]{24,128}$/.test(c.token)) &&
    browser.token !== channel.token, "Unexpected saved endpoints");
}

// No endpoint comes from the CLI or from an OBS URL. Compare saved targets in
// memory before constructing the two loopback addresses from the slot itself.
export function readSaved(pid) {
  const root = join(process.env.APPDATA, "@private-2d-rigging-lab/runtime-player");
  const slot = join(root, "slots/autonomous-default");
  const browser = json(join(slot, "browser-source/browser-source-config.json"));
  const channel = json(join(slot, "channel/channel-config.json"));
  const obs = join(process.env.APPDATA, "obs-studio");
  const scene = selection(filed(join(obs, "user.ini")), filed(join(obs, "global.ini")));
  const collection = json(join(obs, "basic/scenes", scene.file));
  ensure(scene.matches(collection.name), "Ambiguous OBS collection");
  const settings = inventory(collection, { autonomous: browser, channel,
    tracking: json(join(root, "slots/tracking-default/browser-source/browser-source-config.json")),
    cockpit: json(resolve(import.meta.dirname, "../../../../apps/soul/agent/cockpit-settings.local.json")).lastChannelUrl
  });
  const selected = json(join(slot, "stage-selection/runtime-player.json"));
  const registry = json(join(root, "character-registry.json"));
  const owners = registry.characters.filter(c => c.name === "チャッピー");
  const models = registry.models.filter(m => m.modelId === selected.selectedModelId);
  ensure(registry.version === 2 && owners.length === 1 && models.length === 1 &&
    models[0].characterId === owners[0].characterId, "Unexpected partner registration");
  const saved = { lock: json(join(slot, "slot.lock")), browser, channel, selected, model: models[0], obs: settings,
    outputs: { browser: output(slot, "browser", json), spout: output(slot, "spout2", json) } };
  validate(saved, pid);
  return saved;
}

const retryHttp = Symbol("retry closing HTTP");
const tcp = state => Number.isInteger(state) && state >= 1 && state <= 12 ? state : 0;

export function peers({ created, clients }, origin, stage, chromium, runner, report = () => {}, previous = new Map()) {
  report("creation");
  ensure(typeof created === "string" && /^\d+$/.test(created) && (!origin || origin === created),
    "Player process changed");
  report("tcp");
  ensure(Array.isArray(clients) && ["idle", "channel", "live", "closing"].includes(stage), "Invalid snapshot");
  // Only the native Stage GET and the WebSocket can belong to Chromium.
  // Keep their paired local ports and PIDs in memory only. Never restore a
  // disappeared pair or accept a closing pair as an established one again.
  const current = new Map();
  let transient, established = 0;
  for (const c of clients) {
    const owner = c.pid === runner ? 1 : chromium.has(c.pid) ? 2 : 0;
    const state = tcp(c.state), peerState = tcp(c.peerState);
    const row = { endpoint: c.browser === true ? 1 : c.browser === false ? 2 : 0, owner, state, peerState };
    report("tcp", row);
    ensure(row.endpoint && owner && (c.browser || owner === 1), "Foreign TCP client");
    if (owner === 2) {
      ensure(stage === "live" && Number.isInteger(c.port) && c.port > 0 && c.port <= 65535 &&
        !current.has(c.port) && current.size < 2, "Unexpected Chromium connection");
      const existing = previous.get(c.port);
      ensure(!previous.size || existing?.pid === c.pid, "Chromium connection changed");
      const open = state === 5 && peerState === 5;
      if (open) {
        ensure(!existing || existing.open, "Chromium connection reappeared");
        established++;
      } else ensure(existing && state === 7 && peerState === 8, "Unexpected Chromium closing state");
      current.set(c.port, { pid: c.pid, open });
      continue;
    }
    if (state === 5 && peerState === 5) continue;
    ensure(c.browser && owner === 1 && ["live", "closing"].includes(stage) &&
      state >= 5 && state <= 10 && peerState >= 5 && peerState <= 10, "Unexpected TCP state");
    transient = row;
  }
  const web = clients.filter(c => c.browser === true), channel = clients.filter(c => c.browser === false);
  report("control", { web: web.length, control: channel.length });
  if (stage === "closing") {
    ensure(channel.length <= 1 && clients.every(c => typeof c.browser === "boolean" && c.pid === runner),
      "Foreign client during shutdown");
    if (transient) {
      report("http-close", transient);
      return retryHttp;
    }
    return clients.length === 0;
  }
  ensure(web.length + channel.length === clients.length &&
    channel.length === (stage === "idle" ? 0 : 1) && channel.every(c => c.pid === runner),
  "Unexpected control client");
  // Playwright may keep HTTP sockets for the intercepted static asset requests.
  // The Browser Source WebSocket itself must belong to the dedicated Chromium.
  report("browser", { web: web.length, control: channel.length, established, finishing: current.size - established });
  if (stage === "live") {
    ensure(established >= 1, "Missing established Chromium connection");
    previous.clear();
    for (const [port, socket] of current) previous.set(port, socket);
  } else ensure(!web.length, "Browser already in use");
  if (transient) {
    report("http-close", transient);
    return retryHttp;
  }
}

async function queryOwner(pid, saved, timeout) {
  const { stdout, stderr } = await promisify(execFile)("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "owner.ps1"),
    "-PlayerId", String(pid), "-BrowserPort", String(saved.browser.preferredPort),
    "-ControlPort", String(saved.channel.preferredPort)
  ], { windowsHide: true, timeout, maxBuffer: 16384 });
  ensure(!stderr.trim(), "Owner query failed");
  return JSON.parse(stdout);
}

export function ownership(pid, saved, chromium, report = () => {},
  { read = readSaved, query = queryOwner, now = () => performance.now(), pause = delay } = {}) {
  let origin;
  const previous = new Map();
  return async stage => {
    let deadline, retries = 0;
    const mark = (name, info) => report(name, { retries, ...info });
    for (;;) {
      mark("settings-read");
      const current = read(pid);
      if (!same(current, saved)) {
        const fields = ["lock", "browser", "channel", "selected", "model", "obs", "outputs"];
        mark("settings-match", { field: 1 + fields.findIndex(k => !same(current[k], saved[k])) });
        throw Error("Normal settings changed");
      }
      mark("cim");
      const timeout = deadline === undefined ? 15000 : Math.floor(deadline - now());
      if (timeout <= 0) {
        mark("http-timeout");
        throw Error("HTTP still closing");
      }
      let snapshot;
      try { snapshot = await query(pid, saved, timeout); }
      catch (error) {
        const match = /^owner-([1-9]|1[0-2])-([0-2])-([0-9]|1[0-2])$/.exec(error?.stderr?.trim());
        if (match) {
          const [code, endpoint, state] = match.slice(1).map(Number);
          mark(code < 8 ? "process" : code === 9 ? "listener" : "tcp-query", { code, endpoint, state });
        } else mark("cim", { timedOut: !!error?.killed });
        throw Error("Owner query failed");
      }
      const released = peers(snapshot, origin, stage, chromium, process.pid, mark, previous);
      origin ??= snapshot.created;
      if (deadline !== undefined && now() >= deadline) {
        mark("http-timeout");
        throw Error("HTTP still closing");
      }
      if (released !== retryHttp) return released;
      deadline ??= now() + 5000;
      retries++;
      await pause(Math.min(150, Math.max(0, deadline - now())));
    }
  };
}

export function allowedHttp(address, method, stage) {
  const url = new URL(address);
  if (url.origin !== stage.origin || url.username || url.password || url.hash) return false;
  if (method === "GET" && /^\/browser-source-assets\/[a-zA-Z0-9_.-]+\.(?:js|css)$/.test(url.pathname)) {
    return !url.search || url.search === stage.search;
  }
  if (url.search !== stage.search) return false;
  if (method === "POST") return url.pathname === "/browser-source/client-diagnostics";
  return method === "GET" && ["/stage", "/runtime-export/status"].includes(url.pathname);
}

export function renderer(snapshot, previous) {
  const { active, opens, closes, errors, frames, cleared, renders, time } = snapshot;
  ensure(active && opens === 1 && !closes && !errors && !cleared &&
    Number.isSafeInteger(renders) && renders > 0 && Number.isSafeInteger(frames) && frames > 0,
  "Interrupted Browser");
  if (!previous) return;
  ensure(renders > previous.renders && frames > previous.frames && time > previous.time, "Stationary Browser");
  return { durationMs: time - previous.time, liveFrames: frames - previous.frames,
    renders: renders - previous.renders, renderFps: (renders - previous.renders) * 1000 / (time - previous.time),
    maxArrivalGapMs: Math.max(snapshot.largestGapMs, time - snapshot.last),
    maxRenderReportGapMs: Math.max(snapshot.largestRenderReportGapMs, time - snapshot.lastAdvance) };
}
