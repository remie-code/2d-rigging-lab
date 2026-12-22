// Windows only. Uses the generated, identity-checked fixture exclusively.
// No game, desktop or external service. Do not log pixels, OCR text or titles.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fixture } from "./fixture.mjs";
import { createVenueWindowCapture } from "../../src/cockpit/venue/window-capture.mjs";
import { createWgcCapture } from "../../src/eyes/wgc-capture.mjs";
import { createVisualObservation } from "../../src/eyes/visual-observation.mjs";
import { createVisualIntuition } from "../../src/visual-intuition/visual-intuition.mjs";
import { createGameDialogueOcrScheduler } from "../../src/eyes/game-dialogue-ocr-scheduler.mjs";
import { recognizeScreenText } from "../../src/eyes/windows-ocr.mjs";
import { distribution, memory, cpuMs } from "../visual-intuition-metrics.mjs";

const phaseMs = 20_000;
const paintMs = 80;
const foregroundMs = 347;
const historySettings = { frameCount: 3, intervalMs: 500 };
const marker = tick => "marker " + Buffer.from("テスト画面 " + String(tick).padStart(5, "0") +
  "\n\n画面を確認しています。\n" + "■".repeat(1 + tick % 24)).toString("base64");

// A private handle to just our WGC helper. CPU in core-ms (not normalized by
// machine core count), working set in bytes. Never enumerate unrelated PIDs.
async function monitor(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `$ErrorActionPreference = "Stop"; $p = Get-Process -Id ${pid}
    $before = $p.TotalProcessorTime.TotalMilliseconds
    $watch = [Diagnostics.Stopwatch]::StartNew()
    [Console]::WriteLine("ready")
    [void][Console]::ReadLine()
    $p.Refresh()
    [pscustomobject]@{ cpuMs = $p.TotalProcessorTime.TotalMilliseconds - $before
      elapsedMs = $watch.ElapsedMilliseconds
      rss = $p.WorkingSet64
      lifetimePeakRss = $p.PeakWorkingSet64 } | ConvertTo-Json -Compress`
  ], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  const closed = new Promise(resolve => child.once("close", resolve));
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.on("error", () => {});
  child.once("error", () => child.stdout.destroy());
  const timer = setTimeout(() => child.kill(), phaseMs + 10_000);
  const stop = async () => { child.stdin.end(); await closed; clearTimeout(timer); };
  if ((await replies.next()).value !== "ready") {
    await stop();
    throw new Error("WGC meter unavailable");
  }
  return {
    stop,
    async result() {
      child.stdin.end("\n");
      const line = await replies.next();
      assert.equal(await closed, 0);
      return JSON.parse(line.value);
    }
  };
}

async function measure(f, intuition, ocr) {
  const { title, key } = f.initial;
  const events = {}, errors = {}, timestamps = new Set();
  const fireWait = [], ocrWait = [], ocrElapsed = [], tickWait = [], tickProcess = [], intervals = [];
  const count = (bucket, name) => { bucket[name] = (bucket[name] ?? 0) + 1; };
  const ages = [], missingAges = [];
  const previousGray = new Uint8Array(320 * 180), changedPixels = [];
  let capturedAt = null, age = null, run = 0, longestRun = 0, eligible = 0;
  let camera, meter, delivered = 0, gaps = 0, last = null, lastTick = -1, ocrLines = 0;
  let counted = false, native = 0, sampled = 0, nativeFailures = 0;
  const venue = createVenueWindowCapture({
    cameraOptions: {
      resolveTarget(requested) {
        assert.equal(requested, title);
        return { target: f.initial };
      },
      createCamera(target, options) {
        assert.equal(target.pid, f.initial.pid);
        assert.equal(target.hwnd, f.initial.hwnd);
        assert.equal(target.key, key);
        assert.ok(!camera, "unexpected WGC restart");
        camera = createWgcCapture(target, options);
        return {
          ...camera,
          async capture(request) {
            if (counted) {
              native++;
              if (request.sample) sampled++;
            }
            const frame = await camera.capture(request);
            if (counted && frame.error) nativeFailures++;
            return frame;
          }
        };
      }
    }
  });
  const detector = createVisualIntuition();
  const observation = createVisualObservation({
    nowImpl() {
      const now = Date.now();
      // The first clock read after each capture is the freshness check.
      if (capturedAt !== null && age === null) age = now - capturedAt;
      return now;
    },
    async captureImpl(name, opts) {
      const before = performance.now();
      const frame = await venue.captureForObservation(name, opts);
      if (counted) {
        age = null;
        capturedAt = frame.capturedAtMs ?? null;
        tickWait.push(performance.now() - before);
        if (frame.error) count(errors, "observation-" + frame.error.kind);
        else {
          assert.equal(frame.windowIdentity, key);
          timestamps.add(frame.capturedAtMs);
        }
      }
      return frame;
    },
    onTick({ tick, gray, images }) {
      const now = performance.now();
      if (last !== null) intervals.push(now - last);
      last = now;
      if (tick !== lastTick + 1) run = 0;
      lastTick = tick;
      if (age !== null) ages.push(age);
      if (gray) {
        delivered++;
        run++;
        longestRun = Math.max(longestRun, run);
        if (run >= 34) eligible++; // 30 + 3 differences require 34 frames.
        if (run > 1) {
          let changed = 0;
          for (let i = 0; i < gray.length; i++) if (previousGray[i] !== gray[i]) changed++;
          changedPixels.push(changed);
        }
        previousGray.set(gray);
      } else {
        gaps++;
        missingAges.push(age);
        run = 0;
      }
      const processStart = performance.now();
      const { started, confirmed } = detector.observe(tick, gray);
      if (confirmed) {
        count(events, "confirmed");
        if (images.confirm(confirmed.startTick, confirmed.retained)) images.clearPending();
      }
      if (started) images.begin(started.startTick);
      tickProcess.push(performance.now() - processStart);
    },
    onReset({ keepExperience }) {
      if (counted) count(events, "reset");
      if (keepExperience) detector.resetShortTerm();
      else detector.reset();
    },
    onError() { count(errors, "observer"); }
  });
  let recognition;
  const scheduler = createGameDialogueOcrScheduler({
    async captureImpl(name, opts) {
      const before = performance.now();
      const frame = await venue.captureForOcr(name, opts);
      if (frame.error) count(errors, "ocr-capture-" + frame.error.kind);
      else {
        assert.equal(frame.windowIdentity, key);
        ocrWait.push(performance.now() - before);
      }
      return frame;
    },
    async recognizeImpl(image, opts) {
      const before = performance.now();
      recognition = recognizeScreenText(image, opts);
      const result = await recognition;
      if (result.error) count(errors, "ocr-" + result.error.kind);
      else {
        ocrElapsed.push(performance.now() - before);
        ocrLines += result.lines.length;
      }
      return result;
    }
  });

  try {
    await f.send(marker(0));
    venue.visionHistory.setSource(1, title, historySettings);
    const warm = await venue.visionHistory.capture(title);
    assert.equal(warm.error?.kind, undefined, "fixture capture failed");
    assert.equal(warm.windowIdentity, key);
    assert.equal(warm.width, 1024);
    meter = await monitor(camera.pid);
    const initialMemory = memory();
    const cpu = process.cpuUsage();
    const start = performance.now();
    counted = true;
    if (intuition) observation.setSource(1, title);
    if (ocr) scheduler.setSource({ addGameScreen() {} }, title);
    const until = async offset => sleep(Math.max(0, start + offset - performance.now()));
    // Stagger normal requests across different phases of 100/500/1000 ms.
    const paint = async () => {
      for (let i = 1; i * paintMs < phaseMs; i++) {
        await until(i * paintMs);
        await f.send(marker(i));
      }
    };
    const foreground = async () => {
      for (let offset = 37; offset < phaseMs - 150; offset += foregroundMs) {
        await until(offset);
        const before = performance.now();
        const image = await venue.visionHistory.capture(title);
        if (image.error) count(errors, "foreground-" + image.error.kind);
        else {
          assert.equal(image.windowIdentity, key);
          assert.ok(image.isCurrent());
          fireWait.push(performance.now() - before);
        }
      }
    };
    const jobs = await Promise.allSettled([paint(), foreground(), until(phaseMs)]);
    counted = false;
    const elapsedMs = performance.now() - start;
    const nodeCpuMs = cpuMs(cpu);
    const endMemory = memory();
    observation.stop();
    scheduler.setSource(null, null);
    const helper = await meter.result();
    await recognition;
    for (const job of jobs) if (job.status === "rejected") throw job.reason;
    return {
      intuition, ocr, elapsedMs, nodeCpuMs, initialMemory, endMemory, helper, native, sampled,
      nativeFailures, events, errors, foregroundMs: distribution(fireWait),
      ocrCaptureMs: distribution(ocrWait), ocrRecognitionMs: distribution(ocrElapsed), ocrLines,
      observation: intuition ? {
        lastTick, delivered, gaps, skipped: lastTick + 1 - delivered - gaps,
        longestRun, eligibleTicks: eligible, changedPixels: distribution(changedPixels),
        changedPairs: changedPixels.filter(n => n > 0).length,
        missingAges, negativeAgeCount: ages.filter(a => a < 0).length,
        minAgeMs: Math.min(...ages), maxAgeMs: Math.max(...ages),
        nominalTicks: phaseMs / 100, distinctTimestamps: timestamps.size,
        hz: delivered * 1000 / elapsedMs,
        captureMs: distribution(tickWait), processMs: distribution(tickProcess), intervalMs: distribution(intervals)
      } : null
    };
  } finally {
    counted = false;
    scheduler.setSource(null, null);
    observation.stop();
    await recognition;
    await meter?.stop();
    await venue.visionHistory.stop();
    if (camera) await camera.closed;
  }
}

const f = await fixture();
const phases = [];
try {
  await f.send("large");
  const conditions = process.argv.includes("--diagnose") ? [[true, false]] :
    [[false, false], [true, false], [true, true], [false, true]];
  for (const [intuition, ocr] of conditions) {
    const result = await measure(f, intuition, ocr);
    phases.push(result);
    console.error("Completed", { intuition, ocr, requests: result.foregroundMs.count, errors: result.errors });
  }
} finally {
  await f.stop();
}
console.log(JSON.stringify({
  node: process.version, phaseMs, paintMs, foregroundMs, historySettings,
  fixture: "1280x720 synthetic text", phases
}, null, 2));
