import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

export async function speech(dir, endpoint, record, venue, scenario) {
  const cli = resolve(import.meta.dirname, "../../../apps/soul/agent/scripts/verify-stage3d-speech.mjs");
  const acting = ["check", "acting", "check-all", "acting-all"].includes(scenario);
  const child = spawn(process.env.PROOF_NODE, acting ? [join(import.meta.dirname, "perform.mjs"), scenario] : [cli, venue, scenario], {
    cwd: dir, windowsHide: true, timeout: acting ? 120000 : 45000, stdio: ["pipe", "pipe", "ignore"]
  });
  const closed = once(child, "close");
  child.stdin.on("error", () => {});
  child.stdin.end(endpoint + "\n");
  let count = 0;
  for await (const line of createInterface({ input: child.stdout })) {
    const row = JSON.parse(line);
    const fields = {};
    for (const key of ["event", "venue", "atMs", "epochMs", "durationMs", "generation", "sectionIndex",
      "op", "result", "kind", "requestId", "scene", "take", "performanceId", "attentionTargetId",
      "clipId", "bodyRevision", "line"]) {
      const value = row[key];
      if (typeof value === "boolean" || Number.isFinite(value) ||
          (typeof value === "string" && /^[\w.-]{1,64}$/.test(value))) {
        fields[key] = value;
      }
    }
    if (row.event === "start") fields.timeline = row.timeline.map(({ timeMs, vowel, s }) => {
      assert(Number.isFinite(timeMs) && Number.isFinite(s) && /^[aiueo]$/.test(vowel));
      return { timeMs, vowel, s };
    });
    record("cockpit", { scenario, detail: fields });
    count++;
  }
  assert.equal((await closed)[0], 0, "Cockpit fixture failed");
  assert(count > 0);
}

export async function recordSpeech(dir, endpoint, record, acting = false, full = false) {
  const receiver = spawn(join(dir, "receiver/receiver.exe"), ["--watch"], {
    cwd: dir, windowsHide: true, timeout: 145000
  });
  const closed = once(receiver, "close");
  receiver.stdin.on("error", () => {});
  let pending = false, count = 0, failure;
  const lines = createInterface({ input: receiver.stdout });
  lines.on("line", line => {
    const row = JSON.parse(line);
    if (row.ready) record("receiver-clock", { hz: row.ready });
    if (typeof row.changed === "boolean") {
      const { tick, connection, state, changed } = row;
      record("poll", { tick, connection, state, changed });
    }
    if (!row.file) return;
    if (row.connection !== 1 || row.state !== 3 || row.file !== count + 1) failure = "Receiver discontinuity";
    record("capture", { file: row.file, tick: row.tick });
    count++;
    pending = false;
  });
  // Each raw frame writes 5.5 MB. Preserve the main comparison, then halve disk traffic.
  const started = performance.now();
  let skip = false;
  const timer = setInterval(() => {
    if (!full && acting && performance.now() - started >= 14000) {
      skip = !skip;
      if (skip) return;
    }
    if (pending || !receiver.stdin.writable) return;
    pending = true;
    receiver.stdin.write("capture\n");
  }, full ? 650 : 65);
  try {
    for (let i = 0; !count && i < 100; i++) await delay(50);
    assert(count, "No visible shared frame");
    await delay(800);
    if (acting) await speech(dir, endpoint, record, "stream", full ? "acting-all" : "acting");
    else {
      await speech(dir, endpoint, record, "stream", "all");
      await delay(900);
      await speech(dir, endpoint, record, "discord", "kill");
    }
    await delay(900);
  } finally {
    clearInterval(timer);
    receiver.stdin.write("quit\n");
    assert.equal((await closed)[0], 0, "Receiver did not stop normally");
    lines.close();
  }
  assert(!failure, failure);
  assert(count >= 30, "Insufficient captured frames");
}
