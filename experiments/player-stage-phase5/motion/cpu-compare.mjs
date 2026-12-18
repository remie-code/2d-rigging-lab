import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { check, regular, roles } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { root } from "../runtime/guard.mjs";

const groups = ["tracking", "partner", "combined"];
const close = (a, b) => Math.abs(a - b) < 1e-6;
const positive = n => Number.isSafeInteger(n) && n > 0;

function trial(rows, baseline) {
  const end = rows.at(-1);
  check(end.event === "complete" && end.summary.sourceIntact && end.summary.packageIntact &&
    end.summary.replay && end.summary.baseline === baseline);
  const events = name => rows.filter(row => row.event === name).map(row => row.summary);
  const restored = events("restored");
  check(restored.length === 2 && restored.every((s, i) => s.restart === !!i && s.endpointsReleased));
  const sizes = roles.map(role => events("ready").filter(s => s.role === role).map(s => {
    const { width, height } = s.stage.actual;
    check(positive(width) && positive(height));
    return [width, height];
  }));
  check(sizes.every(list => list.length === 2));
  const records = events("replay").filter(s => s.cpu);
  check(records.length === 4);
  const cases = records.map(({ cpu, minimized, input, index, restart, baseline: old }, i) => {
    check(old === baseline && restart === (i >= 2) && index === i % 2 && minimized === true);
    check(input.packets === 1800 && input.receivedAfterDrain === 1800);
    const { logical, elapsedMs, startOffsetMs, endOffsetMs, checks, maxGapMs, uncertaintyMs } = cpu;
    check(positive(logical) && checks >= 30 && maxGapMs > 0 && maxGapMs <= 1000 &&
      uncertaintyMs >= 0 && uncertaintyMs <= 10 && Math.max(Math.abs(startOffsetMs), Math.abs(endOffsetMs)) <= 100 &&
      close(elapsedMs, 30000 + endOffsetMs - startOffsetMs));
    for (const group of groups) {
      const g = cpu[group];
      check(positive(g.count) && g.count >= 2 && positive(g.privateBytesStart) && positive(g.privateBytesEnd));
      check(g.cpuMs >= 0 && close(g.cores, g.cpuMs / elapsedMs) && close(g.machinePercent, 100 * g.cores / logical));
    }
    for (const key of ["count", "cpuMs", "privateBytesStart", "privateBytesEnd"]) {
      check(close(cpu.combined[key], cpu.tracking[key] + cpu.partner[key]));
    }
    return cpu;
  });
  return { sizes, cases };
}

function aggregate(samples, group) {
  let cpuMs = 0, elapsedMs = 0;
  const readings = samples.map(s => {
    const g = s[group];
    cpuMs += g.cpuMs;
    elapsedMs += s.elapsedMs;
    return { count: g.count, elapsedMs: s.elapsedMs, cpuMs: g.cpuMs, machinePercent: g.machinePercent,
      privateMiBStart: g.privateBytesStart / 1048576, privateMiBEnd: g.privateBytesEnd / 1048576 };
  });
  return { cpuMs, elapsedMs, machinePercent: 100 * cpuMs / elapsedMs / samples[0].logical, readings };
}

export function compareCpu(oldRows, newRows) {
  const old = trial(oldRows, true), fresh = trial(newRows, false);
  const logical = old.cases[0].logical;
  check([...old.cases, ...fresh.cases].every(s => s.logical === logical));
  const comparisons = [0, 1].map(index => Object.fromEntries(groups.map(group => {
    const byKind = run => aggregate([run.cases[index], run.cases[index + 2]], group);
    const baseline = byKind(old), candidate = byKind(fresh);
    return [group, { baseline, candidate, deltaPoints: candidate.machinePercent - baseline.machinePercent }];
  })));
  return { logical, equalStageSizes: same(old.sizes, fresh.sizes), baselineSizes: old.sizes,
    candidateSizes: fresh.sizes, twoD: comparisons[0], threeD: comparisons[1] };
}

function read(id) {
  check(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id));
  const path = regular(join(regular(join(root, id), true), "observation.jsonl"));
  return readFileSync(path, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
}

if (import.meta.main) {
  try {
    check(process.argv.length === 4);
    console.log(JSON.stringify(compareCpu(read(process.argv[2]), read(process.argv[3])), null, 2));
  } catch {
    console.error("Cannot compare incomplete or inconsistent isolated replay records.");
    process.exitCode = 1;
  }
}
