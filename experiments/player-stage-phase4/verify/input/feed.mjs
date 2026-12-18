import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { bounded } from "../observe/common.mjs";
import { check, digest } from "../runtime/guard.mjs";

const loopback = "127.0.0.1";

// Same sources and intervals as device-switch-feed.mjs. That worker cannot
// return to the front recording, or exclude the other endpoints of this run.
function recordings() {
  const root = resolve(import.meta.dirname, "../../..");
  const hashes = JSON.parse(readFileSync(join(root, "player-3d-runtime/local/dynamics-pendulum/sources.json")));
  const read = (id, start, end) => {
    const bytes = readFileSync(join(root, "player-tracking-recorder/recordings", id + ".json"));
    check(digest(bytes) === hashes[id]);
    const frames = JSON.parse(bytes).frames.filter(f => start <= f.ms && f.ms < end);
    check(frames.length > 10);
    return frames.map(({ raw, ms }, i) => {
      const data = Buffer.from(raw, "base64");
      check(data.length > 0 && data.length <= 4096 && (!i || ms >= frames[i - 1].ms));
      return { data, ms: ms - frames[0].ms };
    });
  };
  return { front: read(1, 1000, 2150), motion: read(2, 0, 9950) };
}

export function allowed(port, excluded) {
  return Number.isInteger(port) && port >= 51000 && port <= 65535 && !excluded.includes(port);
}

async function reserve(address, excluded) {
  for (let i = 0; i < 32; i++) {
    const port = randomInt(51000, 65536);
    if (!allowed(port, excluded)) continue;
    const socket = createSocket("udp4");
    try {
      socket.bind({ address, port, exclusive: true });
      await once(socket, "listening");
      return socket;
    } catch (err) {
      socket.close();
      if (!["EACCES", "EADDRINUSE"].includes(err.code)) throw err;
    }
  }
  throw Error("No replay port");
}

// Player uses reuseAddr. In addition to probing the wildcard bind, verify
// exclusive ownership after Player has bound and before sending any packets.
export function soleOwner(table, port, pid) {
  const entries = table.split(/\r?\n/).map(row => row.trim().split(/\s+/))
    .filter(([proto, local]) => proto === "UDP" && local?.endsWith(":" + port));
  return entries.length === 1 && entries[0][1] === "0.0.0.0:" + port && Number(entries[0].at(-1)) === pid;
}

export function receiverState(input, port, source, sent) {
  const handshake = input.diagnostics?.handshake;
  check(input.receivePort === port && !input.iphoneHost && !input.errorMessage &&
    input.transport === "udp" && input.source === "ifacialmocap" &&
    handshake?.attempted === false && handshake.result === "not-attempted" && !handshake.target);
  if (sent === 0) check(input.connectionState === "listening" && input.packetCount === 0 && !input.remote);
  else check(input.connectionState === "receiving" && input.remote?.address === loopback &&
    input.remote.port === source && Number.isSafeInteger(input.packetCount) &&
    input.packetCount > 0 && input.packetCount <= sent);
  return input.packetCount;
}

async function sendLoop(socket, port, frames, state, control, inspect) {
  const deadline = performance.now() + 110000;
  while (!state.stop) {
    const start = performance.now();
    const mode = state.mode;
    for (const { data, ms } of frames[mode]) {
      await delay(Math.max(0, start + ms - performance.now()));
      if (state.stop || mode !== state.mode) break;
      check(performance.now() < deadline && !control.isClosed() && !state.error);
      await bounded(() => new Promise((ok, fail) =>
        socket.send(data, port, loopback, err => err ? fail(err) : ok())), 2000);
      state.sent++;
      state[mode]++;
      if (state.sent % 15 === 0) await inspect();
    }
  }
}

export async function withInput({ control, pid }, excluded, action) {
  check(Array.isArray(excluded) && excluded.length >= 6 && excluded.every(Number.isInteger));
  const frames = recordings();
  const socket = await reserve(loopback, excluded);
  const state = { stop: false, mode: "motion", sent: 0, front: 0, motion: 0 };
  socket.on("error", () => { state.error = true; });
  let started = false, task;
  try {
    const source = socket.address().port;
    const probe = await reserve("0.0.0.0", [...excluded, source]);
    const port = probe.address().port;
    await new Promise(ok => probe.close(ok));
    started = true;
    const status = await bounded(() => control.evaluate(async receivePort =>
      window.runtimePlayer.input.connect({ receivePort }), port));
    receiverState(status, port, source, 0);
    const { stdout } = await promisify(execFile)(join(process.env.SystemRoot, "System32/netstat.exe"),
      ["-ano", "-p", "UDP"], { windowsHide: true, timeout: 5000 });
    check(soleOwner(stdout, port, pid));
    const inspect = async () => {
      const input = await bounded(() => control.evaluate(() => window.runtimePlayer.input.getStatus()), 2000);
      check(!state.error);
      return receiverState(input, port, source, state.sent);
    };
    await inspect();
    task = sendLoop(socket, port, frames, state, control, inspect).catch(() => { state.error = true; });
    const result = await action({
      front() { state.mode = "front"; }, motion() { state.mode = "motion"; },
      inspect
    });
    state.stop = true;
    await task;
    await delay(100);
    const received = await inspect();
    check(received === state.sent && state.front > 0 && state.motion > 0);
    return { ...result, sent: state.sent, received, frontPackets: state.front, motionPackets: state.motion,
      sourceChecked: true, noDevice: true, exclusiveOwner: true };
  } finally {
    state.stop = true;
    try {
      await task;
      if (started) {
        const final = await bounded(() => control.evaluate(() => window.runtimePlayer.input.disconnect()));
        check(final.connectionState === "idle" && final.packetCount === state.sent);
      }
    } finally {
      await new Promise(ok => socket.close(ok));
    }
  }
}
