import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { imageDifference } from "../../../player-stage-phase3/frame/w3/evidence.mjs";
import { inspectMonitor } from "../../../player-stage-phase3/frame/w4/check-monitor.mjs";
import { parseTraces, summarize } from "../../../player-stage-phase3/frame/w5/analyze.mjs";
import { coverage, direct, ensure, guard, scope } from "./common.mjs";
import { receiver, size } from "./monitor.mjs";

const labels = { initial: "before", three: "unity", returned: "returned", restart: "restarted" };

// Unlike the fixed Phase 3 reference, a live model may change between the
// click and the final old texture, or during the first new frames.
export function recovery({ log, polls, hz }, before, mark, after) {
  const between = tick => before.qpcTicks <= tick && tick <= after.qpcTicks;
  const gap = log.filter(r => between(r.qpcTicks) && (r.type === "absent" || r.zero));
  const last = polls.findLast(p => between(p.tick) && !p.row.zero && p.row.connection === before.connection);
  const first = polls.find(p => between(p.tick) && !p.row.zero && p.row.connection === after.connection);
  ensure(before.qpcTicks < mark.qpcTicks && first?.tick > mark.qpcTicks && last?.tick < first.tick &&
    after.connection === before.connection + 1, "Unexpected sender transition");
  ensure(gap.every(r => r.qpcTicks > mark.qpcTicks && r.qpcTicks > last.tick && r.qpcTicks < first.tick),
    "Output interrupted outside switch");
  const ms = (a, b) => (a - b) * 1000 / hz;
  return {
    lastOldToFirstNewMs: ms(first.tick, last.tick),
    markToFirstNewMs: ms(first.tick, mark.qpcTicks),
    unavailableMs: gap.length ? ms(first.tick, gap[0].qpcTicks) : null,
    observedAbsent: gap.some(r => r.type === "absent"), observedBlank: gap.some(r => r.zero)
  };
}

export function steady({ capture, log, pollsCsv, senderCsv, renderCsv }) {
  const frequency = capture.qpcFrequency;
  const startTick = capture.qpcTicks + frequency / 2;
  const endTick = startTick + 5 * frequency;
  const window = { startTick, endTick, frequency };
  const traces = parseTraces({ pollsCsv, senderCsv, renderCsv, window });
  const { polls, sender, render } = traces;
  const inside = tick => tick >= startTick && tick < endTick;
  const reads = polls.filter(([tick]) => inside(tick));
  ensure(reads.length && reads.every(([, , connection]) => connection === capture.connection),
    "Missing or interrupted receiver polls in window");
  const after = polls.find(([tick]) => tick >= endTick);
  ensure(after && after[2] === capture.connection && sender[0][0] <= capture.qpcTicks,
    "Insufficient receiver or sender coverage");
  const interval = log.filter(row => row.qpcTicks >= capture.qpcTicks && row.qpcTicks <= after[0]);
  ensure(interval.every(row => row.type === "frame" && !row.zero && row.connection === capture.connection &&
    (!inside(row.qpcTicks) || !row.file)), "Interrupted interval or snapshot during timing");
  const changes = interval.filter(row => inside(row.qpcTicks) && row.changed);
  const previousPoll = new Map(polls.map(([tick], i) => [tick, polls[i - 1]?.[0]]));
  for (const row of changes) {
    const transfer = sender.findLast(([tick]) => tick <= row.qpcTicks);
    ensure(transfer && transfer[0] > previousPoll.get(row.qpcTicks), "Sample changed without a transfer");
  }
  // An idle 2D model may receive no new render requests. The texture is
  // retained. Report this explicitly rather than counting repeated polls.
  if (!render && !sender.some(([tick]) => inside(tick))) {
    ensure(!changes.length, "Unmatched 2D update");
    let last = startTick, largest = 0;
    for (const [tick] of reads) {
      largest = Math.max(largest, tick - last);
      last = tick;
    }
    return { durationMs: 5000, samplesChanged: 0, noTransfers: true,
      pollCount: reads.length, maxPollGapMs: Math.max(largest, endTick - last) * 1000 / frequency };
  }
  for (const trace of [sender, ...(render ? [render] : [])]) {
    ensure(trace[0][0] < startTick && trace.at(-1)[0] >= endTick, "Timing trace truncated");
  }
  const result = summarize(traces, { window, ...size });
  ensure(result.connection === capture.connection, "Wrong receiver connection");
  return {
    durationMs: 5000, samplesChanged: changes.length, sent: result.sent, received: result.received,
    rendered: result.rendered, missed: result.missed, pollCount: result.pollCount, maxPollGapMs: result.maxPollGapMs
  };
}

function finish(stream, dir, name, restart, owners) {
  const pollsCsv = stream.read("polls.csv").toString("utf8");
  const log = stream.rows.map(row => row.label === "start-off" ? { ...row, label: undefined } : row);
  const monitor = inspectMonitor(restart ? "restarted" : "host", log, pollsCsv, stream.read, size);
  ensure(monitor.name === name && log.at(-1).connection === owners.size, "Unexpected reconnection");
  const { labels: shots, images } = monitor;
  const timings = {};
  for (const [label, owner] of owners) {
    const capture = shots[labels[label]];
    const prefix = (label === "three" ? "unity." : "twod.") + owner;
    const csv = suffix => readFileSync(direct(dir, prefix + suffix), "utf8");
    timings[label] = steady({
      capture, log, pollsCsv, senderCsv: csv(".sender.csv"),
      renderCsv: label === "three" ? csv(".render.csv") : undefined
    });
  }
  if (restart) return { timings, released: true };
  const { before, unity, returned, switch3d, switch2d } = shots;
  const difference = (a, b) => imageDifference(images.get(a.file), images.get(b.file));
  const returnDifference = difference(before, returned);
  ensure(returnDifference < Math.min(difference(before, unity), difference(returned, unity)),
    "Returned 2D image does not resemble initial 2D");
  return { timings, released: true, returnDifference,
    switch3d: recovery(monitor, before, switch3d, unity),
    switch2d: recovery(monitor, unity, switch2d, returned) };
}

export function openHost({ slot, dir }) {
  return guard("host startup", async () => {
    const { name, restart } = scope(slot, dir);
    const stream = await receiver(slot, dir);
    const owners = new Map();
    let closing;
    async function close() {
      try { await stream.request("absent", restart ? "restarted-off" : "host-off"); }
      finally { await stream.stop(); }
      ensure(owners.size === (restart ? 1 : 3), "Incomplete sequence");
      return finish(stream, dir, name, restart, owners);
    }
    return {
      mark: label => guard("switch mark", async () => {
        ensure(!restart && ["switch3d", "switch2d"].includes(label), "Invalid switch");
        await stream.request("mark", label);
      }),
      check: (label, ownerPid) => guard("host capture", async () => {
        ensure(label === (restart ? "restart" : ["initial", "three", "returned"][owners.size]) &&
          Number.isInteger(ownerPid) && ownerPid > 0 && ownerPid <= 0xffffffff, "Invalid owner");
        const capture = await stream.capture(labels[label], owners.size);
        owners.set(label, ownerPid);
        const pixels = coverage(stream.read(capture.file), size);
        await delay(6000);
        // Match the Phase 3 restart sequence. This is a second steady-state
        // image, not evidence about when the partner closes.
        if (restart) {
          const second = await stream.request("frame", "after-partner");
          ensure(!second.zero && second.connection === capture.connection, "Restart interrupted");
          coverage(stream.read(second.file), size);
        }
        return { ...size, connection: capture.connection, pixels };
      }),
      close: () => closing ??= guard("host shutdown or trace validation", close)
    };
  });
}
