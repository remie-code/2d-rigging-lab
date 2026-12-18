import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTraces, summarize } from "../../player-stage-phase3/frame/w5/analyze.mjs";
import { check, regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { size } from "../runtime/monitor.mjs";
import { duration } from "./feed.mjs";

// A single receiver stays attached across both switches. Use its QPC marks
// with the PID captured while this particular sender was still running.
export function analyzeWindow({ rows, pollsCsv, senderCsv, renderCsv, index, pid }) {
  check([0, 1].includes(index) && Number.isSafeInteger(pid) && pid > 0 && (index === 1) === !!renderCsv);
  function mark(name) {
    const matches = rows.filter(row => row.type === "mark" && row.label === name + index);
    check(matches.length === 1 && matches[0].connection === index + 1);
    return matches[0];
  }
  const start = mark("start"), end = mark("end");
  const { qpcFrequency: frequency, qpcTicks: startTick } = start;
  const endTick = startTick + duration * frequency / 1000;
  check(end.qpcTicks >= endTick);
  const window = { startTick, endTick, frequency };
  const traces = parseTraces({ window, pollsCsv, senderCsv, renderCsv });
  for (const list of [traces.polls, traces.sender, ...(traces.render ? [traces.render] : [])]) {
    check(list[0][0] < startTick && list.at(-1)[0] >= endTick);
  }
  const { polls, sender } = traces;
  check(polls.findLast(([t]) => t < startTick)[2] === index + 1 &&
    polls.find(([t]) => t >= endTick)[2] === index + 1);
  const byTime = new Map(polls.map((poll, i) => [poll[0], i]));
  let previous, changes = 0, next = 0, lastTick = 0;
  for (const row of rows) {
    const tick = row.qpcTicks;
    check(row.qpcFrequency === frequency && tick > lastTick);
    lastTick = tick;
    const inside = tick >= startTick && tick < endTick;
    if (inside && row !== start) {
      check(row.type === "frame" && !row.file && !row.zero && row.connection === index + 1);
    }
    if (row.type !== "frame") continue;
    const changed = previous?.connection !== row.connection || previous.sample !== row.sample;
    check(changed === row.changed);
    previous = row;
    if (!inside) continue;
    const i = byTime.get(tick);
    check(i > 0 && polls[i][2] === row.connection && polls[i][3] === row.frame);
    if (!changed) continue;
    while (next < sender.length && sender[next][0] <= tick) next++;
    check(next && sender[next - 1][0] > polls[i - 1][0]);
    changes++;
  }
  check(changes > 0);
  const results = summarize(traces, { ...size, window });
  check(results.connection === index + 1);
  return { ...results, changes, durationMs: duration };
}

export function finishTiming(stream, dir, pids) {
  const rows = stream.rows;
  check(rows[0]?.type === "ready" && rows.at(-1)?.type === "stopped" && rows.at(-1).connection === 3 &&
    pids.length === 3 && new Set(pids).size === 3);
  const pollsCsv = stream.read("polls.csv").toString("utf8");
  const timing = index => {
    const pid = pids[index];
    check(Number.isSafeInteger(pid) && pid > 0);
    const prefix = (index === 1 ? "unity." : "twod.") + pid;
    const csv = type => readFileSync(regular(join(dir, prefix + "." + type + ".csv")), "utf8");
    return analyzeWindow({ rows, pollsCsv, senderCsv: csv("sender"), index, pid,
      renderCsv: index === 1 ? csv("render") : undefined });
  };
  return { initial: timing(0), three: timing(1) };
}

export function interval(before, after, elapsedMs) {
  const frames = after.frames - before.frames, renders = after.renders - before.renders;
  check(Number.isFinite(elapsedMs) && Math.abs(elapsedMs - duration) <= 100 &&
    [renders, frames].every(n => Number.isSafeInteger(n) && n > 0));
  return { elapsedMs, frames, renders, fps: frames * 1000 / elapsedMs, renderFps: renders * 1000 / elapsedMs };
}

// A counter is an asynchronous snapshot, not a frame trace. Bound its
// uncertainty by bracketing each IPC read on the runner's monotonic clock.
export function deltas(before, after) {
  for (const sample of [before, after]) {
    if (!(sample.startMs >= 0 && sample.endMs >= sample.startMs && sample.endMs <= 100)) {
      throw Object.assign(Error("Snapshot offset outside measurement tolerance"),
        { timingStep: sample === before ? "start-lag" : "end-lag" });
    }
  }
  const midpoint = sample => (sample.startMs + sample.endMs) / 2;
  return { ...interval(before.value, after.value, duration + midpoint(after) - midpoint(before)),
    startReadMs: [before.startMs, before.endMs], endReadMs: [after.startMs, after.endMs] };
}
