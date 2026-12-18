// Read-only replay. No Player, Chromium, helper or GPU.
import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { validateSender } from "../receiver/check.mjs";
import { verifyImages } from "./evidence.mjs";

const [run, ...extra] = process.argv.slice(2);
assert(!extra.length && /^w3-[A-Za-z0-9_-]+$/.test(run));
const folder = resolve(import.meta.dirname, "../../stage/local", run);
assert.equal(realpathSync(folder), folder);
const log = readFileSync(join(folder, "events.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
const event = key => {
  const matches = log.filter(row => row.event === key);
  assert.equal(matches.length, 1, key);
  return matches[0];
};
assert.equal(event("prepare").mode, "--outputs");
assert.equal(log.at(-1).event, "complete");
event("player-exit");
const { name } = event("player-ready");
validateSender(name);
const { receiver, size } = event("outputs-begin");
assert.match(receiver, /^run-[A-Za-z0-9_-]+$/);
const directory = resolve(import.meta.dirname, "../receiver/local", receiver);
assert.equal(realpathSync(directory), directory);
const { browser, differences } = verifyImages(directory, name, size);
const verified = event("outputs-verified");
assert.equal(verified.receiver, receiver);
assert.equal(verified.navigations, 1);
assert.deepEqual(verified.differences, differences);
assert.deepEqual(log.filter(row => row.event === "selected").map(row => row.kind), ["2d", "3d", "2d"]);
const images = log.filter(row => row.event === "browser-image");
assert.deepEqual(images.map(row => row.label), ["before", "switch", "new", "reload", "reconnect", "returned"]);
for (const { label, ws, utc, elapsedMs, event: _, ...stats } of images) {
  assert.deepEqual(stats, browser[label]);
  assert.equal(ws.invalid, 0);
  if (["new", "reload", "reconnect"].includes(label)) {
    assert.equal(ws.loaded, 0);
    assert.equal(ws.emptyResync, label === "reconnect" ? 2 : 1);
    assert.equal(ws.closed, ws.emptyResync - 1);
  } else {
    assert.equal(ws.opened, 1);
    assert.equal(ws.closed, 0);
    if (label !== "before") assert(ws.empty > 0);
    assert(ws.loaded >= (label === "returned" ? 2 : 1));
  }
}
console.log({ run, receiver, size, differences, transparent: browser.switch.transparent });
