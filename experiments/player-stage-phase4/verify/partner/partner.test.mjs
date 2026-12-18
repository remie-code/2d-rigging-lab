import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { args, allowedHttp, ownership, peers, renderer, validate } from "./check.mjs";
import { emit, guardDocument, passiveSocket, readDiagnostics, requestKind } from "./run.mjs";

function saved() {
  return {
    lock: { pid: 17, role: "autonomousHost", acquiredAtIso: new Date(0).toISOString() },
    selected: { migration: { state: "complete" }, selectedModelId: "m",
      framing: { m: { coordinateSpace: "stage-frame-center-v2" } } },
    model: { modelId: "m", packageId: "package", kind: "2d" },
    outputs: { browser: "saved-on", spout: "saved-off" },
    obs: { defaultPorts: true, separateCredentials: true, cockpit: { matches: true },
      definitions: [{ role: "autonomousBrowser", matches: true, enabled: true, filters: 0 }] },
    browser: { preferredPort: 17309, token: "a".repeat(32) },
    channel: { preferredPort: 17310, token: "b".repeat(32) }
  };
}

test("only accept an explicit mode and a positive PID", () => {
  assert.deepEqual(args(["--single", "17"]), { single: true, pid: 17 });
  assert.equal(args(["--switch", "17"]).single, false);
  for (const values of [[], ["--single", "0"], ["--switch", "-5"], ["--single", "4", "extra"], ["--test", "4"]]) {
    assert.throws(() => args(values));
  }
});

test("slot, role, output, saved receivers and credentials all have to agree", () => {
  validate(saved(), 17);
  for (const mutate of [
    s => s.lock.pid++, s => s.lock.role = "trackingHost", s => s.selected.selectedModelId = "other",
    s => s.model.kind = "3d", s => s.outputs.browser = "saved-off", s => s.outputs.spout = "saved-on",
    s => s.obs.cockpit.matches = false, s => s.obs.definitions.push(...s.obs.definitions),
    s => s.obs.definitions[0].matches = false, s => s.obs.definitions[0].filters++,
    s => s.channel.token = s.browser.token, s => s.browser.preferredPort = 17308
  ]) {
    const value = saved();
    mutate(value);
    assert.throws(() => validate(value, 17));
  }
});

test("reject existing clients, unrelated TCP owner, PID reuse and missing Browser WebSocket", () => {
  const control = { browser: false, pid: 7 }, web = { browser: true, pid: 8, port: 51111 };
  const check = (stage, clients, created = "111") =>
    peers({ clients: clients.map(c => ({ state: 5, peerState: 5, ...c })), created }, "111", stage, new Set([8]), 7);
  check("idle", []);
  check("channel", [control]);
  check("live", [control, web, { browser: true, pid: 7 }]);
  assert.equal(check("closing", []), true);
  assert.equal(check("closing", [{ browser: true, pid: 7 }]), false);
  assert.throws(() => check("closing", [web]));
  assert.throws(() => check("closing", [{ browser: false, pid: 123 }]));
  for (const values of [
    ["idle", [control]], ["idle", [web]], ["channel", [control, web]], ["live", [control]],
    ["live", [control, control, web]], ["live", [control, web], "112"],
    ["live", [control, { browser: true, pid: 7 }]], ["live", [control, web, { browser: true, pid: 99 }]]
  ]) assert.throws(() => check(...values));
});

const control = { browser: false, pid: process.pid, state: 5, peerState: 5 };
const web = { ...control, browser: true, pid: process.pid + 1, port: 51111 };
const closing = { ...control, browser: true, state: 7, peerState: 8 };
const snapshot = (...clients) => ({ created: "111", clients });
function fixture(query, read = saved, browser = new Set([web.pid])) {
  const marks = [], timeouts = [];
  let now = 0;
  const inspect = ownership(17, saved(), browser, (name, data) => marks.push({ name, data }), {
    read, now: () => now, pause: async ms => { now += ms; },
    async query(pid, settings, timeout) {
      timeouts.push(timeout);
      return query(timeouts.length, ms => { now += ms; });
    }
  });
  return { inspect, marks, timeouts };
}

test("pin one or two live Chromium pairs and allow only a known second pair to finish", async () => {
  const other = { ...web, port: 52222 }, ending = { ...other, state: 7, peerState: 8 };
  const rows = [[other, web], [web, ending], [ending, web], [web], [web]];
  const { inspect, marks } = fixture(n => snapshot(control, ...rows[n - 1]));
  for (const row of rows) {
    await inspect("live");
    const data = marks.at(-1).data;
    assert.equal(data.established, row.filter(c => c.state === 5).length);
    assert.equal(data.finishing, row.filter(c => c.state === 7).length);
    assert(!JSON.stringify(data).includes(String(other.port)));
  }
});

test("reject changed, missing, additional, reopened and unverified Chromium pairs immediately", async () => {
  const other = { ...web, port: 52222 }, ending = { ...other, state: 7, peerState: 8 };
  const both = [web, other], half = [web, ending];
  for (const rows of [
    [half], [[web, web]], [[web, other, { ...web, port: 53333 }]], [[{ ...web, port: undefined }]],
    [[web], both], [both, [other, { ...web, pid: web.pid + 1 }]], [both, [{ ...web, port: 53333 }]],
    [both, [ending]], [both, [web, { ...ending, state: 6 }]], [both, [web, { ...ending, peerState: 7 }]],
    [both, half, both], [both, [web], half], [both, [web], both], [both, [web, { ...ending, pid: -1 }]]
  ]) {
    const { inspect, timeouts } = fixture(n => snapshot(control, ...rows[n - 1]), saved, new Set([web.pid, web.pid + 1]));
    for (let i = 1; i < rows.length; i++) await inspect("live");
    await assert.rejects(inspect("live"));
    assert.equal(timeouts.length, rows.length);
  }
  const browser = new Set([web.pid]);
  const { inspect } = fixture(() => snapshot(control, web), saved, browser);
  await inspect("live");
  browser.clear();
  await assert.rejects(inspect("live"));
});

test("only recheck positively paired test HTTP shutdowns while both live sockets stay established", async () => {
  for (const state of [6, 7, 8, 9, 10]) {
    const { inspect, marks, timeouts } = fixture(n => n === 1 ?
      snapshot(control, web, { ...closing, state }) : snapshot(control, web));
    await inspect("live");
    assert.deepEqual(timeouts, [15000, 4850]);
    assert.equal(marks.at(-1).data.retries, 1);
    assert.deepEqual(marks.find(m => m.name === "http-close").data,
      { owner: 1, endpoint: 1, state, peerState: 8, retries: 0 });
  }
  for (const clients of [
    [control, closing], [web, closing], [control, web, closing, { ...web, pid: 0 }],
    [control, web, { ...closing, pid: web.pid }], [control, web, { ...closing, pid: -1 }],
    [control, web, { ...closing, peerState: 11 }], [control, web, { ...closing, state: 4 }],
    [{ ...control, state: 7 }, web, closing], [control, { ...web, peerState: 8 }, closing],
    [control, web, { ...closing, state: undefined }], [control, web, closing, control]
  ]) {
    const { inspect, timeouts } = fixture(() => snapshot(...clients));
    await assert.rejects(inspect("live"));
    assert.equal(timeouts.length, 1);
  }
});

test("rechecks cannot extend the five-second limit or accept a changed process or settings", async () => {
  const first = snapshot(control, web, closing), last = snapshot(control, web);
  const timed = fixture((n, advance) => {
    if (n === 1) return first;
    advance(4850);
    return last;
  });
  await assert.rejects(timed.inspect("live"));
  assert.equal(timed.marks.at(-1).name, "http-timeout");
  const stuck = fixture(() => first);
  await assert.rejects(stuck.inspect("live"));
  assert.equal(stuck.timeouts.at(-1), 50);
  assert.equal(stuck.marks.at(-1).name, "http-timeout");
  const reused = fixture(n => n === 1 ? first : { ...last, created: "112" });
  await assert.rejects(reused.inspect("live"));
  assert.equal(reused.marks.at(-1).name, "creation");
  let reads = 0;
  const changed = fixture(() => first, () => ++reads === 1 ? saved() : { ...saved(), model: {} });
  await assert.rejects(changed.inspect("live"));
  assert.deepEqual(changed.marks.at(-1), { name: "settings-match", data: { retries: 1, field: 5 } });
  assert.equal(changed.timeouts.length, 1);
});

test("PowerShell failures report only whitelisted numeric codes without retry", async () => {
  for (const [stderr, name] of [["owner-5-0-0", "process"], ["owner-9-1-0", "listener"],
    ["owner-11-2-8", "tcp-query"], ["owner-13-3-999", "cim"], ["hidden", "cim"]]) {
    const { inspect, marks, timeouts } = fixture(() => { throw { stderr }; });
    await assert.rejects(inspect("live"));
    assert.equal(timeouts.length, 1);
    assert.equal(marks.at(-1).name, name);
    assert(!emit("diagnostics", marks.at(-1).data).includes("hidden"));
    if (name === "tcp-query") assert.deepEqual(marks.at(-1).data, { retries: 0, code: 11, endpoint: 2, state: 8 });
  }
});

test("allow same-origin production assets, status, stage and built-in diagnostic requests", () => {
  const stage = new URL("http://127.0.0.1:17309/stage?token=synthetic");
  const check = (path, method = "GET") => allowedHttp(new URL(path + stage.search, stage), method, stage);
  assert(check("/stage"));
  assert(check("/browser-source-assets/canvas.js"));
  assert(check("/runtime-export/status"));
  assert(check("/browser-source/client-diagnostics", "POST"));
  for (const path of ["//localhost:17309/stage", "//127.0.0.1:17308/stage",
    "/browser-source-dev-assets/module", "/channel", "/stage?override=1", "/runtime-export/payload"]) {
    assert(!check(path));
  }
  assert(!check("/stage", "POST"));
});

test("only flat same-origin JS and CSS GETs may omit a token for relative imports", () => {
  const stage = new URL("http://127.0.0.1:17309/stage?token=synthetic");
  const asset = "/browser-source-assets/";
  const permit = (path, method = "GET") => allowedHttp(new URL(path, stage), method, stage);
  assert(permit(asset + "chunk-X3.js"));
  assert(permit(asset + "stage.css"));
  for (const path of [asset + "a.js?token=different", asset + "a.js?x=1", asset + "a.js#other",
    asset + "a/child.js", asset + "a.js.map", asset + "style.css.json",
    "//localhost:17309" + asset + "a.js", "//127.0.0.1:17308" + asset + "style.css",
    "/stage", "/runtime-export/status", "/browser-source-dev-assets/a.js"]) {
    assert(!permit(path));
  }
  assert(!permit(asset + "stage.css", "POST"));
  assert(!permit("/browser-source/client-diagnostics", "POST"));
});

test("read-only control socket cannot send commands or connect elsewhere", () => {
  const contacts = [];
  class Fake { constructor(value) { contacts.push(value); } send() { contacts.push("sent"); } }
  const ReadOnly = passiveSocket(Fake, "test");
  assert.throws(() => new ReadOnly("other"));
  const socket = new ReadOnly("test");
  assert.throws(() => socket.send("command"));
  assert.deepEqual(contacts, ["test"]);
});

test("require continuous active socket, advancing renderer, frames and tail-inclusive gaps", () => {
  const first = { opens: 1, frames: 100, renders: 100, time: 1000, active: true };
  const next = { ...first, frames: 145, renders: 140, time: 2000, last: 1920, lastAdvance: 1400,
    largestGapMs: 33, largestRenderReportGapMs: 500 };
  assert.deepEqual(renderer(next, first), { durationMs: 1000, liveFrames: 45, renders: 40, renderFps: 40,
    maxArrivalGapMs: 80, maxRenderReportGapMs: 600 });
  for (const patch of [{ opens: 2 }, { closes: 1 }, { frames: 100 }, { renders: 100 }, { active: false },
    { errors: 1 }, { cleared: 1 }]) assert.throws(() => renderer({ ...next, ...patch }, first));
});

test("reject arbitrary strings in summaries", () => {
  const start = Date.now();
  const line = JSON.parse(emit("closed", { chromiumExited: 5, ok: true }));
  assert(line.utcMs >= start && line.utcMs <= Date.now());
  assert.throws(() => emit("initial", { token: "synthetic" }));
  assert.throws(() => emit("initial", { x: NaN }));
});

test("failure diagnostics retain only fixed request categories, numeric counters and flags", () => {
  for (const [path, kind] of [["/stage?token=hidden", "stage"], ["/browser-source-assets/hidden.js", "import"],
    ["/browser-source-assets/hidden.js?token=hidden", "script"], ["/runtime-export/payload", "payload"],
    ["/hidden", "other"]]) assert.equal(requestKind("http://127.0.0.1:17309" + path), kind);
  const snapshot = runInNewContext("(" + readDiagnostics.toString() + ")()", {
    window: { receiverStats: { opens: 1, renders: "hidden", hidden: 123 } },
    document: { querySelector() { return null; } }
  });
  const line = emit("diagnostics", { snapshot });
  assert(!line.includes("hidden"));
  assert.equal(snapshot.opens, 1);
  assert.equal(snapshot.renders, null);
  assert.equal(snapshot.canvas, false);
});

test("native document guard blocks redirects, altered destinations and repeated navigation before following", async () => {
  const stage = new URL("http://127.0.0.1:17309/stage?token=fixture");
  for (const [code, address, ok] of [[302, stage.href, false], [200, stage.origin, false], [200, stage.href, true]]) {
    let listener, blocked = false;
    const commands = [];
    const session = { on(name, fn) { listener = fn; }, async send(method) { commands.push(method); } };
    const accepted = await guardDocument({ newCDPSession: async () => session }, {}, stage, () => { blocked = true; });
    const event = { requestId: "1", request: { url: address, method: "GET" }, responseStatusCode: code };
    await listener(event);
    assert.equal(accepted(), ok);
    assert.equal(blocked, !ok);
    assert.deepEqual(commands, ["Fetch.enable", ok ? "Fetch.continueResponse" : "Fetch.failRequest"]);
    await listener(event);
    assert.equal(commands.at(-1), "Fetch.failRequest");
  }
});
