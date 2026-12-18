import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { compare, composite } from "./pixels.mjs";

const { PNG } = createRequire(new URL("../../apps/authoring-host/package.json", import.meta.url))("pngjs");
const round = n => Math.round(n * 1000) / 1000;

function stats(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return {
    n: values.length,
    mean: round(values.reduce((a, b) => a + b, 0) / values.length),
    p50: round(values[Math.ceil(values.length * 0.5) - 1]),
    p95: round(values[Math.ceil(values.length * 0.95) - 1]),
    max: round(values.at(-1))
  };
}

function intervals(events, key) {
  return stats(events.slice(1).map((row, i) => row[key] - events[i][key]));
}

export function analyzeChannel(log, plan) {
  const measured = slot => slot >= plan.warmupMs * plan.fps / 1000;
  const writes = log.senders.flatMap(sender =>
    sender.writes.map(w => ({ ...w, generation: sender.generation })));
  const byMarker = new Map(writes.map(w => [w.marker, w]));
  const received = [];
  const splitSlots = [];
  const seen = new Set();
  const faults = { zero: 0, split: 0, unknown: 0, order: 0, duplicate: 0, identity: 0 };
  let highest = -1;
  for (const evt of log.events) {
    if (evt.name !== log.name || evt.width !== plan.width || evt.height !== plan.height) {
      ++faults.identity;
      continue;
    }
    if (evt.zero) { ++faults.zero; continue; }
    if (evt.head !== evt.tail) {
      ++faults.split;
      const head = byMarker.get(evt.head);
      if (head && measured(head.slot)) splitSlots.push(head.slot);
      continue;
    }
    const write = byMarker.get(evt.head);
    if (!write || write.at > evt.at) { ++faults.unknown; continue; }
    if (seen.has(evt.head)) { ++faults.duplicate; continue; }
    if (highest >= write.slot) ++faults.order;
    highest = Math.max(highest, write.slot);
    seen.add(evt.head);
    if (measured(write.slot)) {
      received.push({ slot: write.slot, generation: write.generation, at: evt.at, ms: evt.at - write.at });
    }
  }
  const sent = writes.filter(w => measured(w.slot));
  const missing = sent.filter(w => !seen.has(w.marker)).map(w => w.slot);
  return {
    lane: log.lane, watchPid: log.watchPid, senderPids: log.senders.map(s => s.pid),
    connections: [...new Set(log.events.map(e => e.connection))],
    sent: sent.length, received: received.length, missing,
    busy: log.senders.flatMap(s => s.busy.filter(measured)).length,
    paused: log.paused.filter(measured).length,
    faults, writeToNoticeMs: stats(received.map(e => e.ms)),
    noticeIntervalMs: intervals(received, "at"), events: received, splitSlots
  };
}

function cpuSummary({ begin, end }) {
  const ms = end.at - begin.at;
  const mainMs = (end.main.user + end.main.system - begin.main.user - begin.main.system) / 1000;
  const processes = end.processes.map(p => {
    const initial = begin.processes.find(before => before.pid === p.pid);
    const delta = p.cumulativeCPUUsage - initial?.cumulativeCPUUsage;
    return {
      type: p.type, pid: p.pid, seconds: Number.isFinite(delta) ? round(delta) : null,
      percentCPUUsage: round(p.percentCPUUsage)
    };
  });
  const total = processes.length && processes.length === begin.processes.length &&
    processes.every(p => p.seconds !== null)
    ? round(processes.reduce((sum, p) => sum + p.seconds, 0)) : null;
  return { wallMs: round(ms), mainSeconds: round(mainMs / 1000), totalSeconds: total, processes };
}

export function summarizeLeg(leg, plan) {
  if (leg.mode === "readback" && (leg.channels.length || leg.frames.some(f =>
    !Number.isFinite(f.readMs) || f.ipcBusy || f.queuedAt !== undefined || f.enqueueMs !== undefined ||
    f.returnedAt !== undefined))) {
    throw new Error("Readback requires every frame to be read and no image IPC or sender");
  }
  const frames = leg.frames.filter(f => f.time >= plan.warmupMs);
  const slots = plan.fps * plan.measureMs / 1000;
  const channels = leg.channels.map(c => analyzeChannel(c, plan));
  const series = field => stats(frames.map(f => f[field]).filter(Number.isFinite));
  const counters = [
    "compiledEvaluatorFrameCount", "compiledRenderFrameCount", "transientCompileCount",
    "transientInstanceCount", "publicSnapshotMaterializationCount", "runtimeModelInstanceCacheHitCount",
    "runtimeModelInstanceCacheMissCount", "evaluationCacheHitCount", "evaluationCacheMissCount"
  ];
  const replies = frames.filter(f => f.returnedAt !== undefined);
  const pending = frames.filter(f => f.inFlight > 0);
  const completedBeforeCheck = pending.filter(f => {
    const last = leg.frames.findLast(r => r.slot < f.slot && r.returnedAt !== undefined);
    return last && last.returnedAt < f.checkedAt;
  });
  const result = {
    index: leg.index, mode: leg.mode, slots, rendered: frames.length,
    fps: round(frames.length * 1000 / plan.measureMs), skippedSlots: slots - frames.length,
    ipcBusy: frames.filter(f => f.ipcBusy).length, elapsedMs: round(leg.elapsed - plan.warmupMs),
    renderIntervalMs: intervals(frames, "rendered"),
    startUtc: leg.begin.utc, endUtc: leg.end.utc,
    stageCounts: leg.beforeMeasure ? Object.fromEntries(counters.map(field =>
      [field, leg.afterMeasure[field] - leg.beforeMeasure[field]])) : null,
    evaluateMs: series("evaluateMs"), poseMs: series("poseMs"), drawMs: series("drawMs"),
    ipcRoundTripMs: series("ipcRoundTripMs"), mainMs: series("mainMs"),
    queuedToMainMs: stats(replies.map(f => f.arrivedAt - f.queuedAt)),
    pendingChecks: pending.length, returnedBeforeCheck: completedBeforeCheck.length,
    stageMs: stats(frames.map(f => f.stageMs)),
    readMs: stats(frames.filter(f => f.readMs !== undefined).map(f => f.readMs)),
    enqueueMs: stats(frames.filter(f => f.enqueueMs !== undefined).map(f => f.enqueueMs)),
    cpu: cpuSummary(leg), channels
  };
  if (leg.mode === "restart") {
    const [old, fresh] = leg.channels[0].senders;
    const [a, b] = channels;
    const last = a.events.filter(e => e.generation === 1).at(-1);
    const first = a.events.find(e => e.generation === 2);
    result.restart = {
      before: a.events.filter(e => e.generation === 1).length,
      after: a.events.filter(e => e.generation === 2).length,
      receiverGapMs: last && first ? round(first.at - last.at) : null,
      stoppedMs: fresh ? round(fresh.opened - old.closed) : null,
      firstWriteToRecoveryMs: first ? round(first.at - fresh.writes[0].at) : null,
      bNoticesWhileStopped: fresh
        ? b.events.filter(e => e.at >= old.closed && e.at < fresh.opened).length : null
    };
  }
  for (const channel of channels) {
    if (plan.measureMs >= 30000) {
      const source = leg.channels.find(c => c.lane === channel.lane);
      const writes = source.senders.flatMap(s => s.writes);
      channel.windows = [];
      const windowAt = t => {
        const from = (plan.warmupMs + t) * plan.fps / 1000;
        const to = from + 30 * plan.fps;
        const within = slot => slot >= from && slot < to;
        const renders = frames.filter(f => within(f.slot));
        const events = channel.events.filter(e => within(e.slot));
        return {
          startSecond: t / 1000, rendered: renders.length, sent: writes.filter(w => within(w.slot)).length,
          received: events.length, missing: channel.missing.filter(within).length,
          split: channel.splitSlots.filter(within).length, ipcBusy: renders.filter(f => f.ipcBusy).length,
          poseMs: stats(renders.map(f => f.poseMs)), writeToNoticeMs: stats(events.map(e => e.ms)),
          noticeIntervalMs: intervals(events, "at")
        };
      };
      for (let t = 0; t < plan.measureMs; t += 30000) {
        channel.windows.push(windowAt(t));
      }
      if (plan.measureMs === 60000) {
        const start = Date.parse(leg.begin.utc);
        channel.middle30s = {
          ...windowAt(15000),
          approximateStartUtc: new Date(start + 15000).toISOString(),
          approximateEndUtc: new Date(start + 45000).toISOString()
        };
      }
    }
    channel.splitMeasured = channel.splitSlots.length;
    delete channel.events;
    delete channel.splitSlots;
  }
  return result;
}

export function reportBenchmark(dir) {
  const read = file => readFileSync(join(dir, file));
  const plan = JSON.parse(read("config.json"));
  const logs = plan.legs.map((_, i) => JSON.parse(read("leg-" + i + ".json")));
  const legs = logs.map(leg => summarizeLeg(leg, { ...plan, measureMs: plan.durations?.[leg.index] ?? plan.measureMs }));
  const { width, height } = plan;
  const poses = logs[1].poses.map(({ file, slot }) => {
    const raw = read(file);
    const png = PNG.sync.write({ width, height, data: composite(raw, "transparent") });
    writeFileSync(join(dir, "pose-" + slot + ".png"), png);
    return raw.subarray(32, raw.length - 32);
  });
  const motion = poses.length === 2 ? compare(...poses) : null;
  const report = { plan, renderer: logs[0].renderer, motion, legs };
  writeFileSync(join(dir, "summary.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!motion?.pixels || legs.some(l => !l.rendered || l.channels.some(c => !c.received))) {
    throw new Error("Missing motion, rendering or reception. Inspect summary.json");
  }
  if (legs.some(l => l.restart && (!l.restart.before || !l.restart.after || !l.restart.bNoticesWhileStopped))) {
    throw new Error("Cannot verify A restart and B continuity. Inspect summary.json");
  }
}
