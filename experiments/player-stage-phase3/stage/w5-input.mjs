import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { json, sha } from "./w3-player.mjs";

const address = "127.0.0.1";
// Recording 2 for the warm-up, recording 7 for the same 30 s of live input
// in every condition. Carry on into the cooldown to avoid a tracking timeout.
export function packets() {
  const hashes = json(join(import.meta.dirname, "../../player-3d-runtime/local/dynamics-pendulum/sources.json"));
  function section(id, from, duration, offset) {
    const path = join(import.meta.dirname, "../../player-tracking-recorder/recordings", id + ".json");
    assert.equal(sha(path), hashes[id]);
    return json(path).frames.filter(({ ms }) => ms >= from && ms < from + duration)
      .map(({ ms, raw }) => ({ ms: offset + ms - from, bytes: Buffer.from(raw, "base64") }));
  }
  const live = section(7, 0, 30000, 0);
  assert.equal(live.length, 1800);
  const list = [...section(2, 0, 5500, -5500), ...live, ...section(2, 5500, 1000, 30000)];
  assert(list.every((packet, i) => packet.bytes.length > 0 && packet.bytes.length <= 4096 &&
    (i === 0 || packet.ms >= list[i - 1].ms)));
  return list;
}

async function sender(receivePort) {
  assert(Number.isInteger(receivePort) && receivePort >= 51000 && receivePort <= 65535);
  for (let i = 0; i < 32; i++) {
    const port = randomInt(51000, 65536);
    if (port === receivePort) continue;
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
  throw Error("No isolated replay port");
}

async function replay(port) {
  const frames = packets();
  const socket = await sender(port);
  try {
    const zero = performance.now() + 5700;
    parentPort.postMessage({ zero, sourcePort: socket.address().port, total: frames.length });
    let worstLateMs = 0, maxGapMs = 0, sent = 0, last;
    for (const { ms, bytes } of frames) {
      const until = zero + ms;
      const delay = until - performance.now();
      if (delay > 0) await wait(delay);
      const now = performance.now();
      if (last) maxGapMs = Math.max(maxGapMs, now - last);
      worstLateMs = Math.max(worstLateMs, now - until);
      last = now;
      await new Promise((resolve, reject) => {
        socket.send(bytes, port, address, error => error ? reject(error) : resolve());
      });
      sent++;
    }
    parentPort.postMessage({ sent, worstLateMs, maxGapMs });
  } finally { socket.close(); }
}

if (!isMainThread) await replay(workerData.port);

export async function startInput({ control, port, record, kind }) {
  assert(Number.isInteger(port) && port >= 51000 && port <= 65535);
  const connected = await control.evaluate(async port => {
    const api = window.runtimePlayer.input;
    if ((await api.getStatus()).connectionState !== "idle") return false;
    const status = await api.connect({ receivePort: port });
    return status.connectionState === "listening" && status.receivePort === port && !status.iphoneHost;
  }, port);
  assert(connected, "Missing isolated UDP receiver");
  const disconnect = async () => control.evaluate(() => window.runtimePlayer.input.disconnect().then(() => true));
  let worker;
  try {
    if (kind === "2d") {
      const info = await control.evaluate(async () => {
        const state = await window.runtimePlayer.modelMapping.getStatus();
        return { enabled: state.enabledSlotCount, mapped: state.mappedSlotCount, missing: state.missingSlotCount,
          mapping: state.profileStatus.kind, vowelLipsyncEnabled: state.vowelLipsyncEnabled };
      });
      record("mapping", info);
      assert(info.enabled > 0 && info.mapped > 0);
    }
    const count = () => control.evaluate(async () => (await window.runtimePlayer.input.getStatus()).packetCount);
    const initial = await count();
    worker = new Worker(import.meta.filename, { workerData: { port } });
    const ready = await once(worker, "message");
    const done = once(worker, "message");
    done.catch(() => {});
    const [{ zero, sourcePort, total }] = ready;
    record("replay-ready", { port, sourcePort, zero, total, recording: 7, livePackets: 1800 });
    return {
      zero,
      async finish() {
        const [stats] = await done;
        await wait(250);
        const received = await count() - initial;
        record("replay-done", { ...stats, received });
        assert.equal(stats.sent, total);
        assert(received > 0 && received <= total);
      },
      async close() { await worker.terminate(); await disconnect(); }
    };
  } catch (error) {
    await worker?.terminate();
    await disconnect();
    throw error;
  }
}
