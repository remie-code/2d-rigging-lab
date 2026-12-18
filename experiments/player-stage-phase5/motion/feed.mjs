import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual as same, promisify } from "node:util";
import { bounded } from "../../player-stage-phase4/verify/observe/common.mjs";
import { check, digest, json, regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { allowed, receiverState, soleOwner } from "../../player-stage-phase4/verify/input/feed.mjs";
import { preferences } from "../runtime/guard.mjs";

const address = "127.0.0.1";
export const duration = 30_000;

export function validatePorts(port, excluded) {
  check(Array.isArray(excluded) && excluded.every(n => Number.isInteger(n) && n > 0 && n <= 65535) &&
    [17308, 17309, 17310, 49983].every(n => excluded.includes(n)) &&
    new Set(excluded.filter(n => n >= 51000)).size >= 3 && allowed(port, excluded));
}

export function sourceOwner(table, port, pid) {
  const rows = table.split(/\r?\n/).map(line => line.trim().split(/\s+/))
    .filter(([proto, local]) => proto === "UDP" && local?.endsWith(":" + port));
  return rows.length === 1 && rows[0][1] === address + ":" + port && Number(rows[0].at(-1)) === pid;
}

async function owners(port, pid, source) {
  const { stdout } = await promisify(execFile)(join(process.env.SystemRoot, "System32/netstat.exe"),
    ["-ano", "-p", "UDP"], { windowsHide: true, timeout: 5000 });
  check(soleOwner(stdout, port, pid) && sourceOwner(stdout, source, process.pid));
}

export function section(bytes, hash, start, end) {
  check(digest(bytes) === hash);
  const selected = JSON.parse(bytes).frames.filter(f => start <= f.ms && f.ms < end);
  check(selected.length > 10);
  return selected.map(({ raw, ms }, i) => {
    const data = Buffer.from(raw, "base64");
    check(Number.isFinite(ms) && data.length > 0 && data.length <= 4096 && (!i || ms >= selected[i - 1].ms));
    return { data, ms: ms - start };
  });
}

function recordings() {
  const root = resolve(import.meta.dirname, "../..");
  const hashes = json(join(root, "player-3d-runtime/local/dynamics-pendulum/sources.json"));
  const read = (id, start, end) => section(readFileSync(regular(join(root,
    "player-tracking-recorder/recordings", id + ".json"))), hashes[id], start, end);
  const live = read(7, 0, duration);
  check(live.length === 1800);
  return { front: read(1, 1000, 2150), motion: read(2, 0, 9950), live };
}

async function reserve(excluded) {
  for (let i = 0; i < 32; i++) {
    const port = randomInt(51000, 65536);
    if (!allowed(port, excluded)) continue;
    const socket = createSocket("udp4");
    try {
      socket.bind({ port, address, exclusive: true });
      await once(socket, "listening");
      return socket;
    } catch (error) {
      socket.close();
      if (!["EADDRINUSE", "EACCES"].includes(error.code)) throw error;
    }
  }
  throw Error("No isolated source port");
}

export async function waitUntil(target, signal) {
  while (performance.now() < target) await wait(Math.max(1, target - performance.now()), undefined, { signal });
  signal?.throwIfAborted();
}

// The final packet is only 1.54 ms before the boundary. Avoid timer overshoot
// for that packet alone, spinning at most 20 ms in the separate replay process.
async function waitForPacket(target, lastPacket) {
  if (!lastPacket) return waitUntil(target);
  if (target - performance.now() > 20) await waitUntil(target - 20);
  while (performance.now() < target) { /* retain the recorded timestamp */ }
}

// Drive the original recording timestamps, never an assumed 60 Hz cadence.
export async function playWindow(frames, zero, send, sleepUntil = waitForPacket, now = () => performance.now()) {
  check(frames.length === 1800);
  let last, first, maxGapMs = 0, worstLateMs = 0;
  for (const [index, { data, ms }] of frames.entries()) {
    const target = zero + ms;
    await sleepUntil(target, index === frames.length - 1);
    const at = now();
    first ??= at;
    if (last !== undefined) maxGapMs = Math.max(maxGapMs, at - last);
    worstLateMs = Math.max(worstLateMs, at - target);
    last = at;
    await send(data);
  }
  await sleepUntil(zero + duration);
  const firstLateMs = first - zero - frames[0].ms;
  const lastLateMs = last - zero - frames.at(-1).ms;
  if (!(firstLateMs >= 0 && lastLateMs >= 0 && firstLateMs <= 100 && lastLateMs <= 100 &&
    first >= zero && last < zero + duration)) {
    throw Object.assign(Error("Replay timing failed"), {
      inputStep: last >= zero + duration ? "overflow" : "offset"
    });
  }
  return { recording: 7, packets: frames.length, maxGapMs, worstLateMs,
    firstOffsetMs: first - zero, lastOffsetMs: last - zero, firstLateMs, lastLateMs };
}

export async function connectReceiver(page, port, baseline, excluded) {
  validatePorts(port, excluded);
  check(typeof baseline === "boolean");
  if (baseline) {
    // Phase 4 has no preferences API. Omitting this argument would bind its default port.
    return bounded(() => page.evaluate(receivePort => window.runtimePlayer.input.connect({ receivePort }), port));
  }
  const saved = await bounded(() => page.evaluate(() => window.runtimePlayer.inputPreferences.getStatus()));
  check(saved.saveState === "saved" && same(saved.preferences, preferences(port)));
  return bounded(() => page.evaluate(() => window.runtimePlayer.input.connect()));
}

export async function withInput({ session, io, baseline, excludedPorts, receivePort: port }, action) {
  const { control, pid } = session;
  validatePorts(port, excludedPorts);
  check(session.role === "trackingHost" && Number.isSafeInteger(pid) && pid > 0 && typeof baseline === "boolean");
  const frames = recordings();
  const socket = await reserve([...excludedPorts, port]);
  let sent = 0, frontPackets = 0, motionPackets = 0, mode = "motion";
  let stopped = false, failed = false, started = false, task, scheduled;
  let inputStep = "warmup";
  const source = socket.address().port;
  socket.on("error", () => { failed = true; });
  const inspect = async () => {
    const input = await bounded(() => control.evaluate(() => window.runtimePlayer.input.getStatus()), 3000);
    check(!failed);
    return receiverState(input, port, source, sent);
  };
  const deadline = performance.now() + 300_000;
  const send = data => {
    check(!failed && !stopped && performance.now() < deadline && !control.isClosed());
    sent++;
    return new Promise((ok, fail) => socket.send(data, port, address, err => err ? fail(err) : ok()));
  };
  async function drain() {
    for (let i = 0; i < 10; i++) {
      if (await inspect() === sent) return sent;
      await wait(10);
    }
    throw Error("Incomplete UDP delivery");
  }
  async function loop() {
    while (!stopped) {
      const start = performance.now(), current = mode;
      for (const { data, ms } of frames[current]) {
        await waitUntil(start + ms);
        if (stopped || current !== mode) break;
        // Complete the warm-up outside the counted batch, so its last datagram
        // cannot be credited to recording 7. Keep the receiver live throughout.
        if (scheduled && performance.now() >= scheduled.zero - 65) break;
        await send(data);
        if (current === "motion") motionPackets++;
        else frontPackets++;
      }
      if (scheduled && !stopped) {
        const { zero, resolve } = scheduled;
        inputStep = "initial-drain";
        const before = await drain();
        inputStep = "late-start";
        check(performance.now() < zero);
        inputStep = "send";
        const summary = await playWindow(frames.live, zero, send);
        inputStep = "final-drain";
        const receivedAfterDrain = await drain() - before;
        const drainEndOffsetMs = performance.now() - zero - duration;
        inputStep = "count";
        check(receivedAfterDrain === summary.packets);
        inputStep = "warmup";
        scheduled = undefined;
        resolve({ ...summary, receivedAfterDrain, drainEndOffsetMs });
      }
    }
  }
  try {
    const page = baseline ? await io.settings(session) : control;
    check(page === control);
    started = true;
    receiverState(await connectReceiver(page, port, baseline, excludedPorts), port, source, 0);
    await owners(port, pid, source);
    await inspect();
    task = loop().catch(error => {
      failed = true;
      scheduled?.reject(Object.assign(Error("Replay failed"), { inputStep: error?.inputStep ?? inputStep }));
    });
    const output = await action({
      front() { check(!scheduled); mode = "front"; },
      motion() { check(!scheduled); mode = "motion"; },
      inspect,
      owners: () => owners(port, pid, source),
      measure(zero) {
        check(!failed && !scheduled && mode === "motion" && zero > performance.now());
        return bounded(() => new Promise((resolve, reject) => { scheduled = { zero, resolve, reject }; }), duration + 5000);
      }
    });
    stopped = true;
    await task;
    const received = await drain();
    check(!failed && frontPackets > 0 && motionPackets > 0 && sent === frontPackets + motionPackets + 3600);
    return { ...output, sent, received, frontPackets, motionPackets, sourceChecked: true, noDevice: true, exclusiveOwner: true };
  } finally {
    stopped = true;
    try {
      await task;
      if (started) {
        const final = await bounded(() => control.evaluate(() => window.runtimePlayer.input.disconnect()));
        check(final.connectionState === "idle" && final.packetCount === sent);
      }
    } finally {
      await new Promise(ok => socket.close(ok));
    }
  }
}
