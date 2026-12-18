import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { base, browserFile, channelFile, check, inputs as phase4, permitted, regular, roles }
  from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { launchOptions as phase4Options } from "../../player-stage-phase4/verify/runtime/run.mjs";

export const root = resolve(base, "../Phase5/runtime");
export const baselinePins = [
  "239d53a8-26f8-406c-b5e6-018f2ab05546", "7df312b5d79add69e15e97b6cf33150bf50fd670070297feda5fab519ae41833",
  "8abf9efe-cfa3-49eb-b2ea-d90dd3569041", "b5ad286a45e6cb00decb880f5969c7882b290888cea82df56533583420c0a603"
];
// Phase 4 W0-A's verified offline backup also has earlier Browser and Channel ports.
const requiredExclusions = [17308, 17309, 17310, 49983, 13127, 13128];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function inputs(args) {
  const [mode, inspection, manifest, source, data, deny] = args;
  const firstOnly = args.length === 7 && args[6] === "--first-only" && mode === "--replay";
  const standard = args.length === 7 && args[6] === "--standard-senders" && mode === "--obs";
  check((args.length === 6 || firstOnly || standard) && ["--run", "--minimized", "--obs", "--replay", "--legacy-replay"].includes(mode));
  const baseline = mode === "--legacy-replay";
  const pinned = phase4(["--run", inspection, manifest, source, data]);
  check(source === baselinePins[2] && data === baselinePins[3]);
  check(baseline ? inspection === baselinePins[0] && manifest === baselinePins[1]
    : inspection !== baselinePins[0] && manifest !== baselinePins[1]);
  check(/^--exclude=[1-9]\d{0,4}(,[1-9]\d{0,4})*$/.test(deny));
  const excluded = deny.slice("--exclude=".length).split(",").map(Number);
  check(requiredExclusions.every(port => excluded.includes(port)) && excluded.every(port => port <= 65535));
  return { mode, baseline, replay: mode === "--replay" || baseline, firstOnly, standard,
    inspection, manifest, pinned, excluded };
}

function fresh(dir, name) {
  const path = join(regular(dir, true), name);
  mkdirSync(path);
  return regular(path, true);
}

export function createRun() {
  for (const path of [dirname(root), root]) {
    if (!lstatSync(path, { throwIfNoEntry: false })) fresh(dirname(path), basename(path));
    regular(path, true);
  }
  return fresh(root, randomUUID());
}

export function scope(slot, dir) {
  check(slot.startsWith("test-") && uuid.test(slot.slice(5)) &&
    dirname(dirname(dir)) === root && uuid.test(basename(dirname(dir))) &&
    ["first", "restart"].includes(basename(dir)));
  regular(dir, true);
  return { name: "RiggingLab-Stage-" + slot, restart: basename(dir) === "restart" };
}

export function validateNetwork({ endpoints, receivePort, excluded }) {
  const ports = [receivePort, ...endpoints.map(entry => entry.preferredPort)];
  check(requiredExclusions.every(port => excluded.includes(port)) && ports.length === 4 &&
    new Set(ports).size === 4 && ports.every(port =>
      Number.isInteger(port) && port >= 51000 && port <= 65535 && !excluded.includes(port)));
  check(new Set(endpoints.map(entry => entry.token)).size === 3 &&
    endpoints.every(({ token, schemaVersion }, i) => /^[A-Za-z0-9_-]{43}$/.test(token) &&
      schemaVersion === "runtime-player-" + (i === 2 ? "control-channel" : "browser-source") + "-config-v1"));
}

// Never inspect the normal profile. W4 supplies the exclusion list from the prior inventory.
export function network(excluded) {
  const used = new Set(excluded);
  const allocate = () => {
    check(used.size < 65536 - 51000);
    let port;
    do { port = randomInt(51000, 65536); } while (used.has(port));
    used.add(port);
    return port;
  };
  const endpoints = ["browser-source", "browser-source", "control-channel"].map(kind => ({
    schemaVersion: "runtime-player-" + kind + "-config-v1", updatedAtIso: new Date().toISOString(),
    preferredPort: allocate(), token: randomBytes(32).toString("base64url")
  }));
  const result = { endpoints, receivePort: allocate(), excluded };
  validateNetwork(result);
  return result;
}

export async function probe(net) {
  validateNetwork(net);
  for (const { preferredPort } of net.endpoints) {
    const server = createServer(socket => socket.destroy());
    server.listen({ host: "127.0.0.1", port: preferredPort, exclusive: true });
    await once(server, "listening");
    await new Promise(done => server.close(done));
  }
  const udp = createSocket("udp4");
  try {
    udp.bind({ address: "0.0.0.0", port: net.receivePort, exclusive: true });
    await once(udp, "listening");
  } finally { udp.close(); }
}

export function preferences(receivePort) {
  return { autoReceive: false, motionMirror: true, receivePort, iphoneHost: "" };
}

function overrides({ endpoints, receivePort, slots }) {
  return new Map(roles.flatMap((role, i) => {
    const prefix = "slots/" + slots[role] + "/";
    return [
      [prefix + browserFile, endpoints[i]],
      [prefix + "input-preferences.json", { version: 1, ...preferences(receivePort) }],
      [prefix + "channel/auto-open.json", { version: 1, enabled: i === 1 }],
      ...(i === 1 ? [[prefix + channelFile, endpoints[2]]] : [])
    ];
  }));
}

export function prepare(run, entries, net) {
  check(dirname(run) === root && uuid.test(basename(run)));
  validateNetwork(net);
  const data = fresh(run, "data");
  const slots = { trackingHost: "test-" + randomUUID(), autonomousHost: "test-" + randomUUID() };
  check(slots.trackingHost !== slots.autonomousHost);
  const initial = new Map();
  const install = (name, bytes) => {
    const path = join(data, name);
    mkdirSync(dirname(path), { recursive: true });
    regular(dirname(path), true);
    writeFileSync(path, bytes, { flag: "wx" });
    initial.set(name, bytes);
  };
  for (const [name, bytes] of entries) {
    check(permitted(name));
    install(name.replace(/^slots\/tracking-default\//, "slots/" + slots.trackingHost + "/")
      .replace(/^slots\/autonomous-default\//, "slots/" + slots.autonomousHost + "/"), bytes);
  }
  const ctx = { ...net, run, data, slots, initial };
  for (const [name, value] of overrides(ctx)) install(name, Buffer.from(JSON.stringify(value)));
  return ctx;
}

export function checkIsolation(ctx) {
  validateNetwork(ctx);
  check(ctx.data === join(ctx.run, "data") && dirname(ctx.run) === root && uuid.test(basename(ctx.run)));
  for (const [name, value] of overrides(ctx)) {
    const bytes = readFileSync(regular(join(ctx.data, name)));
    check(bytes.equals(ctx.initial.get(name)) && same(JSON.parse(bytes), value));
  }
}

export function launchOptions(ctx, role) {
  scope(ctx.slots[role], ctx.dir);
  check(dirname(ctx.dir) === ctx.run);
  checkIsolation(ctx);
  const options = phase4Options(ctx, role);
  // The production StageSpout.dll has no StageEnableTiming export.
  // OBS compares images only, so do not request isolated Unity timing.
  if (ctx.standard && ctx.mode === "--obs") delete options.env.STAGE_TEST_FRAME_TIMES;
  if (ctx.mode !== "--run") options.args = options.args.filter(flag =>
    !["--disable-renderer-backgrounding", "--disable-background-timer-throttling"].includes(flag));
  return options;
}
