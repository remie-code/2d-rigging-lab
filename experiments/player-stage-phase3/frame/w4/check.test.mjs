import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { encodePng } from "../receiver/check.mjs";
import { createReceiver } from "../receiver/receiver.mjs";
import { browserPixels } from "../w3/evidence.mjs";
import { checkBrowser, sample } from "./check.mjs";
import { checkHost, checkPartner, inspectMonitor, transition } from "./check-monitor.mjs";

const size = { width: 3, height: 1 };
const name = "RiggingLab-Stage-test-00000000-0000-4000-8000-000000000000";
const subject = rgb => Buffer.from([0, 0, 0, 0, ...rgb, 125, ...rgb, 255]);
const refs = { twoD: subject([255, 0, 0]), unity: subject([0, 255, 0]) };
const partner = subject([0, 0, 255]);
const moving = subject([0, 12, 255]);

test("packaged helper selection is restricted to the W4 test build tree", () => {
  const other = resolve(import.meta.dirname, "player-abcdef/win-unpacked/resources/spout2/spout2-sender.exe");
  assert.throws(() => createReceiver({ name, generation: "w3", helperPath: other }), /Unexpected packaged/);
  for (const generation of ["w4", "w4b", "w4c"]) {
    assert.throws(() => createReceiver({ name, generation, helperPath: other }), /strictly equal/);
  }
});

test("sample centres use the full width and a top-down row order", () => {
  const bytes = Buffer.alloc(32 * 48 * 4);
  bytes.writeUInt32LE(123, (32 + 1) * 4);
  bytes.writeUInt32LE(456, bytes.length - 4);
  const grid = sample(bytes, { width: 32, height: 48 });
  assert.equal(grid.readUInt32LE(), 123);
  assert.equal(grid.readUInt32LE(grid.length - 4), 456);
});

function fixture() {
  const files = new Map();
  const log = [];
  const lines = ["qpcTicks,qpcFrequency,connection,frame"];
  function event(tick, type, label, connection = 1) {
    const row = { name, ...size, type, label, connection, utcMs: 1000 + tick, elapsedMs: tick,
      qpcFrequency: 1000, qpcTicks: tick };
    log.push(row);
    return row;
  }
  function poll(tick, connection) { lines.push([tick, 1000, connection, 0].join(",")); }
  function frame(tick, label, data, connection = 1) {
    const previous = log.findLast(row => row.type === "frame");
    const row = event(tick, "frame", label, connection);
    const hex = sample(data, size).toString("hex");
    Object.assign(row, { frame: 0, dxgiFormat: 28, sample: hex, zero: /^0+$/.test(hex),
      changed: connection !== previous?.connection || previous.sample !== hex, file: "image-" + tick + ".rgba" });
    poll(tick, connection);
    files.set(row.file, data);
    return row;
  }
  function absent(tick, connection, lastSeenMs, label) {
    event(tick, "absent", label, connection).lastSeenMs = lastSeenMs;
  }
  event(1, "ready", undefined, 0);
  const inspect = role => inspectMonitor(role, log, lines.join("\r\n"), file => files.get(file), size);
  return { event, poll, frame, absent, inspect, files, log, lines };
}

function hostFixture() {
  const f = fixture();
  f.frame(10, "before", refs.twoD);
  f.event(20, "mark", "switch3d");
  f.poll(27, 1);
  f.absent(30, 1, 27);
  f.frame(35, undefined, Buffer.alloc(12), 2);
  f.frame(50, "unity", refs.unity, 2);
  f.event(55, "mark", "switch2d", 2);
  f.absent(60, 2, 50);
  f.frame(62, "returned", refs.twoD, 3);
  f.absent(70, 3, 62, "host-off");
  f.event(80, "stopped", undefined, 3);
  return f;
}

test("receiver gap uses the final poll even when an unchanged frame was not logged", () => {
  const m = hostFixture().inspect("host");
  const { switch3d, before, unity } = m.labels;
  assert.deepEqual(transition(m, switch3d, before, unity), {
    oldAfterMarkMs: 7, lastOldToFirstNewMs: 23, observedUnavailableMs: 20,
    markToFirstNewMs: 30, firstUnavailable: "absent"
  });
  m.polls.find(p => p.tick === 35).row.zero = false;
  assert.throws(() => transition(m, switch3d, before, unity));
});

test("reject missing final poll, wrong sender, wrong image, or mismatched dimensions", () => {
  for (const corrupt of [
    f => f.lines.splice(2, 1),
    f => f.log[1].name = name.slice(0, -1) + "1",
    f => f.files.set("image-10.rgba", refs.unity),
    f => f.log[1].height++
  ]) {
    const f = hostFixture();
    corrupt(f);
    assert.throws(() => f.inspect("host"));
  }
});

test("host checks the first image on a new connection as well as later labelled images", () => {
  const { labels, log, polls, hz } = hostFixture().inspect("host");
  function full(x, y, colour) {
    const bytes = Buffer.alloc(1080 * 1920 * 4);
    bytes.set([colour, 200, 240, 128], 4 * (1080 * y + x));
    bytes.set([colour, 100, 0, 255], 4 * (1080 * 40 + 33));
    return bytes;
  }
  const pictures = { twoD: full(360, 420, 255), unity: full(150, 840, 10) };
  const images = new Map();
  for (const row of log.filter(row => row.file && !row.zero)) {
    const data = row.label === "unity" ? pictures.unity : pictures.twoD;
    images.set(row.file, data);
    row.sample = sample(data).toString("hex");
  }
  const replay = () => checkHost({ labels, images, log, polls, hz }, pictures);
  const result = replay();
  assert.equal(result.stats.unity.reference.black.pixels, 0);
  assert.equal(result.stats.returned.reference.white.pixels, 0);
  assert.equal(result.stats.before.hair.aboveAlpha, 1);
  const first = log.find(row => row.zero);
  first.zero = false;
  first.sample = labels.before.sample;
  images.set(first.file, pictures.twoD);
  assert.throws(replay, /unexpected host image/);
});

function sideFixture(second) {
  const f = fixture();
  f.frame(10, "partner-before", partner);
  f.frame(20, "partner-unity", second);
  f.frame(30, "partner-returned", partner);
  f.frame(40, "partner-after-host", partner);
  f.absent(50, 1, 40, "partner-off");
  f.event(60, "stopped");
  return f.inspect("partner");
}

test("the partner must move, remain connected and never show a host frame", () => {
  const side = sideFixture(moving);
  assert.equal(checkPartner(side, refs, size).changes, 2);
  for (const wrong of [partner, refs.twoD, refs.unity, Buffer.alloc(12)]) {
    assert.throws(() => checkPartner(sideFixture(wrong), refs, size));
  }
  side.labels["partner-returned"].connection++;
  assert.throws(() => checkPartner(side, refs, size));
});

test("Browser stays empty through reload and reconnect, then recovers in the original tab", () => {
  const files = new Map();
  const log = ["before", "unity", "new", "reload", "reconnect", "returned"].map((label, i) => {
    const empty = i > 0 && i < 5;
    const resync = [0, 0, 1, 1, 2, 0][i];
    const png = encodePng(empty ? Buffer.alloc(12) : refs.twoD, size);
    files.set("browser-" + label + ".png", png);
    return { name, label, utcMs: i + 1, navigations: 1, errors: 0, sameAddress: true,
      pixels: browserPixels(png, size, empty),
      ws: { opened: resync || 1, closed: +(resync === 2), invalid: 0, emptyResync: resync,
        loaded: [1, 1, 0, 0, 0, 2][i], empty: i === 0 ? 0 : resync || 1 } };
  });
  const replay = () => checkBrowser(log, name, f => files.get(f), refs, size);
  assert.equal(replay().transparent, 3);
  log[4].ws.emptyResync--;
  assert.throws(replay);
  log[4].ws.emptyResync++;
  log[5].navigations++;
  assert.throws(replay);
  log[5].navigations--;
  files.set("browser-reload.png", files.get("browser-before.png"));
  assert.throws(replay, /visible pixels/);
});
