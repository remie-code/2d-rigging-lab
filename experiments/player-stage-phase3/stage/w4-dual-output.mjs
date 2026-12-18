import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { assertPrivateExecutable } from "../../player-2d-spout/stage-guards.mjs";
import { validateSender } from "../frame/receiver/check.mjs";
import { createReceiver } from "../frame/receiver/receiver.mjs";
import { sha, until } from "./w3-player.mjs";
import { button, choose, displayed } from "./w4-dual-common.mjs";

export const size = { width: 1080, height: 1920 };
const outputs = control => control.evaluate(() => window.runtimePlayer.outputs.getStatus());
const browser = control => control.evaluate(() => window.runtimePlayer.browserSource.getStatus());
const matches = (entry, enabled) => entry.enabled === enabled &&
  entry.state === (enabled ? "running" : "stopped") && !entry.error && !entry.settingsError;

const helpers = new Map([
  ["9f8b25ad74b22522a34a2b8bf5f06d04397892f8d83c91de649346974dc5ba00", "w4"],
  ["7091297cdd3be3242d48d7281b419219a05efe074324e60a677ae6b57c1ff3e4", "w4b"],
  ["c694766252aab1a24a2825777a9f2d275f5e05eb64521b653ce640a2b93b3c3b", "w4c"]
]);

export function isolatedHelper(appDir) {
  const helperPath = join(appDir, "resources/spout2/spout2-sender.exe");
  const hash = sha(helperPath);
  const generation = helpers.get(hash);
  assert(generation, "Unrecognised isolated helper");
  assertPrivateExecutable(helperPath, hash);
  return { helperPath, generation };
}

export async function inspect({ appDir, dir, name, record, dimensions = size }, present) {
  validateSender(name);
  const { helperPath } = isolatedHelper(appDir);
  const { stdout, stderr } = await promisify(execFile)(helperPath, ["inspect", name], {
    windowsHide: true, cwd: dir, timeout: 5000, maxBuffer: 4096
  });
  assert.equal(stderr.trim(), "");
  const result = JSON.parse(stdout);
  assert.deepEqual(result, present ? { state: "present", name, ...dimensions, dxgiFormat: 28 } : { state: "absent", name });
  record("inspected", result);
}

export async function setOutputs(session, web, spout, { preserved = false } = {}) {
  const { control, name, record, dimensions = size } = session;
  const expected = { browser: web, spout2: spout };
  const read = async () => {
    const status = await outputs(control);
    assert.equal(status.senderName, name);
    assert.equal(status.frameError, null);
    assert.equal(status.frame.pixelWidth, dimensions.width);
    assert.equal(status.frame.pixelHeight, dimensions.height);
    return status;
  };
  for (const [kind, enabled] of Object.entries(expected)) {
    const title = kind === "browser" ? "Browser Source" : "Spout2";
    if (!preserved && (await read())[kind].enabled !== enabled) {
      await button(control, (enabled ? "Start " : "Stop ") + title).click();
    }
    await until(async () => matches((await read())[kind], enabled), title + " ready", 30000);
  }
  const status = await read();
  assert(matches(status.browser, web) && matches(status.spout2, spout));
  const info = await browser(control);
  if (web) {
    assert(info.port && ![17308, 17309, 17310, 49983].includes(info.port));
  } else {
    assert(info.port === null && info.browserSourceUrl === null);
  }
  await inspect(session, spout);
  record("outputs", { web, spout, name, port: info.port });
}

export async function combinations(session, two, three) {
  const { name, record, control, preview } = session;
  const receiver = createReceiver({ name, ...isolatedHelper(session.appDir) });
  record("matrix-start", { directory: basename(receiver.directory) });
  await choose(control, three);
  for (const [web, spout] of [[false, false], [true, false], [true, true], [false, true]]) {
    const label = "matrix-" + Number(web) + Number(spout);
    await setOutputs(session, web, spout);
    const info = await browser(control);
    assert(!info.runtimeExport.loaded && info.latestFrame === null);
    if (spout) await receiver.capture(label, size);
    else await receiver.expectAbsent(label);
    assert((await preview("Inspect")).visible);
    await displayed(control, three);
    record("matrix-pass", { label, web, spout });
  }
  await setOutputs(session, false, false);
  await receiver.expectAbsent("matrix-final");
  await choose(control, two);
  await preview("Absent");
}

// A single client on the partner's real Browser Source. Record only sequence numbers and timestamps.
export async function partnerFeed({ control, record }) {
  const initial = await browser(control);
  const url = new URL(initial.browserSourceUrl);
  assert(url.protocol === "http:" && url.hostname === "127.0.0.1" && url.pathname === "/stage" &&
    Number(url.port) === initial.port && url.searchParams.has("token"));
  const id = initial.runtimeExport.summary.packageId;
  assert(id);
  url.protocol = "ws:";
  url.pathname = "/ws";
  url.searchParams.set("v", "2");
  const socket = new WebSocket(url);
  let error, count = 0, sequence = -1, resync = false, last, maxGapMs = 0;
  socket.addEventListener("message", event => {
    try {
      const message = JSON.parse(event.data);
      assert.equal(message.protocolVersion, 2);
      if (message.type === "runtime-export-resync") {
        assert(!resync && message.runtimeExport.summary.packageId === id);
        resync = true;
      } else if (message.type === "live-parameter-frame") {
        const frame = message.frame;
        assert(frame.runtimeExport.packageId === id && frame.sequence > sequence);
        const now = performance.now();
        if (last !== undefined) maxGapMs = Math.max(maxGapMs, now - last);
        last = now;
        sequence = frame.sequence;
        count++;
      } else if (["runtime-export-changed", "live-parameter-cleared"].includes(message.type)) {
        error = "partner model cleared";
      }
    } catch { error = "invalid partner frame"; }
  });
  socket.addEventListener("error", () => { error = "partner socket error"; });
  socket.addEventListener("close", () => { error = "partner socket closed"; });
  return {
    close: () => socket.close(),
    async check(label) {
      const start = count;
      await until(() => error || (resync && count >= start + 5), "partner live frames");
      const status = await browser(control);
      assert(status.browserSourceUrl === initial.browserSourceUrl && status.connectedClientCount === 1);
      assert.equal(status.runtimeExport.summary.packageId, id);
      const physiology = await control.evaluate(() => window.runtimePlayer.physiology.getStatus());
      assert(physiology.available && physiology.status === "ready" && physiology.runtimeExport.packageRevision === 844);
      assert.equal(physiology.runtimeExport.packageId, id);
      assert.equal(error, undefined);
      assert.equal(socket.readyState, WebSocket.OPEN);
      record("partner-live", { label, count, sequence, maxGapMs, port: initial.port });
    }
  };
}
