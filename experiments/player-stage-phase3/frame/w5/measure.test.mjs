import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzeRun, measurementWindow } from "./measure.mjs";

function fixture(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "stage-w5-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = { name: "RiggingLab-Stage-test-00000000-0000-4000-8000-000000000000", width: 1080, height: 1280 };
  const save = (file, text) => writeFileSync(join(directory, file), text);
  save("monitor.json", JSON.stringify({ ...options, pid: 999,
    sha256: "84f2ec427b9508e410b8e1c9ac4e4326ecf878575a87407d44a6c690249fd168" }));
  const row = (type, tick, fields = {}) => ({ ...options, qpcTicks: tick, qpcFrequency: 1000,
    elapsedMs: tick, utcMs: tick + 10000, connection: 1, type, ...fields });
  const frame = (tick, colour) => row("frame", tick, {
    frame: 0, dxgiFormat: 28, sample: colour.repeat(384), changed: true, zero: false
  });
  const rows = [
    row("ready", 10, { connection: 0 }),
    frame(400, "ffffff00"),
    row("mark", 500, { label: "start" }),
    frame(610, "111111ff"),
    frame(1499, "222222ff"),
    row("mark", 1550, { label: "end" }),
    frame(1590, "333333ff"),
    row("stopped", 1600)
  ];
  const log = () => save("monitor.jsonl", rows.map(row => JSON.stringify(row)).join("\n"));
  log();
  const csv = (file, fields, values) => save(file, "qpcTicks,qpcFrequency," + fields + "\n" + values.join("\n"));
  const poll = ticks => csv("polls.csv", "connection,frame", ticks.map(t => [t, 1000, 1, 0]));
  const send = ticks => csv("twod.55.sender.csv", "sequence,dropped", ticks.map((t, i) => [t, 1000, i + 1, 0]));
  poll([400, 550, 610, 800, 1499, 1590]);
  send([350, 600, 1400, 1580]);
  const measure = ms => measurementWindow({ directory, durationMs: ms });
  const run = (change = {}) => analyzeRun({ ...options, directory, window: measure(1000),
    senderCsv: join(directory, "twod.55.sender.csv"), ...change });
  return { rows, log, save, measure, run, send, poll };
}

test("the end mark can arrive late, but the scoring window stays fixed", t => {
  const f = fixture(t);
  assert.deepEqual(f.measure(1000), { startTick: 500, endTick: 1500, frequency: 1000 });
  assert.throws(() => f.measure(1051));
  const result = f.run();
  assert.deepEqual([result.receiverPid, result.senderPid, result.sampleChanges], [999, 55, 2]);
  assert.equal(result.received.count, 2);
  assert.throws(() => f.run({ name: f.rows[0].name.slice(0, -1) + "1" }));
  assert.throws(() => f.run({ height: 1920 }));
});

test("a partner cannot substitute a start marker outside the allowed offset", t => {
  const f = fixture(t);
  // The support traces span this window too, but the mark is 251 ms too early.
  assert.throws(() => f.run({ window: { startTick: 751, endTick: 1500, frequency: 1000 } }), /250 ms/);
});

test("reject an absence, transparent frame, capture, or unmatched poll during scoring", t => {
  const f = fixture(t);
  const original = f.rows[3];
  for (const edit of [
    { type: "absent" }, { sample: "0".repeat(3072), zero: true },
    { file: "image-1.rgba" }, { frame: 2 }, { changed: false }, { connection: 2 },
    { qpcFrequency: 999 }, { qpcTicks: 611 }
  ]) {
    f.rows[3] = { ...original, ...edit };
    f.log();
    assert.throws(() => f.run(), JSON.stringify(Object.keys(edit)));
  }
});

test("reject incomplete traces or image changes that another process's CSV cannot explain", t => {
  const f = fixture(t);
  f.send([350, 540, 1400, 1580]);
  assert.throws(() => f.run(), /without a matching transfer/);
  f.send([350, 600, 1400]);
  assert.throws(() => f.run(), /span/);
  f.send([350, 600, 1400, 1580]);
  f.poll([550, 610, 800, 1499, 1590]);
  assert.throws(() => f.run(), /span/);
});

test("a static or frozen stream is not evidence of correspondence with a live sender", t => {
  const f = fixture(t);
  for (const row of [f.rows[3], f.rows[4]]) {
    row.sample = f.rows[1].sample;
    row.changed = false;
  }
  f.log();
  assert.throws(() => f.run(), /No image changes/);
});
