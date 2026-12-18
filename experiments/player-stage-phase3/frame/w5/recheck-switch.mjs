import assert from "node:assert/strict";
import { resolve } from "node:path";
import { analyzeFrame, digest } from "../receiver/check.mjs";
import { imageDifference } from "../w3/evidence.mjs";
import { read, rows, sample } from "../w4/check.mjs";
import { continuous, inspectMonitor, transition } from "../w4/check-monitor.mjs";

const hostSize = { width: 1080, height: 1280 }, partnerSize = { width: 1080, height: 1920 };

function monitor(role, { directory, name }, size) {
  const m = inspectMonitor(role, rows(directory, "monitor.jsonl"),
    String(read(directory, "polls.csv")), file => read(directory, file), size);
  assert.equal(m.name, name);
  return m;
}

export function verifySwitch(host, partner, wide) {
  const h = host.labels, p = partner.labels;
  assert.notEqual(host.name, partner.name);
  assert.equal(host.hz, partner.hz);
  const order = [h.before, p["partner-before"], h.switch3d, h.unity, p["partner-unity"],
    h.switch2d, h.returned, p["partner-returned"]];
  for (let i = 1; i < order.length; ++i) assert(order[i].qpcTicks > order[i - 1].qpcTicks);
  const before = host.images.get(h.before.file);
  const stats = {
    before: analyzeFrame(before, hostSize),
    unity: analyzeFrame(host.images.get(h.unity.file), hostSize, wide),
    returned: analyzeFrame(host.images.get(h.returned.file), hostSize, before)
  };
  assert.notEqual(h.before.sample, h.unity.sample);
  const expected = new Map([[h.before.connection, before], [h.unity.connection, wide], [h.returned.connection, before]]);
  const grids = [before, wide].map(data => sample(data, hostSize));
  const visible = new Set();
  for (const row of host.log) {
    if (row.type !== "frame") continue;
    if (row.zero) {
      assert(!visible.has(row.connection) && !row.label);
      continue;
    }
    const data = expected.get(row.connection);
    assert(data && grids[Number(data === wide)].toString("hex") === row.sample, "Unexpected host sample");
    if (row.file) assert(host.images.get(row.file).equals(data), "Unexpected full host image");
    visible.add(row.connection);
  }
  const first = p["partner-before"], last = p["partner-returned"];
  const maxPollGapMs = continuous(partner, first, last);
  const own = Buffer.from(first.sample, "hex");
  let changes = 0;
  for (const row of partner.log) {
    if (row.type !== "frame") continue;
    if (row.qpcTicks < first.qpcTicks && row.zero) continue;
    assert(!row.zero && row.connection === first.connection);
    const pixels = Buffer.from(row.sample, "hex");
    const hostDiff = Math.min(...grids.map(grid => imageDifference(pixels, grid)));
    assert(hostDiff > 0.05 && imageDifference(pixels, own) < hostDiff, "Unexpected partner image");
    if (row.file) analyzeFrame(partner.images.get(row.file), partnerSize);
    if (row.changed && first.qpcTicks < row.qpcTicks && row.qpcTicks <= last.qpcTicks) changes++;
  }
  assert(changes > 0);
  return { stats, partner: { maxPollGapMs, changes },
    switch3d: transition(host, h.switch3d, h.before, h.unity),
    switch2d: transition(host, h.switch2d, h.unity, h.returned) };
}

export function recheckSwitch({ host, partner }) {
  // W2 saved the independent sender PNG as well as the wide receiver texture.
  const wide = read(resolve(import.meta.dirname, "../receiver/local/run-fPggRh"), "shot-wide.rgba");
  assert.equal(digest(wide), "c56d351a3229137c15f5c4414bfebf2972ce54c8cd609a3f455eedf15ba4d534");
  return verifySwitch(monitor("wideHost", host, hostSize), monitor("widePartner", partner, partnerSize), wide);
}
