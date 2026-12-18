import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { base, check, createRun, digest, regular } from "../runtime/guard.mjs";
import { bounded, coverage } from "../observe/common.mjs";

const dimensions = { width: 1080, height: 1280 };
const labels = ["2d", "2d-after", "3d", "3d-after", "return", "return-after"];
const state = { absent: 0, busy: 1, blank: 2, visible: 3 };

export function binary(args) {
  const [mode, id, hash] = args;
  check(args.length === 3 && ["--once", "--watch"].includes(mode) &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) &&
    /^[a-f0-9]{64}$/.test(hash));
  const path = regular(join(base, "verify", id, "build/receiver.exe"));
  check(digest(readFileSync(path)) === hash);
  return { mode, path };
}

export function inspect(bytes) {
  check(bytes.length === dimensions.width * dimensions.height * 4);
  const pixels = coverage(bytes, dimensions);
  check(pixels.aboveAlpha > 0);
  return { ...dimensions, ...pixels };
}

export function interval(rows, hz, change) {
  check(Number.isSafeInteger(hz) && hz > 0 && rows.length > 1);
  const visible = rows.filter(row => row.state === state.visible);
  const start = rows[0], end = rows.at(-1);
  check(visible[0] === start && visible.at(-1) === end && start.connection > 0 &&
    end.connection === start.connection + Number(change));
  let largest = 0, busy = 0;
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], row = rows[i];
    check(row.tick > prev.tick && [prev.connection, prev.connection + 1].includes(row.connection));
    largest = Math.max(largest, row.tick - prev.tick);
    if (row.state === state.busy) busy++;
  }
  const ms = ticks => 1000 * ticks / hz;
  const summary = { observations: rows.length, busy, maxGapMs: ms(largest) };
  if (!change) {
    check(rows.every(row => row.state === state.visible || row.state === state.busy));
    return summary;
  }
  const last = visible.findLast(row => row.connection === start.connection);
  const first = visible.find(row => row.connection === end.connection);
  const gap = rows.filter(row => row.tick > last.tick && row.tick < first.tick);
  const missing = gap.find(row => row.state === state.absent);
  return { ...summary, previousToNextMs: ms(first.tick - last.tick),
    missingToNextMs: missing ? ms(first.tick - missing.tick) : null,
    blankSample: gap.some(row => row.state === state.blank) };
}

export function snapshot(rows, hz, prior, current, initial, index) {
  check(index >= 0 && index < labels.length && rows.at(-1).state === state.visible);
  const change = index === 2 || index === 4;
  const gap = index ? interval(rows, hz, change) : null;
  const identical = index ? current.equals(prior) : null;
  if (index) check(change ? !identical : identical);
  if (index >= 4) check(current.equals(initial));
  return { label: labels[index], ...inspect(current), identical, gap };
}

async function monitor(path, dir, mode) {
  const child = spawn(path, ["--watch"], { cwd: dir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const closed = new Promise(resolve => child.once("close", code => resolve(code)));
  const rows = [];
  let hz, failed = false, closing = false, next = 0, pending = false;
  let prior, initial;
  const log = (file, row) => appendFileSync(join(dir, file), JSON.stringify(row) + "\n");
  const lines = createInterface({ input: child.stdout });
  const fail = () => { failed = true; };
  for (const stream of [child, child.stdin, lines, child.stdout, child.stderr]) stream.on("error", fail);
  child.stderr.on("data", fail);
  child.on("close", () => { if (!closing) fail(); });
  lines.on("line", line => {
    try {
      const row = JSON.parse(line);
      if (!hz) {
        check(Number.isSafeInteger(row.ready) && row.ready > 0);
        hz = row.ready;
        console.log("receiver ready");
      } else {
        check(Number.isSafeInteger(row.tick) && row.tick > (rows.at(-1)?.tick ?? 0) &&
          Number.isInteger(row.connection) && row.connection >= 0 && Object.values(state).includes(row.state) &&
          Number.isInteger(row.file) && row.file >= 0);
        rows.push(row);
        if (row.file) {
          check(pending && row.file === next + 1);
          const raw = regular(join(dir, "raw-" + row.file + ".rgba"));
          const bytes = readFileSync(raw);
          const summary = snapshot(rows, hz, prior, bytes, initial, next);
          const target = join(dir, labels[next] + ".rgba");
          check(!existsSync(target));
          renameSync(raw, target);
          log("summary.jsonl", summary);
          console.log(JSON.stringify(summary));
          if (!next) initial = bytes;
          prior = bytes;
          next++;
          pending = false;
          rows.splice(0, rows.length - 1);
        }
      }
      log("polls.jsonl", row);
    } catch { fail(); }
  });
  let quit = false, request;
  const input = mode === "--watch" ? createInterface({ input: process.stdin }) : null;
  input?.on("line", command => {
    if (command === "quit") quit = true;
    else if (command !== labels[next] || request || pending) fail();
    else request = command;
  });
  input?.on("close", () => { quit = true; });
  try {
    let deadline = performance.now() + 15000;
    while (!failed && !quit) {
      if (mode === "--once" && next === 2) break;
      if ((!hz || pending) && performance.now() > deadline) fail();
      if (hz && !pending && (request || mode === "--once")) {
        if (mode === "--once") await delay(next ? 600 : 400);
        pending = true;
        deadline = performance.now() + 15000;
        child.stdin.write("capture\n");
        request = null;
      }
      await delay(25);
    }
    check(!failed && next === (mode === "--once" ? 2 : labels.length) && !pending);
  } finally {
    closing = true;
    input?.close();
    process.stdin.pause();
    if (child.stdin.writable) child.stdin.end("quit\n");
    try { check(await bounded(() => closed, 5000) === 0 && !failed); }
    catch {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await bounded(() => closed, 5000);
      throw Error("Receiver shutdown failed");
    }
  }
}

if (import.meta.main) {
  try {
    const { mode, path } = binary(process.argv.slice(2));
    const run = createRun();
    const dir = join(run, "spout");
    mkdirSync(dir);
    console.log("Receiver run", basename(run));
    await monitor(path, regular(dir, true), mode);
    console.log("complete");
  } catch {
    console.error("Receiver failed or observation incomplete");
    process.exitCode = 1;
  }
}
