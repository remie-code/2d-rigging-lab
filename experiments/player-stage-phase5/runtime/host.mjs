import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { imageDifference } from "../../player-stage-phase3/frame/w3/evidence.mjs";
import { inspectMonitor } from "../../player-stage-phase3/frame/w4/check-monitor.mjs";
import { recovery, steady } from "../../player-stage-phase4/verify/observe/host.mjs";
import { coverage, direct, ensure, guard } from "../../player-stage-phase4/verify/observe/common.mjs";
import { scope } from "./guard.mjs";
import { receiver, size } from "./monitor.mjs";
import { obs } from "./obs.mjs";

const labels = { initial: "before", three: "unity", returned: "returned", restart: "restarted" };

function finish(stream, dir, name, restart, owners, observer) {
  const pollsCsv = stream.read("polls.csv").toString("utf8");
  const log = stream.rows.map(row => row.label === "start-off" || observer && row.label?.startsWith("snapshot-")
    ? { ...row, label: undefined } : row);
  const monitor = inspectMonitor(restart ? "restarted" : "host", log, pollsCsv, stream.read, size);
  ensure(monitor.name === name && log.at(-1).connection === owners.size, "Unexpected reconnection");
  if (observer) return { captured: owners.size, released: true };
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

export function openHost({ slot, dir, observe }) {
  return guard("host startup", async () => {
    const { name, restart } = scope(slot, dir);
    const stream = await receiver(slot, dir);
    let observer;
    try {
      // A stationary 2D sender need not submit another frame. Arm the OBS
      // sources before the Player launches and sends the first texture.
      observer = observe ? obs(slot, dir, stream) : null;
      await observer?.start();
    } catch (error) {
      try { await observer?.close(); }
      finally { await stream.stop(); }
      throw error;
    }
    const owners = new Map();
    let closing;
    async function close() {
      try { await observer?.close(); }
      finally {
        try { await stream.request("absent", restart ? "restarted-off" : "host-off"); }
        finally { await stream.stop(); }
      }
      ensure(owners.size === (restart ? 1 : 3), "Incomplete sequence");
      return finish(stream, dir, name, restart, owners, observer);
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
        if (observer) await observer.capture(capture);
        else await delay(6000);
        // Match the Phase 3 restart sequence. This is a second steady-state
        // image, not evidence about when the partner closes.
        if (restart) {
          const second = await stream.request("frame", "after-partner");
          ensure(!second.zero && second.connection === capture.connection, "Restart interrupted");
          coverage(stream.read(second.file), size);
        }
        return { ...size, ownerPid, connection: capture.connection, pixels };
      }),
      stopObserver: () => observer?.close(),
      close: () => closing ??= guard("host shutdown or trace validation", close)
    };
  });
}
