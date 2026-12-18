// Read-only replay. No Player, Chromium, Spout or GPU access.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { checkBrowser, checkDirectory, local, read, references, rows } from "./check.mjs";
import { checkHost, checkPartner, inspectMonitor } from "./check-monitor.mjs";

export function verifyRun({ host, partner, restarted }) {
  function monitor(role, directory) {
    checkDirectory(directory);
    return inspectMonitor(role, rows(directory, "monitor.jsonl"),
      read(directory, "polls.csv").toString("utf8"), file => read(directory, file));
  }
  const main = monitor("host", host);
  const side = monitor("partner", partner);
  const again = monitor("restarted", restarted);
  assert.notEqual(main.name, side.name);
  assert.equal(again.name, main.name);
  assert.equal(main.hz, side.hz);
  assert.equal(main.hz, again.hz);
  const browser = rows(host, "browser.jsonl");
  const h = main.labels, p = side.labels, r = again.labels;
  const timeline = [
    h.before, browser[0], p["partner-before"], h.switch3d,
    h.unity, ...browser.slice(1, 5), p["partner-unity"], h.switch2d,
    h.returned, browser[5], p["partner-returned"], h["host-off"], p["partner-after-host"],
    r.restarted, p["partner-off"], r["after-partner"], r["restarted-off"]
  ];
  for (let i = 1; i < timeline.length; i++) {
    assert(timeline[i].utcMs > timeline[i - 1].utcMs, "Unexpected capture order at " + timeline[i].label);
  }
  const refs = references();
  return {
    host: checkHost(main, refs),
    partner: checkPartner(side, refs),
    restarted: checkHost(again, refs, true),
    browser: checkBrowser(browser, main.name, file => read(host, file), refs)
  };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [host, partner, restarted, ...extra] = process.argv.slice(2);
  assert.equal(extra.length, 0);
  for (const run of [host, partner, restarted]) assert.match(run, /^run-[a-zA-Z0-9_-]+$/);
  console.log(JSON.stringify(verifyRun({
    host: join(local, host), partner: join(local, partner), restarted: join(local, restarted)
  }), null, 2));
}
