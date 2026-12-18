// node experiments/player-stage-phase3/stage/w4-dual.mjs --copy-chappy  (once)
// node experiments/player-stage-phase3/stage/w4-dual.mjs player-XXXXXX  (CPU only)
// Append --run only with the exclusive GPU slot.
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { basename, join } from "node:path";
import { json, verifyPackage, withPlayer } from "./w3-player.mjs";
import { choose, displayed, register } from "./w4-dual-common.mjs";
import { checkSpace, copyChappy, local, prepareRole } from "./w4-dual-fixtures.mjs";
import { combinations, inspect, isolatedHelper, partnerFeed, setOutputs, size } from "./w4-dual-output.mjs";

const [build, mode = "--prepare", ...extra] = process.argv.slice(2);
assert(extra.length === 0 && ["--prepare", "--run"].includes(mode));
if (build === "--copy-chappy") {
  assert.equal(mode, "--prepare");
  copyChappy();
  process.exit(0);
}
assert.match(build, /^player-[a-zA-Z0-9]{6}$/);
checkSpace();
const dir = mkdtempSync(join(local, "w4-dual-"));
const start = performance.now();
function record(event, data = {}) {
  const line = JSON.stringify({ event, elapsedMs: Math.round(performance.now() - start),
    utc: new Date().toISOString(), ...data });
  appendFileSync(join(dir, "events.jsonl"), line + "\n");
  console.log(line);
}

// The two real Control windows have overlapping lifetimes. Release each callback
// separately and wait for withPlayer's child/lock checks before starting a successor.
async function open(config) {
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  const done = withPlayer(config, session => {
    ready.resolve(session);
    return release.promise;
  });
  const session = await Promise.race([ready.promise, done]);
  return { ...session, async close() { release.resolve(); await done; } };
}

async function run(host, partner) {
  const { startMonitor } = await import("../frame/w4/monitor.mjs");
  const { openBrowser } = await import("../frame/w4/browser.mjs");
  const { verifyRun } = await import("../frame/w4/recheck.mjs");
  const monitors = {};
  async function monitor(session, key) {
    const stream = await startMonitor({ name: session.name, ...size, record: session.record });
    monitors[key] = stream;
    record("monitor", { key, directory: basename(stream.directory), name: session.name });
    return stream;
  }
  let main, side, tab, feed;
  try {
    await inspect(host, false);
    await inspect(partner, false);
    main = await open(host);
    const two = await register(main, "2d");
    const view = await choose(main.control, two);
    const three = await register(main, "3d", two.characterId);
    await combinations(main, two, three);
    await setOutputs(main, true, true);
    side = await open(partner);
    assert.notEqual(main.pid, side.pid);
    const chappy = await register(side, "2d");
    const sideView = await choose(side.control, chappy);
    await setOutputs(side, true, true);
    feed = await partnerFeed(side);
    const live = await monitor(main, "host");
    const neighbour = await monitor(side, "partner");
    tab = await openBrowser({ ...main, directory: live.directory });
    async function observePartner(label) {
      await feed.check(label);
      assert.deepEqual(await displayed(side.control, chappy), sideView);
      await neighbour.capture(label);
    }
    async function observe(label) {
      const empty = label === "unity";
      await setOutputs(main, true, true, { preserved: true });
      await live.capture(label);
      await tab.capture(label, { empty, reconnect: empty });
      await observePartner("partner-" + label);
      await main.capture(label);
    }
    await observe("before");
    await side.capture("partner");
    await choose(main.control, three, () => live.mark("switch3d"));
    await observe("unity");
    assert.deepEqual(await choose(main.control, two, () => live.mark("switch2d")), view);
    await observe("returned");
    await tab.stop();
    tab = null;
    await setOutputs(main, false, true);
    await main.close();
    main = null;
    await live.expectAbsent("host-off");
    await live.stop();
    await inspect(host, false);
    await observePartner("partner-after-host");
    await side.capture("after-host");
    main = await open({ ...host, restoreSpout2: true });
    assert.deepEqual(await displayed(main.control, two), view);
    await setOutputs(main, false, true, { preserved: true });
    const resumed = await monitor(main, "restarted");
    await resumed.capture("restarted");
    await feed.check("host-restarted");
    feed.close();
    feed = null;
    await side.close();
    side = null;
    await neighbour.expectAbsent("partner-off");
    await neighbour.stop();
    await inspect(partner, false);
    assert.deepEqual(await displayed(main.control, two), view);
    await setOutputs(main, false, true, { preserved: true });
    await resumed.capture("after-partner");
    await main.capture("after-partner");
    await main.close();
    main = null;
    await resumed.expectAbsent("restarted-off");
    await resumed.stop();
    await inspect(host, false);
    const paths = Object.fromEntries(Object.entries(monitors).map(([key, value]) => [key, value.directory]));
    record("verified-images", { result: await verifyRun(paths) });
  } finally {
    feed?.close();
    const cleaned = await Promise.allSettled([
      tab?.stop(), main?.close(), side?.close(), ...Object.values(monitors).map(item => item.stop())
    ]);
    const failed = cleaned.filter(item => item.status === "rejected");
    const senders = await Promise.allSettled([inspect(host, false), inspect(partner, false)]);
    const leftovers = senders.filter(item => item.status === "rejected");
    record("cleanup", { failures: failed.length, senderFailures: leftovers.length });
    assert.equal(failed.length, 0, "Incomplete dual session shutdown");
    assert.equal(leftovers.length, 0, "Sender release unconfirmed");
  }
}

try {
  record("prepare", { build, mode, dir });
  const appDir = await verifyPackage(build, dir, false);
  record("verified", { ...json(join(local, build, "manifest.json")).sha256, generation: isolatedHelper(appDir).generation });
  function prepare(role) {
    const path = join(dir, role);
    mkdirSync(path);
    return prepareRole({ dir: path, role, record, appDir });
  }
  const host = prepare("trackingHost");
  const partner = prepare("autonomousHost");
  assert.notEqual(host.name, partner.name);
  assert.notEqual(host.profile, partner.profile);
  if (mode === "--run") await run(host, partner);
  record("complete");
} catch (error) {
  record("failed", { code: error.code ?? error.name });
  throw error;
}
