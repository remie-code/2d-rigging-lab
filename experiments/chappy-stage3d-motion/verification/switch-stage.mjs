import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { once } from "node:events";
import { realpathSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

// Capture the actual handle returned by this test's own spawn. Never operate by image name or PID.
export function ownChildren(dir, mode, record) {
  const native = join(dir, "player-3d/local/build/Stage3D.exe");
  const helper = join(dir, "runtime-player/native/spout2/out/production/spout2-sender.exe");
  const receiver = join(dir, "receiver/receiver.exe");
  const spawn = childProcess.spawn;
  const servers = net.Server.prototype.emit;
  const owned = [];
  const live = mode === "--live";
  const executable = live ? native : process.env.PROOF_NODE;
  const running = c => c.exitCode === null && c.signalCode === null && !c.killed;
  childProcess.spawn = (file, args, options) => {
    if (file !== native) {
      assert(file === process.env.PROOF_NODE || (live && (file === receiver || file === helper)), "Unisolated executable");
      return spawn(file, args, options);
    }
    assert(!owned.some(entry => running(entry.child)), "Overlapping 3D children");
    const index = owned.length + 1;
    const port = Number(args[args.indexOf("-stagePort")+1]);
    assert(Number.isInteger(port) && port > 0 && options.env.STAGE_TOKEN);
    if (live) assert.equal(realpathSync(native), native);
    const extra = live ? [] : [join(dir, "full.fixture.mjs"), "autonomous", join(dir, "fixture-" + index + ".jsonl")];
    const env = { ...options.env, STAGE_TEST_AUTONOMOUS_LOG: join(dir, "motion-" + index + ".csv") };
    const child = spawn(executable, [...extra, ...args], { ...options, env, windowsHide: true });
    owned.push({ child, index, port });
    record("spawn", { index, pid: child.pid, parent: process.pid });
    child.once("exit", code => record("exit", { index, pid: child.pid, code }));
    return child;
  };
  net.Server.prototype.emit = function(event, ...args) {
    if (event === "connection") {
      const socket = args[0];
      const peer = owned.at(-1);
      if (peer && socket.localPort === peer.port && socket.remoteAddress === "127.0.0.1") {
        const write = socket.write;
        socket.write = function(bytes, ...rest) {
          // Observe only server-to-child frames from the authenticated session.
          const msg = JSON.parse(bytes.toString());
          if (msg.type === "configure") {
            peer.socket = socket;
            record("configure", { index: peer.index });
          }
          if (msg.type === "autonomousFrame") {
            const { frameSeq, mouth } = msg.frame;
            peer.ready = true;
            record("input", { index: peer.index, frameSeq, open: mouth.open });
          }
          if (msg.type === "autonomousEvent") {
            const { op, clipId, generation, sectionIndex } = msg.event;
            record("motion", { index: peer.index, op, clipId, generation, sectionIndex });
          }
          return write.call(this, bytes, ...rest);
        };
      }
    }
    return servers.call(this, event, ...args);
  };
  return {
    owned,
    async interrupt(op) {
      const peer = owned.at(-1);
      const { child, socket, index } = peer;
      assert(socket && !socket.destroyed && socket.localPort === peer.port && running(child));
      assert.equal(child.spawnfile, executable);
      assert.equal(realpathSync(executable).toLowerCase(), executable.toLowerCase());
      const { stdout } = await promisify(childProcess.execFile)("pwsh.exe", [
        "-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "verify-child.ps1"),
        String(child.pid), String(process.pid), executable
      ], { windowsHide: true, timeout: 8000 });
      assert.equal(stdout.trim(), "owned");
      assert(owned.at(-1) === peer && running(child) && !socket.destroyed);
      record("inject", { op, index, pid: child.pid });
      if (op === "disconnect") socket.destroy();
      else {
        assert.equal(op, "crash");
        assert(child.kill());
      }
      return child;
    }
  };
}

function observe(dir, record) {
  const receiver = childProcess.spawn(join(dir, "receiver/receiver.exe"), ["--watch"], {
    cwd: dir, windowsHide: true, timeout: 135000
  });
  const stopped = once(receiver, "close");
  let latest, pending = false;
  receiver.stdin.on("error", () => {});
  createInterface({input: receiver.stdout}).on("line", line => {
    const row = JSON.parse(line);
    if (row.ready) return record("receiver-clock", {hz: row.ready});
    if (row.file) pending = false;
    latest = row;
    record("poll", row);
  });
  const timer = setInterval(() => {
    if (pending || !receiver.stdin.writable) return;
    pending = true;
    receiver.stdin.write("capture\n");
  }, 450);
  return {
    get latest() { return latest; },
    async stop() {
        receiver.stdin.write("quit\n");
      assert.equal((await stopped)[0], 0);
    }
  };
}

async function drive(dir, endpoint, record, action) {
  const proc = childProcess.spawn(process.env.PROOF_NODE, [join(import.meta.dirname, "switch-cockpit.mjs")],
    {cwd: dir, stdio: ["pipe", "pipe", "ignore"], windowsHide: true, timeout: 125000});
  const stopped = once(proc, "close");
  proc.stdin.on("error", () => {});
  proc.stdin.write(endpoint + "\n");
  const order = ["three", "disconnect", "crash", "two"];
  let done = false;
  try {
    for await (const line of createInterface({input: proc.stdout})) {
      assert(!/token=|wss?:\/\//i.test(line), "Unexpected URL in observations");
      const detail = JSON.parse(line);
      record("cockpit", {detail});
      if (detail.event === "action") {
        assert.equal(detail.op, order.shift());
        await action(detail.op);
        proc.stdin.write(detail.op + "\n");
      }
      if (detail.event === "done") {
        done = detail.result === "ok";
        proc.stdin.end();
      }
    }
    assert.equal((await stopped)[0], 0, "Cockpit fixture failed");
    assert(done && !order.length);
  } finally {
    proc.stdin.end();
    await stopped;
  }
}

export async function exchange({api, control, stage, record, until, children, dir, mode, sender, frame, endpoint, modelId}) {
  const live = mode === "--live";
  const flat = await api("characters.register", {characterName: "Flat", modelName: "Flat", kind: "2d"});
  assert.equal(flat.result, "registered", flat.message);
  async function select(id) {
    const result = await control("characters.select", id);
    assert.equal(result.result, "loaded", result.message);
  }
  const status = async () => (await control("characters.read")).status;
  const view = () => control("stageView.getViewTransform");
  await select(flat.modelId);
  const flatView = {...await view(), zoomScale: 1.5, pan: {x: 22, y: -17}};
  await stage("stageView.reportViewTransform", flatView);
  assert.deepEqual(await view(), flatView);
  let receiver, threeView, connection = 0;
  async function verify(op, isFlat) {
    if (!isFlat) await until("new child input", async () => children.owned.at(-1)?.ready);
    const expected = isFlat ? flat.modelId : modelId;
    const state = await until("display " + op, async () => {
      const s = await status();
      return !s.loading && s.displayedModelId === expected && s.savedModelId === expected && s;
    });
    assert.equal(state.displayedKind, isFlat ? "2d" : "3d");
    assert.equal(state.errorMessage, null);
    const transform = await view();
    if (isFlat) assert.deepEqual(transform, flatView);
    else {
      threeView ??= transform;
      assert.notDeepEqual(threeView, flatView);
      assert.deepEqual(transform, threeView);
    }
    const output = await until("output " + op, async () => {
      const value = await api("outputs.getStatus");
      return (!live || value.spout2.state === "running") && value;
    });
    assert.equal(output.senderName, sender);
    assert.deepEqual(output.frame, frame);
    assert.equal(output.spout2.enabled, live);
    assert.equal(output.browser.enabled, false);
    if (live) {
      const found = await until("fresh sender " + op, async () =>
        receiver.latest?.state === 3 && receiver.latest.connection > connection && receiver.latest);
      connection = found.connection;
    }
    record("verified", {op, kind: state.displayedKind, transform, sender, frame, connection});
  }
  try {
    if (live) {
      await api("outputs.setEnabled", "spout2", true);
      receiver = observe(dir, record);
    }
    await verify("initial", true);
    const action = async op => {
      record("action", {op});
      if (op === "three" || op === "two") {
        await select(op === "three" ? modelId : flat.modelId);
      } else {
        const n = children.owned.length;
        assert.equal(n, op === "disconnect" ? 1 : 2);
        const old = await children.interrupt(op);
        await until("old exit", async () => old.exitCode !== null || old.signalCode !== null);
        if (op === "crash") {
          await until("manual recovery", async () => {
            const s = await status();
            return !s.loading && s.displayedModelId === null && s.errorMessage;
          });
          assert.equal(children.owned.length, n);
          if (live) await until("release", async () => receiver.latest?.state === 0);
          record("retry");
          await control("characters.retry");
        }
        await until("replacement", async () => children.owned.length === n+1);
      }
      await verify(op, op === "two");
    };
    await drive(dir, endpoint, record, action);
    assert.equal(children.owned.length, 3);
    assert(children.owned.every(({child}) => child.exitCode !== null || child.signalCode !== null));
  } finally {
    if (live) {
      await api("outputs.setEnabled", "spout2", false);
      await receiver?.stop();
    }
  }
}
