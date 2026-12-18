import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { prepareTracking, verifyTracking } from "./w3-playback.mjs";

async function isolated(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "stage3d-udp-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const profile = join(dir, "data");
  const slot = join(profile, "slots", "test-" + randomUUID());
  await mkdir(slot, { recursive: true });
  return { profile, slot };
}

test("requires a fresh, isolated slot and refuses unprepared endpoints", async t => {
  const paths = await isolated(t);
  await assert.rejects(prepareTracking({ ...paths, slot: join(paths.profile, "slots", "ordinary") }));
  const { port } = await prepareTracking(paths);
  assert(port >= 51000 && port <= 65535);
  await assert.rejects(prepareTracking(paths), /empty test slot/);
  await assert.rejects(verifyTracking({ ...paths, port: 49983 }), /Unknown tracking test/);
  await assert.rejects(verifyTracking({ ...paths, port: port + 1 }), /Unknown tracking test/);
});

for (const failures of [0, 1, 3]) {
  test("isolated playback and disconnect after " + failures + " failed attempts", t => playback(t, failures));
}

async function playback(t, failures) {
  const paths = await isolated(t);
  const { port, profileId } = await prepareTracking(paths);
  const data = JSON.parse(await readFile(join(paths.slot, "input-profiles/ifacialmocap/profiles.json"), "utf8"));
  assert.equal(data.activeProfileId, profileId);
  assert.equal(data.profiles[0].profileId, profileId);
  const receiver = createSocket("udp4");
  const packets = [];
  receiver.on("message", (value, remote) => {
    assert.equal(remote.address, "127.0.0.1");
    assert(remote.port >= 51000 && remote.port !== port);
    packets.push(value);
  });
  let listening = false;
  const state = { profileId, phase: "uncalibrated", valid: false, tracking: "offline" };
  const input = {
    getStatus: async () => ({ connectionState: "idle", packetCount: packets.length }),
    async connect(options) {
      assert.deepEqual(options, { receivePort: port });
      receiver.bind(port, "127.0.0.1");
      await once(receiver, "listening");
      listening = true;
      return { connectionState: "listening", receivePort: port };
    },
    async disconnect() {
      await new Promise(resolve => receiver.close(resolve));
      listening = false;
      state.tracking = "offline";
    }
  };
  const inputProfile = { getStatus: async () => ({ activeProfileId: profileId, threeDCalibration: state }) };
  let attempts = 0;
  globalThis.window = { runtimePlayer: { input, inputProfile } };
  t.after(() => {
    delete globalThis.window;
    if (listening) receiver.close();
  });
  const control = {
    evaluate: (fn, arg) => fn(arg),
    locator: () => control,
    getByLabel: label => ({ async fill(text) {
      assert.equal(label, "Receive port");
      assert.equal(text, String(port));
    } }),
    getByText: () => ({ async waitFor() {} }),
    getByRole: (_, { name }) => ({
      async click() {
        if (name === "Input") return;
        assert.equal(name, attempts ? "Retry 3D Look Forward" : "3D Look Forward");
        await once(receiver, "message");
        if (++attempts <= failures) {
          state.phase = "failed";
          state.message = [
            "入力が途切れたため、3Dの正面合わせを中止しました。",
            "正面を向いて静止し、もう一度お試しください。",
            "sensitive text must not reach the event log"
          ][attempts - 1];
          return;
        }
        const dir = join(paths.slot, "three-d-calibration");
        const axis = { x: 1, y: 0, z: 0 };
        const pose = { headDeg: axis, leftEyeDeg: axis, rightEyeDeg: axis, positionM: axis };
        await mkdir(dir);
        const hash = createHash("sha256").update(profileId).digest("hex");
        await writeFile(join(dir, hash + ".json"), JSON.stringify({ profileId, version: 1, pose }));
        Object.assign(state, { tracking: "tracked", phase: "ready", valid: true, revision: 1 });
      }
    })
  };
  const log = [];
  const frames = Array.from({ length: 12 }, (_, ms) => ({ ms: ms * 5, bytes: Buffer.from("synthetic") }));
  const play = verifyTracking({ ...paths, port, control, record: (...args) => log.push(args) }, () => frames);
  if (failures === 3) await assert.rejects(play, /failed after two retries/);
  else await play;
  assert.equal(listening, false);
  assert(packets.length > 0 && packets.every(bytes => bytes.equals(frames[0].bytes)));
  const reports = log.filter(([event]) => event === "tracking-attempt").map(([, details]) => details);
  assert.equal(reports.length, Math.min(3, failures + 1));
  let received = 0;
  reports.forEach(({ attempt, phase, sent, maxSendGapMs, packetCount, received: count, failureCode }, i) => {
    assert.equal(attempt, i + 1);
    assert.equal(phase, i < failures ? "failed" : "ready");
    assert.equal(sent, frames.length * 2);
    assert(maxSendGapMs > 0);
    assert(count > 0 && packetCount <= sent * attempt);
    received += count;
    assert.equal(packetCount, received);
    assert.equal(failureCode, i < failures
      ? ["gap-over-150ms-or-invalid-or-deadline", "movement-or-untracked", "unknown"][i] : null);
  });
  assert(!JSON.stringify(log).includes("sensitive text"));
  assert.deepEqual(log.filter(([event]) => event !== "tracking-attempt"), [
    ["tracking-connected", { port }],
    ...(failures < 3 ? [
      ["tracking-calibrated", { sent: frames.length * 2 * attempts, revision: 1 }],
      ["tracking-retained"]
    ] : [])
  ]);
  await assert.rejects(verifyTracking({ ...paths, port }), /Unknown tracking test/);
}
