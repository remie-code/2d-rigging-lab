import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkFinalBuild } from "./live-check.mjs";
import { checkSnapshotWatch } from "./metrics-main.mjs";
import { electronLaunch, prepareStage } from "./stage-setup.mjs";
import { receive } from "./stage-probe.mjs";

assert(process.argv.length === 2 || (process.argv.length === 3 && ["--hidden", "--snapshot"].includes(process.argv[2])));
const snapshot = process.argv[2] === "--snapshot";
const prefix = snapshot ? "snapshot-" : "";
const browserMode = snapshot ? "none" : process.argv[2] === "--hidden" ? "hidden" : "offscreen";
const build = checkFinalBuild(join(import.meta.dirname, "../../apps/runtime-player"));
const config = prepareStage("autonomousHost");
assert.equal(config.role, "autonomousHost");
assert.deepEqual(checkFinalBuild(config.dir), build);
if (snapshot) {
  writeFileSync(join(config.dir, "snapshot-watch.json"), JSON.stringify(checkSnapshotWatch()), { flag: "wx" });
}
const launch = electronLaunch(config, "live-main.mjs");
const result = spawnSync(launch.exe, launch.args, {
  ...launch.options, env: { ...launch.options.env, LIVE_BROWSER_MODE: browserMode }, timeout: 270000
});
if (result.error) throw result.error;
assert.equal(result.status, 0);

const read = file => JSON.parse(readFileSync(join(config.dir, prefix + file + ".json")));
const live = read("live");
assert(!live.failure, live.failure);
assert.equal(live.browserMode, browserMode);
assert.deepEqual(live.build, build);
assert.deepEqual(live.exit.map(child => child.code), snapshot ? [0] : [0, 0]);
const metrics = read("metrics-summary");
assert.deepEqual(metrics.errors, []);
assert.equal(metrics.name, config.name);
assert.deepEqual(metrics.senders.map(row => row.pid), live.exit.map(child => child.pid));
assert.equal(metrics.reconnections, snapshot ? 0 : 1);
assert.deepEqual(metrics.senders.map(row => row.connections), snapshot ? [[1]] : [[1], [2]]);
const raw = read("metrics-raw");
if (snapshot) {
  assert.deepEqual(raw.snapshotWatch, read("watch"));
  assert.deepEqual(metrics.periods.map(p => p.label), ["spout2"]);
  assert.equal(live.clients.length, 0);
}
for (const [index, proof] of live.images.entries()) {
  for (const marker of proof.markers) {
    assert(raw.writes.some(write => write.marker === marker && write.generation === index + 1));
  }
}
for (const period of metrics.periods) {
  if (period.label === "browser" || period.label === "off") {
    assert.equal(period.writes, 0);
    assert.equal(period.arrivals, 0);
  } else {
    assert(period.observed > 0 && period.arrivals > 0);
  }
}
const released = await receive(config, prefix + "live-quit", true);
const report = {
  build, browserMode, clients: live.clients, released, exit: live.exit, images: live.images, metrics,
  samples: live.periods.map(({ label, summary }) => ({ label, ...summary })),
  ...(snapshot ? { snapshotWatch: raw.snapshotWatch } : {})
};
writeFileSync(join(config.dir, prefix + "live-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
