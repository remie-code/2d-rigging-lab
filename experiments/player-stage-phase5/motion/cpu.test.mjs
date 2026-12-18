import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareCpu } from "./cpu-compare.mjs";
import { cpuSummary, prepareCpu } from "./cpu.mjs";

function sample() {
  const first = { before: 99, after: 101, values: [[0, 12], [5, 10], [3, 90], [5, 40], [7, 300]] };
  const final = { before: 30099, after: 30101, values: [
    [300000000, 20], [150000005, 17], [30000003, 70], [30000005, 60], [10000007, 500]
  ] };
  return { first, final, checks: 115, maxGap: 270, logical: 8 };
}

test("sums both trees on the same clock, excluding the sampler and distinguishing cores from percent", () => {
  const data = cpuSummary(sample(), [2, 2], 100, 30000, .1);
  assert.deepEqual(data.tracking, { count: 2, cpuMs: 45000, cores: 1.5, machinePercent: 18.75,
    privateBytesStart: 22, privateBytesEnd: 37 });
  assert.equal(data.partner.cpuMs, 6000);
  assert.equal(data.combined.cpuMs, 51000);
  assert.equal(data.combined.privateBytesStart, 152);
  assert.equal(data.combined.privateBytesEnd, 167);
  assert.equal(data.combined.machinePercent, 21.25);
  assert.equal(data.observerCpuMs, 1000);
});

test("rejects missed samples, stale times, bad memory, invalid clocks and backwards counters", () => {
  for (const mutate of [s => s.first.values.pop(), s => s.final.values[1][0] = 2,
    s => s.final.values[0][1] = 0, s => s.logical = 0, s => s.maxGap = 1020,
    s => s.final.after += 50, s => s.checks = 2, s => s.first.before = NaN]) {
    const data = sample();
    mutate(data);
    assert.throws(() => cpuSummary(data, [2, 2], 100, 30000, .1));
  }
  assert.throws(() => cpuSummary(sample(), [2, 2], 100, 30000, 11));
  assert.throws(() => cpuSummary(sample(), [2, 2], 500, 30000, 1));
});

const windows = { skip: process.platform !== "win32" };
test("rejects missing roots, overlapping trees and captured runner before launching", windows, async () => {
  const player = { role: "trackingHost", pid: 12 }, partner = { role: "autonomousHost", pid: 15 };
  for (const ids of [[11, 13], [12, 16], [12, process.pid], [12], [12, 12]]) {
    await assert.rejects(prepareCpu({ player, partner, io: { processIds: s => s === player ? ids : [15, 16] } }));
  }
});

// Synthetic trees only. A sleeping parent with a busy child should use
// considerably more CPU than a sleeping parent with a sleeping child.
// Use DETACHED_PROCESS for both measured processes. A hidden console
// would add a real conhost descendant that the ownership list omits.
const wrapper = `
import subprocess, sys
sys.exit(subprocess.call([sys.executable, "-u", "-c", sys.argv[1], sys.argv[2]],
                         creationflags=subprocess.DETACHED_PROCESS, stdin=sys.stdin, stdout=sys.stdout, stderr=sys.stderr))
`;
const fixture = `
import subprocess, sys, os
busy = """
import time
deadline = time.monotonic() + 90
while time.monotonic() < deadline:
    end = time.monotonic() + .01
    while time.monotonic() < end: pass
    time.sleep(.02)
"""
kids = []
def add(load):
    kids.append(subprocess.Popen([sys.executable, "-c", busy if load else "import time; time.sleep(90)"],
        creationflags=subprocess.DETACHED_PROCESS, stdin=subprocess.DEVNULL))
    print(os.getpid(), kids[-1].pid)
try:
    add(sys.argv[1] == "busy")
    for line in sys.stdin:
        if line.strip() == "exit-child": kids[0].terminate()
        else: add(False)
finally:
    for kid in kids:
        if kid.poll() is None: kid.terminate()
        kid.wait()
`;

async function pair(t) {
  async function tree(role, mode) {
    const root = spawn("python.exe", ["-u", "-c", wrapper, fixture, mode], { windowsHide: true });
    const ended = once(root, "exit");
    t.after(async () => { root.stdin.end(); await ended; });
    const lines = createInterface({ input: root.stdout })[Symbol.asyncIterator]();
    const ids = (await lines.next()).value.split(" ").map(Number);
    return { role, pid: ids[0], ids, async extra() { root.stdin.write("extra\n"); await lines.next(); },
      exitChild() { root.stdin.write("exit-child\n"); } };
  }
  const player = await tree("trackingHost", "busy");
  const partner = await tree("autonomousHost", "quiet");
  const io = { processIds: session => session.ids };
  return { player, partner, io };
}

test("samples dedicated parent/child trees and private bytes without emitting identifiers", windows, async t => {
  const full = process.env.REPLAY_CPU_FULL === "1";
  const data = await pair(t);
  const duration = full ? 30000 : 1250;
  const timer = await prepareCpu(data, duration);
  t.after(timer.close);
  const result = await timer.measure(performance.now() + 100);
  assert.equal(result.combined.count, 4);
  assert(result.tracking.cpuMs > result.partner.cpuMs + 20);
  assert(result.tracking.privateBytesStart > 0 && result.partner.privateBytesEnd > 0);
  assert(Math.abs(result.elapsedMs - duration) <= 100);
  assert(!/pid|path|name|timeOrigin/i.test(JSON.stringify(result)));
  function validate(obj) {
    for (const value of Object.values(obj)) {
      if (typeof value === "object") validate(value);
      else assert(Number.isFinite(value));
    }
  }
  validate(result);
  await assert.rejects(timer.measure(performance.now()), { cpuStep: "lead" });
  t.diagnostic(JSON.stringify(result));
});

test("detects an extra descendant omitted by the supplied lists", windows, async t => {
  const data = await pair(t);
  await data.partner.extra();
  await assert.rejects(prepareCpu(data, 500), { cpuStep: "tree" });
});

test("fails when a pinned child exits even with an unchanged ownership response", windows, async t => {
  const data = await pair(t);
  const timer = await prepareCpu(data, 750);
  t.after(timer.close);
  const result = timer.measure(performance.now() + 100);
  const stop = setTimeout(() => data.player.exitChild(), 250);
  try { await assert.rejects(result, { cpuStep: "tree" }); }
  finally { clearTimeout(stop); }
});

test("rechecks both owners after measurement and rejects replacement", windows, async t => {
  const data = await pair(t);
  const timer = await prepareCpu(data, 500);
  t.after(timer.close);
  data.player.ids[1] += 1;
  await assert.rejects(timer.measure(performance.now() + 100), { cpuStep: "owners" });
});

test("compares only complete trials with matching clocks, model order and packet counts", () => {
  function run(baseline) {
    const rows = [];
    for (const restart of [false, true]) {
      for (const role of ["trackingHost", "autonomousHost"]) {
        rows.push({ event: "ready", summary: { role, stage: { actual: { width: 440, height: 840 } } } });
      }
      for (const index of [0, 1]) {
        const data = sample();
        if (!baseline && index === 1) data.final.values[0][0] -= 30000000;
        const cpu = cpuSummary(data, [2, 2], 100, 30000, .1);
        rows.push({ event: "replay", summary: { cpu, minimized: true, restart, baseline, index,
          input: { packets: 1800, receivedAfterDrain: 1800 } } });
      }
      rows.push({ event: "restored", summary: { restart, endpointsReleased: true } });
    }
    return [...rows, { event: "complete", summary: { baseline, replay: true, packageIntact: true, sourceIntact: true } }];
  }
  const old = run(true), fresh = run(false);
  const result = compareCpu(old, fresh);
  assert(result.equalStageSizes);
  assert.equal(result.threeD.combined.deltaPoints, -1.25);
  assert.equal(result.twoD.tracking.deltaPoints, 0);
  assert.equal(result.threeD.partner.deltaPoints, 0);
  assert.throws(() => compareCpu(fresh, old));
  assert.throws(() => compareCpu(old, fresh.slice(0, -1)));
  fresh[0].summary.stage.actual.height--;
  assert(!compareCpu(old, fresh).equalStageSizes);
  fresh[2].summary.input.receivedAfterDrain--;
  assert.throws(() => compareCpu(old, fresh));
});
