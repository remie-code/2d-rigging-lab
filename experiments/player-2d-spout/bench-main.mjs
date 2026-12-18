import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { app, ipcMain as ipc } from "electron";
import { offerFrame } from "./bench-frames.mjs";

const now = () => performance.now();
const exe = file => resolve("../../native/out", file);
const config = () => JSON.parse(readFileSync("config.json", "utf8"));

function cpu() {
  const processes = app.getAppMetrics().map(({ type, pid, cpu }) => ({ type, pid, ...cpu }));
  return { at: now(), utc: new Date().toISOString(), main: process.cpuUsage(), processes };
}

function openSender(log, generation, size, fail) {
  const { width, height } = size;
  const child = spawn(exe(size.senderExe), ["send", log.name, String(width), String(height)], {
    windowsHide: true, timeout: size.measureMs + size.warmupMs + 10000
  });
  const info = { pid: child.pid, generation, opened: now(), writes: [], busy: [] };
  log.senders.push(info);
  const lines = createInterface({ input: child.stdout });
  lines.on("line", line => {
    try {
      const record = JSON.parse(line);
      if ("submitted" in record) info.final = record;
      else if (record.name === log.name && record.width === width && record.height === height) {
        info.ready = record;
      } else fail("Unexpected sender " + line);
    } catch (error) { fail(error); }
  });
  child.stderr.on("data", data => console.error(String(data)));
  child.stdin.on("error", fail);
  child.on("error", fail);
  const closed = once(child, "close");
  const id = randomBytes(12);
  return {
    publish(slot, data) {
      offerFrame({ pipe: child.stdin, info, lane: log.lane, id, slot, data, now });
    },
    async stop() {
      info.ending = now();
      child.stdin.end();
      const [code] = await closed;
      info.closed = now();
      if (code !== 0 || !info.ready || info.final?.submitted !== info.writes.length) {
        throw new Error("Sender did not accept all writes for " + log.name + " (exit " + code + ")");
      }
    }
  };
}

function channel(lane, size, fail) {
  const name = (size.isolated?.namePrefix ?? "RiggingLab-W2-Remie2D") + "-" + lane;
  const timeout = size.measureMs + size.warmupMs + 12000;
  const watch = spawn(exe(size.isolated?.watchExe ?? "watch.exe"), [name, String(timeout)], { windowsHide: true });
  const log = { lane, name, watchPid: watch.pid, events: [], senders: [], paused: [] };
  createInterface({ input: watch.stdout }).on("line", line => {
    const at = now();
    try { log.events.push({ ...JSON.parse(line), at }); } catch (error) { fail(error); }
  });
  watch.stderr.on("data", data => console.error(String(data)));
  watch.on("error", fail);
  const closed = once(watch, "close");
  let sender = openSender(log, 1, size, fail);
  let restarting;
  async function restart() {
    const old = sender;
    sender = null;
    await old.stop();
    await delay(1000);
    sender = openSender(log, 2, size, fail);
  }
  return {
    log,
    publish(slot, data, restartAt) {
      if (slot >= restartAt && !restarting) restarting = restart().catch(fail);
      if (sender) sender.publish(slot, data);
      else log.paused.push(slot);
    },
    async finish() {
      await restarting;
      // Leave the last texture live long enough for the watcher to poll it.
      await delay(200);
      await sender.stop();
      if (watch.exitCode !== null) throw new Error("Watcher stopped early");
      watch.kill();
      await closed;
    }
  };
}

export function setupBenchmark(payload, fail) {
  const plan = config();
  const { fps, warmupMs } = plan;
  let row, channels, poses;
  ipc.handle("config", () => plan);
  ipc.handle("start", ({ sender }, index, renderer) => {
    renderer.offscreen = sender.isOffscreen();
    renderer.frameRate = sender.getFrameRate();
    const mode = plan.legs[index];
    console.log("Benchmark", index, mode);
    row = { index, mode, renderer, electron: process.versions.electron, model: payload.summary };
    const size = { ...plan, measureMs: plan.durations[index] };
    channels = mode === "send" || mode === "restart" ? [channel("A", size, fail)] : [];
    if (mode === "restart") channels.push(channel("B", size, fail));
    poses = [];
  });
  ipc.on("cpu-start", () => {
    row.begin = cpu();
    const native = channels.map(({ log }) => ({ watch: log.watchPid, send: log.senders[0].pid }));
    console.log("begin", row.begin.utc, row.begin.processes.map(p => [p.type, p.pid]), native);
  });
  ipc.on("cpu-end", () => {
    row.end = cpu();
    console.log("end", row.end.utc);
  });
  ipc.handle("publish", (_, slot, rgba) => {
    const arrivedAt = Date.now();
    const processing = now();
    const data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    if (data.length !== plan.width * plan.height * 4) throw new Error("Unexpected frame size");
    // Retain two snapshots before any marker is written, out of the measured interval.
    if (row.index === 1 && poses.length < 2 && slot >= (0.5 + poses.length) * fps) {
      poses.push({ slot, bytes: Buffer.from(data) });
    }
    const dual = channels.length === 2;
    const restartAt = dual ? (warmupMs / 1000 + 2) * fps : Infinity;
    channels[0].publish(slot, dual ? Buffer.from(data) : data, restartAt);
    if (dual) channels[1].publish(slot, data, Infinity);
    return { arrivedAt, returnedAt: Date.now(), mainMs: now() - processing };
  });
  ipc.handle("finish", async (_, result) => {
    await Promise.all(channels.map(c => c.finish()));
    row.channels = channels.map(c => c.log);
    row.poses = poses.map(({ slot, bytes }, index) => {
      const file = "pose-" + index + ".rgba";
      writeFileSync(file, bytes);
      return { slot, file };
    });
    writeFileSync("leg-" + row.index + ".json", JSON.stringify({ ...row, ...result }));
  });
  ipc.once("complete", () => app.exit(0));
}
