import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { bounded, coverage, guard } from "./common.mjs";
import { openHost, recovery, steady } from "./host.mjs";
import { collectProcesses, confirmChannel, confirmExit, neutralBounds, observeSocket, openPartner, progress,
  progressAfterExit, verifyPeer, verifyView } from "./partner.mjs";

test("CDP process snapshots retain replaced children and only probe exit with signal zero", async () => {
  const seen = new Set();
  const base = process.pid + 10;
  const snapshot = types => collectProcesses({ send(method) {
    assert.equal(method, "SystemInfo.getProcessInfo");
    return { processInfo: types.map(([type, id]) => ({ type, id: base + id })) };
  } }, seen);
  const common = [["browser", 1], ["GPU", 2], ["renderer", 3]];
  await snapshot([...common, ["utility", 4]]);
  await snapshot([...common, ["utility", 5]]);
  assert.equal(seen.size, 5);
  const checked = [];
  await confirmExit(seen, (id, signal) => {
    assert.equal(signal, 0);
    checked.push(id);
    throw Object.assign(Error(), { code: "ESRCH" });
  });
  assert.deepEqual(checked, [...seen]);
  await assert.rejects(confirmExit(seen, () => true, 0), /still present/);
  await assert.rejects(confirmExit(seen, () => { throw Object.assign(Error(), { code: "EPERM" }); }));
  await assert.rejects(snapshot(common.slice(0, 2)), /Incomplete/);
  await assert.rejects(snapshot([...common, ["utility", 1]]), /Invalid/);
});

const name = "RiggingLab-Stage-test-00000000-0000-4000-8000-000000000000";
const expected = { name, browser: { preferredPort: 51888, token: "a".repeat(43) },
  channel: { preferredPort: 52888, token: "b".repeat(43) } };
const frame = { pixelWidth: 1080, pixelHeight: 1920 };
function peer() {
  return {
    outputs: { senderName: name, frame, browser: { enabled: true, state: "running" },
      spout2: { enabled: false, state: "stopped" } },
    web: { port: 51888, browserSourceUrl: "http://127.0.0.1:51888/stage?token=" + expected.browser.token,
      state: "running", connectedClientCount: 1, runtimeExport: { loaded: true, summary: { packageId: "fixture" } },
      stageDisplayState: { frame, stageView: { transform: {} } } },
    control: { available: true, connection: { kind: "connected", protocolVersion: 1 },
      endpointUrl: "ws://127.0.0.1:52888/channel?token=" + expected.channel.token,
      recentEvents: [{ kind: "accepted", slotId: "head-horizontal", value: 0.4 }, { kind: "connected" }] }
  };
}

test("reject normal slots before any process, IPC, or network operation", async () => {
  let touched = false;
  const control = { evaluate() { touched = true; } };
  await assert.rejects(openPartner({ control, slot: "autonomous-default" }), /partner startup/);
  await assert.rejects(openHost({ slot: "tracking-default" }), /host startup/);
  assert.equal(touched, false);
});

test("do not forward navigation errors, tokens or arbitrary file paths", async () => {
  await assert.rejects(guard("sample", () => { throw Error(peer().web.browserSourceUrl); }),
    { message: "Isolated observation failed: sample" });
  await assert.rejects(bounded(() => new Promise(() => {}), 10), /timeout/);
});

test("match both private endpoints and reject a second output, redirect, port fallback or unknown client", () => {
  verifyPeer(peer(), expected, true);
  for (const change of [
    p => p.outputs.senderName = "RiggingLab-Stage-autonomous-default",
    p => p.outputs.spout2.enabled = true,
    p => p.web.connectedClientCount++,
    p => p.web.browserSourceUrl += "&unexpected",
    p => p.web.browserSourceUrl = p.web.browserSourceUrl.replace("127.0.0.1", "localhost"),
    p => p.web.port++,
    p => p.control.endpointUrl = p.control.endpointUrl.replace(expected.channel.token, expected.browser.token),
    p => p.control.connection.kind = "open"
  ]) {
    const p = peer();
    change(p);
    assert.throws(() => verifyPeer(p, expected, true));
  }
});

test("renderer and live counters must advance on one client, with no control reconnect", () => {
  const start = { time: 100, client: 1, renders: 5, live: 4, frames: 15 };
  const end = { time: 1100, client: 1, renders: 65, live: 64, frames: 75 };
  assert.equal(progress(start, end).renderFps, 60);
  for (const field of ["time", "renders", "live", "frames"]) {
    assert.throws(() => progress(start, { ...end, [field]: start[field] }));
  }
  assert.throws(() => progress(start, { ...end, client: 2 }));
  const { control } = peer();
  confirmChannel(control, 1);
  control.recentEvents.push({ kind: "disconnected" });
  assert.throws(() => confirmChannel(control, 1));
});

test("saved camera stays exact while Stage Presence moves within the configured squared gain", () => {
  const expected = { coordinateSpace: "stage-frame-center-v2", zoomScale: 2, pan: { x: 4, y: -9 } };
  const presence = { stagePresenceEnabled: true, tones: { strength: 0.5 } };
  const { web } = peer();
  const check = (delta, x, y, base = expected) => {
    web.stageDisplayState.stageView.transform = { ...expected, zoomScale: 2 + delta,
      pan: { x: 4 + 540 * delta + x, y: -9 + 960 * delta + y } };
    verifyView({ base, presence, web }, expected);
  };
  check(0.075, 50, 0);
  check(-0.075, -50, 0);
  assert.throws(() => check(0.076, 0, 0));
  assert.throws(() => check(0, 51, 0));
  assert.throws(() => check(0.01, 0, 0.01));
  assert.throws(() => check(0, 0, 0, { ...expected, zoomScale: 2.01 }));
  presence.stagePresenceEnabled = false;
  check(0, 0, 0);
  assert.throws(() => check(0, 0.01, 0));
});

test("after tracking exit a fresh pair of advancing diagnostics and socket counts is required", async () => {
  const before = { time: 100, client: 1, renders: 5, live: 4, frames: 15 };
  const baseline = { time: 1100, client: 1, renders: 65, live: 64, frames: 75 };
  const end = { time: 1600, client: 1, renders: 95, live: 94, frames: 105 };
  const run = last => {
    let calls = 0;
    return progressAfterExit(async () => calls++ ? last : baseline, before, 40);
  };
  assert.equal((await run(end)).interval.durationMs, 500);
  await assert.rejects(run(baseline));
  await assert.rejects(run({ ...end, client: 2 }));
  for (const field of ["time", "renders", "live", "frames"]) {
    await assert.rejects(run({ ...end, [field]: baseline[field] }));
  }
});

test("neutral Stage Y and relative zoom apply even when Stage Presence is off", () => {
  const base = { coordinateSpace: "stage-frame-center-v2", zoomScale: 2, pan: { x: 4, y: -9 } };
  const presence = { stagePresenceEnabled: false, tones: { strength: 0.5 } };
  const { web } = peer();
  const clips = ["sustained", "temporary"].map(mode => ({
    mode, stageAxes: { y: "target", scale: "relative" }, clip: { stage: {
      scale: [[0, 1], [400, 1.1]], y: [[0, 0], [400, 10]]
    } }
  }));
  const bounds = neutralBounds(clips);
  const check = (ratio, x, y) => {
    const delta = (ratio - 1) * base.zoomScale;
    web.stageDisplayState.stageView.transform = { ...base, zoomScale: base.zoomScale * ratio,
      pan: { x: 4 + 540 * delta + x, y: -9 + 960 * delta + y } };
    verifyView({ base, presence, web }, base, bounds);
  };
  check(1.21, 0, 10);
  assert.throws(() => check(1.21, 0.5, 10));
  assert.throws(() => check(1.24, 0, 10));
  assert.throws(() => check(1, 0, 20));
  assert.throws(() => neutralBounds(undefined));
  clips[0].clip.stage.scale[0][1] = 0;
  assert.throws(() => neutralBounds(clips));
});

test("passive socket counter distinguishes live messages from heartbeats, clears and reconnects", () => {
  let clock = 0;
  const location = new URL(peer().web.browserSourceUrl);
  const window = {}, sent = [];
  runInNewContext("(" + observeSocket.toString() + ")()", {
    URL, WebSocket: class extends EventTarget { send(data) { sent.push(data); } },
    performance: { now: () => clock }, window, location
  });
  const endpoint = "ws://" + location.host + "/ws" + location.search + "&v=2";
  const ws = new window.WebSocket(endpoint);
  ws.dispatchEvent(new Event("open"));
  for (const type of ["live-parameter-frame", "browser-source-server-heartbeat",
    "live-parameter-frame", "live-parameter-cleared"]) {
    clock += 15;
    ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type }) }));
  }
  for (const renderCount of [4, 4, 10]) {
    clock += 500;
    ws.send(JSON.stringify({ type: "browser-source-renderer-diagnostics", renderStatus: "rendering",
      renderMetrics: { renderCount } }));
  }
  assert.equal(sent.length, 3);
  ws.dispatchEvent(new Event("close"));
  new window.WebSocket(endpoint).dispatchEvent(new Event("open"));
  assert.throws(() => new window.WebSocket(endpoint.replace("127.0.0.1", "localhost")));
  assert.deepEqual({ ...window.receiverStats }, {
    frames: 2, largestGapMs: 30, last: 45, opens: 2, closes: 1, cleared: 1, errors: 1,
    renders: 10, lastAdvance: 1560, largestRenderReportGapMs: 1000
  });
});

test("transparent black, partial and opaque coverage plus edge contact", () => {
  const data = Buffer.from([0, 0, 0, 0, 200, 0, 0, 50, 255, 255, 255, 255]);
  const size = { width: 3, height: 1 };
  assert.deepEqual(coverage(data, size), { transparent: 1, partial: 1, opaque: 1, aboveAlpha: 1,
    margins: { left: 1, top: 0, right: 0, bottom: 0 } });
  assert.throws(() => coverage(Buffer.alloc(12), size));
  data[0] = 1;
  assert.throws(() => coverage(data, size));
});

test("last old poll and first visible new poll bound the gap, including initial transparent frames", () => {
  const before = { qpcTicks: 10, connection: 1 };
  const mark = { qpcTicks: 20 };
  const after = { qpcTicks: 110, connection: 2 };
  const polls = [[10, 1], [25, 1], [45, 2, true], [95, 2], [110, 2]]
    .map(([tick, connection, zero]) => ({ tick, row: { connection, zero } }));
  const log = [{ qpcTicks: 30, type: "absent" }, { qpcTicks: 45, zero: true }];
  const check = () => recovery({ polls, log, hz: 1000 }, before, mark, after);
  assert.deepEqual(check(), { lastOldToFirstNewMs: 70, markToFirstNewMs: 75, unavailableMs: 65,
    observedAbsent: true, observedBlank: true });
  log.push({ qpcTicks: 100, zero: true });
  assert.throws(check);
  log.length = 0;
  polls.splice(2, 1);
  assert.equal(check().unavailableMs, null);
  after.connection++;
  assert.throws(check);
});

function timing() {
  return {
    capture: { qpcTicks: 1000, qpcFrequency: 1000, connection: 1 },
    log: [1000, 1501, 1510, 2001, 6501].map(t => ({
      type: "frame", qpcTicks: t, connection: 1, changed: t === 1501 || t === 2001
    })),
    pollsCsv: "qpcTicks,qpcFrequency,connection,frame\n" +
      [1000, 1501, 1510, 2001, 6501].map(t => t + ",1000,1,0").join("\n"),
    senderCsv: "qpcTicks,qpcFrequency,sequence,dropped\n" +
      [990, 1500, 2000, 6500].map((t, i) => t + ",1000," + (i + 1) + ",0").join("\n"),
    renderCsv: "qpcTicks,qpcFrequency,outputActive,pixelWidth,pixelHeight,previewVisible\n" +
      [988, 1498, 1998, 6500].map(t => t + ",1000,1,1080,1280,1").join("\n")
  };
}

test("five-second half-open QPC interval counts unique transfers only", () => {
  const result = steady(timing());
  assert.equal(result.received.count, 2);
  assert.equal(result.rendered.count, 1);
  assert.equal(result.sent.fps, 0.4);
  assert.equal(result.samplesChanged, 2);
  for (const change of [
    t => t.log[1].zero = true,
    t => t.log[1].file = "capture",
    t => t.log[2].changed = true,
    t => t.pollsCsv = t.pollsCsv.replace("2001,1000,1", "2001,1000,2"),
    t => t.senderCsv = t.senderCsv.replace("6500,1000,4", "6499,1000,4"),
    t => t.renderCsv = t.renderCsv.replace("1998,1000,1", "1998,1000,0")
  ]) {
    const sample = timing();
    change(sample);
    assert.throws(() => steady(sample));
  }
});

test("idle 2D holds a visible texture without new transmissions", () => {
  const sample = timing();
  sample.renderCsv = undefined;
  sample.senderCsv = sample.senderCsv.split("\n").slice(0, 2).join("\n");
  assert.throws(() => steady(sample));
  sample.log.forEach(row => row.changed = false);
  assert.deepEqual(steady(sample), { durationMs: 5000, samplesChanged: 0, noTransfers: true,
    pollCount: 3, maxPollGapMs: 4499 });
  sample.pollsCsv = "qpcTicks,qpcFrequency,connection,frame\n1000,1000,1,0\n6400,1000,1,0\n6501,1000,1,0";
  assert.equal(steady(sample).maxPollGapMs, 4900);
  sample.pollsCsv = sample.pollsCsv.replace("6400,1000,1,0\n", "");
  sample.log = sample.log.filter(row => row.qpcTicks === 1000 || row.qpcTicks === 6501);
  assert.throws(() => steady(sample), /Missing or interrupted receiver polls/);
});
