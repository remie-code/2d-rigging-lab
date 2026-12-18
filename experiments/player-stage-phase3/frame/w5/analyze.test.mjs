import assert from "node:assert/strict";
import test from "node:test";
import { analyze } from "./analyze.mjs";

const header = "qpcTicks,qpcFrequency,";
const frequency = 1000;
const window = { startTick: 1000, endTick: 2000, frequency };
const csv = (columns, rows) => [header + columns, ...rows].join("\r\n") + "\r\n";
const sender = ticks => csv("sequence,dropped", ticks.map((t, i) => [t, frequency, i + 1, 0]));
const polls = ticks => csv("connection,frame", ticks.map(t => [t, frequency, 1, 0]));
const render = ticks => csv("outputActive,pixelWidth,pixelHeight,previewVisible",
  ticks.map(t => [t, frequency, +(t >= 1000 && t < 2000), 1080, 1280, 0]));

function fixture() {
  return {
    window, width: 1080, height: 1280,
    senderCsv: sender([900, 1000, 1050, 1100, 1250, 1999, 2000, 2100]),
    // The SDK counter is zero even for new frames. No poll ever sees the 1050 send.
    pollsCsv: polls([950, 1000, 1010, 1105, 1106, 1110, 1260, 1999, 2000, 2100]),
    renderCsv: render([900, 1000, 1100, 1250, 1500, 1700, 1850, 2000, 2100])
  };
}

test("half-open counts use only the first acquisition of the latest completed send", () => {
  const result = analyze(fixture());
  assert.equal(result.connection, 1);
  assert.equal(result.sent.count, 5);
  assert.equal(result.sent.fps, 5);
  assert.equal(result.received.count, 4);
  assert.equal(result.received.fps, 4);
  assert.equal(result.rendered.count, 6);
  assert.equal(result.pollCount, 7);
  assert.equal(result.maxPollGapMs, 739);
  assert.equal(result.carryInPolls, 0);
  assert.equal(result.duplicatePolls, 3);
  assert.equal(result.missed, 1);
  assert.equal(result.superseded, 1);
  assert.equal(result.pendingAtEnd, 0);
  assert.equal(result.coverage, 0.8);
  // Acquisition delays are 0, 5, 10, 0 ms. Intervals are 105, 155, 739 ms.
  assert.deepEqual(result.acquisitionMs, { median: 2.5, p95: 10, p99: 10, max: 10 });
  assert.deepEqual(result.received.intervalMs, { median: 155, p95: 739, p99: 739, max: 739 });
});

test("boundary gaps are separate from inter-frame statistics, including the longest poll gap", () => {
  const result = analyze({ ...fixture(),
    senderCsv: sender([900, 1075, 1100, 2010]),
    pollsCsv: polls([950, 1080, 1120, 1130, 2050]),
    renderCsv: render([800, 1005, 1200, 2020]) });
  const gaps = series => [series.startGapMs, series.endGapMs, series.intervalMs.max];
  assert.deepEqual(gaps(result.sent), [75, 900, 25]);
  assert.deepEqual(gaps(result.received), [80, 880, 40]);
  assert.deepEqual(gaps(result.rendered), [5, 800, 195]);
  assert.equal(result.maxPollGapMs, 870);
});

test("exclude a carry-in image and account for a send still unseen at the end", () => {
  const result = analyze({ ...fixture(), renderCsv: undefined,
    senderCsv: sender([900, 1050, 1998, 2100]),
    pollsCsv: polls([950, 1000, 1001, 1070, 1997, 2000, 2100]) });
  assert.equal(result.rendered, null);
  assert.equal(result.carryInPolls, 2);
  assert.equal(result.duplicatePolls, 1);
  assert.equal(result.received.count, 1);
  assert.equal(result.received.intervalMs, null);
  assert.equal(result.missed, 1);
  assert.equal(result.superseded, 0);
  assert.equal(result.pendingAtEnd, 1);
  assert.equal(result.acquiredAfterEnd, 1);
  assert.equal(result.coverage, 0.5);
});

test("the SDK frame counter is not evidence of a distinct successful upload", () => {
  const config = fixture();
  let counter = 0;
  config.pollsCsv = config.pollsCsv.replace(/,1,0\r\n/g, () => ",1," + (++counter) + "\r\n");
  assert.deepEqual(analyze(config), analyze(fixture()));
});

test("a fixed duration sets the denominator, with nearest-rank tail intervals", () => {
  const ticks = [1000];
  for (let i = 1; i <= 100; i++) ticks.push(ticks.at(-1) + i);
  const all = [900, ...ticks, 7000];
  const result = analyze({ ...fixture(), window: { ...window, endTick: 6500 },
    senderCsv: sender(all), pollsCsv: polls(all), renderCsv: undefined });
  assert.deepEqual(result.received.intervalMs, { median: 50.5, p95: 95, p99: 99, max: 100 });
  assert(Math.abs(result.received.fps - 101 / 5.5) < 1e-8);
});

test("reject unrelated time origins, wrong clocks, invalid intervals and incomplete CSV", () => {
  for (const key of ["senderCsv", "pollsCsv", "renderCsv"]) {
    const config = fixture();
    for (const bad of ["", config[key].split("\r\n")[0],
      config[key].replace(",1000,", ",1001,"),
      config[key].replace(/^(\d+),/gm, (match, t) => (+t + 100000) + ","),
      config[key].replace(/^1000,/m, "900,")
    ]) assert.throws(() => analyze({ ...config, [key]: bad }), key);
  }
  for (const bad of [{ frequency: 10000000 }, { endTick: 1000 }, { startTick: 2500 }]) {
    assert.throws(() => analyze({ ...fixture(), window: { ...window, ...bad } }));
  }
});

test("a lost sender record, dropped telemetry, reconnect or preview change invalidates the run", () => {
  const { senderCsv, renderCsv, pollsCsv } = fixture();
  for (const bad of [
    { senderCsv: senderCsv.replace("1000,2,0", "1000,3,0") },
    { senderCsv: senderCsv.replace("1000,3,0", "1000,3,1") },
    { senderCsv: senderCsv.replace("1000,1,0", "1000,0,0") },
    { pollsCsv: pollsCsv.replace("1010,1000,1,0", "1010,1000,2,0") },
    { renderCsv: renderCsv.replace(",1,1080,1280,0", ",0,1080,1280,0") },
    { renderCsv: renderCsv.replace(",1,1080,1280,0", ",1,1080,1280,1") },
    { renderCsv: renderCsv.replace(",1,1080,1280,0", ",1,1080,1920,0") },
    { pollsCsv: polls([950, 1000, 2000]), senderCsv: sender([900, 1999, 2100]) }
  ]) assert.throws(() => analyze({ ...fixture(), ...bad }));
});
