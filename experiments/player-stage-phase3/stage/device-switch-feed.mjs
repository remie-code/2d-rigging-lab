import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { parentPort, workerData } from "node:worker_threads";
import { setTimeout as wait } from "node:timers/promises";
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { json, sha } from "./w3-player.mjs";

const { port } = workerData;
assert(Number.isInteger(port) && port >= 51000 && port < 65536);
const address = "127.0.0.1";
const files = json(join(import.meta.dirname, "../../player-3d-runtime/local/dynamics-pendulum/sources.json"));
function frames(id, from, to) {
  const path = join(import.meta.dirname, "../../player-tracking-recorder/recordings", id + ".json");
  assert.equal(sha(path), files[id]);
  const list = json(path).frames.filter(frame => frame.ms >= from && frame.ms < to);
  return list.map(({ ms, raw }) => ({ ms: ms - list[0].ms, data: Buffer.from(raw, "base64") }));
}
const front = frames(1, 1000, 2150), motion = frames(2, 0, 9950);
const socket = createSocket("udp4");
let source = randomInt(51000, 65536);
while (source === port) source = randomInt(51000, 65536);
socket.bind({ port: source, address, exclusive: true });
await once(socket, "listening");
let moving = false, stop = false, sent = 0;
parentPort.on("message", cmd => { if (cmd === "move") moving = true; else stop = true; });
const begin = performance.now();
parentPort.postMessage({ source });
while (!stop && performance.now() - begin < 110000) {
  const start = performance.now();
  const list = moving ? motion : front;
  for (const { ms, data } of list) {
    if (stop || (moving && list === front)) break;
    await wait(Math.max(0, start + ms - performance.now()));
    socket.send(data, port, address);
    sent++;
  }
}
socket.close();
parentPort.postMessage({ sent });
parentPort.close();
