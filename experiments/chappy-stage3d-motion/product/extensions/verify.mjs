// Node 24 --experimental-transform-types. The only inputs added between starts are three JSON files.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { start, verifyTrace } from "./unity.mjs";

assert(process.argv.length === 3 && ["--live", "--check"].includes(process.argv[2]));
const live = process.argv[2] === "--live";
const root = join(import.meta.dirname, "../../../..");
const player = new URL("../../../../apps/runtime-player/src/", import.meta.url);
const hook = registerHooks({
  resolve(id, context, next) {
    return next(context.parentURL?.startsWith(player.href) && id.startsWith(".") ? id + ".ts" : id, context);
  }
});
const control = name => import(new URL("main/controllers/autonomous/control-channel/" + name + ".ts", player));
const { createStageThreeDChannel } = await control("channel-body");
const { RuntimePlayerControlChannelServer } = await control("channel-server");
const { RuntimePlayerControlChannelOverlayStore } = await control("control-channel-overlay-store");
const { NeutralChannelState } = await control("channel-neutral-state");
const { createControlChannelWebSocketUrl } = await control("channel-url");
const { loadSpeechMotionSnapshot } = await control("speech-motion-assets");
const { startThreeDRuntime } = await import(new URL("main/stage/three-d/three-d-runtime.ts", player));
const { readStage3dManifest } = await import(new URL("main/models/three-d/stage3d-manifest.ts", player));
hook.deregister();

const parent = join(root, "tmp/chappy-w7-add");
mkdirSync(parent, { recursive: true });
const work = mkdtempSync(join(parent, live ? "live-" : "check-"));
console.log(work);
const slot = join(work, "slot");
const copy = (source, dest) => cpSync(source, dest, { recursive: true, force: false, errorOnExist: true });
copy(join(import.meta.dirname, "initial"), slot);
mkdirSync(join(slot, "speech-motions"));
const model = live && await readStage3dManifest(join(root, "apps/player-3d/local/chappy-w1-bind/models/runtime/model.stage3d.json"));
if (live) {
  const profile = "stage3d-motions/profiles/" + model.sha256 + ".json";
  copy(join(root, "apps/runtime-player/assets", profile), join(slot, profile));
}
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const selection = { performanceId: "wave", attentionTargetId: "viewers" };
const parameters = [
  { parameterId: "test_arm_raise", displayName: "Raise", min: 0, max: 1, default: 0 },
  { parameterId: "test_wrist_swing", displayName: "Swing", min: -1, max: 1, default: 0 }
];

function archived(catalog, body) {
  const { directory, definitions } = catalog.definitionArchive;
  const { status, sha256 } = definitions.wave;
  assert.equal(status, "saved");
  const path = join(directory, sha256 + ".json");
  assert.equal(hash(path), sha256);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).body, body);
  return { sha256, modifiedNs: String(statSync(path, { bigint: true }).mtimeNs) };
}

async function run(added) {
  const name = added ? "after" : "before";
  const reports = [];
  const library = await loadSpeechMotionSnapshot(slot, message => reports.push(message));
  await library.archiveSettled;
  assert.deepEqual(reports, ["Speech motion assets: " + join(slot, "speech-motions")]);
  assert.deepEqual(library.forTwoD([], []).catalog.pairs, []);
  const store = new RuntimePlayerControlChannelOverlayStore();
  const neutral = new NeutralChannelState();
  let body = null, now = 0;
  const server = new RuntimePlayerControlChannelServer({ port: 0, overlayStore: store, neutral, body, nowMs: () => now });
  const channel = createStageThreeDChannel(library, store, () => body, next => {
    body = next;
    server.setBody(next);
  }, { neutral, random: () => 0 });
  let socket, binding, runtime, failure;
  const events = [], notices = [], samples = [];
  const result = { name, events, notices, samples };
  try {
    const state = await server.open();
    assert.equal(state.kind, "open");
    store.bindNeutralMotionModel(parameters, []);
    body = { kind: "2d", snapshot: library.forTwoD(parameters, []), parameters, slots: [] };
    server.setBody(body);
    socket = new WebSocket(createControlChannelWebSocketUrl({ port: state.port, token: server.token }));
    let count = 0;
    const receive = async () => JSON.parse((await once(socket, "message", { signal: AbortSignal.timeout(5000) }))[0].data);
    const request = async (kind, payload, reject = false) => {
      const id = String(++count);
      socket.send(JSON.stringify({ v: 1, id, kind, payload }));
      const reply = await receive();
      assert.equal(reply.replyTo, id);
      assert.equal(reply.result, reject ? "rejected" : "accepted", JSON.stringify(reply));
      if (reject) assert.equal(reply.error.code, "invalidPayload");
      return reply.result;
    };
    const motion = (bodyRevision, op, reject) => request("intent.motion", {
      generation: bodyRevision, sectionIndex: 0, bodyRevision, op, ...(op === "play" && selection)
    }, reject);
    const hello = await receive();
    assert.equal(hello.kind, "server.hello");
    const flat = hello.payload.speechMotions;
    assert.deepEqual(flat.pairs, added ? [{ ...selection, clipId: "wave-test" }] : []);
    if (!added) assert.deepEqual(flat.performances, {});
    await motion(1, "begin");
    result.twoD = { pairs: flat.pairs, play: await motion(1, "play", !added) };
    for (now of [0, 650, 915, 1180, 1445, 1710, 2600]) {
      const { test_arm_raise: arm, test_wrist_swing: wrist } =
        store.resolveSpeechMotionModelParameters(now, { test_arm_raise: 0, test_wrist_swing: 0 });
      samples.push({ now, arm, wrist });
    }
    await motion(1, "end");
    assert.deepEqual(samples.map(({ wrist }) => Math.sign(wrist)), added ? [0, 1, -1, 1, -1, 1, 0] : Array(7).fill(0));
    assert.deepEqual(samples.map(({ arm }) => arm), added ? [0, 1, 1, 1, 1, 1, 0] : Array(7).fill(0));
    if (added) result.twoD.history = archived(flat, "2d");

    const prefix = join(work, name);
    if (live) runtime = await start(startThreeDRuntime, model, prefix, error => { failure = error; });
    const caps = live ? await runtime.autonomous.activate(channel.approval, event => {
      notices.push(event);
      binding.gestureStarted(event);
    }) : {
      speechIds: channel.approval.speech.map(x => x.id), neutralIds: channel.approval.neutral.map(x => x.id),
      fingers: false, legs: false, chinRight: false, gaze: false, faceRoles: []
    };
    assert.equal(caps.profileIssue, undefined);
    assert.deepEqual(caps.speechIds, ["wave-right"]);
    assert.deepEqual([...caps.neutralIds].sort(), added ? ["listen-tilt", "soft-nod"] : []);
    const update = receive();
    binding = channel.bind(caps, event => {
      events.push(event);
      if (live) assert(runtime.autonomous.sendEvent(event));
    });
    const message = await update;
    assert.equal(message.kind, "server.capabilities");
    const spatial = message.payload.speechMotions;
    assert.deepEqual(spatial.pairs, [{ ...selection, clipId: "wave-right" }]);
    assert.match(spatial.performances.wave, /右手/);
    if (added) assert.deepEqual(flat.performances, spatial.performances);
    result.threeD = { pairs: spatial.pairs, meaning: spatial.performances.wave, history: archived(spatial, "3d"),
      speech: channel.approval.speech, neutral: channel.approval.neutral };
    assert.equal(result.threeD.speech[0].sha256, hash(join(slot, "stage3d-motions/speech/wave-right.json")));
    await request("intent.neutral", { op: "set", generation: 1,
      context: { attention: "viewers", focus: "normal", participation: "neither" } });
    let seq = 0;
    const changes = result.selections = [];
    async function hold(duration) {
      const origin = now, startMs = performance.now();
      while (now - origin < duration) {
        const frame = binding.sample(now);
        if (frame.neutral?.selectionSeq !== changes.at(-1)?.selectionSeq) changes.push({ now, ...frame.neutral });
        if (live) {
          if (failure) throw failure;
          assert(runtime.autonomous.sendFrame({ frameSeq: ++seq, ...frame }));
          await wait(16);
          now = origin + performance.now() - startMs;
        } else now += 16;
      }
    }
    await hold(added ? 9700 : 500);
    assert.deepEqual(changes.map(x => [x.poseId, x.gestureId]), added ? [
      ["listen-tilt", null], ["listen-tilt", "soft-nod"], ["listen-tilt", null]
    ] : []);
    if (live) assert.deepEqual(notices.map(x => x.gestureId), added ? ["soft-nod"] : []);
    await motion(2, "begin");
    await motion(2, "play");
    await hold(2700);
    await motion(2, "end");
    await hold(600);
    assert.deepEqual(events.map(e => e.op), ["begin", "play", "end"]);
    assert.equal(events[1].clipId, "wave-right");
    if (live) await runtime.ping();
  } finally {
    binding?.release();
    socket?.close();
    await server.close();
    if (runtime) await runtime.stop();
  }
  if (live) {
    if (failure) throw failure;
    assert(runtime.exitConfirmed);
    result.unity = verifyTrace(join(work, name), added);
  }
  return { library, result };
}

const first = await run(false);
copy(join(import.meta.dirname, "addition"), slot);
assert.deepEqual(first.library.forTwoD(parameters, []).catalog.pairs, []);
assert.deepEqual(first.library.stage3d.neutral, []);
const second = await run(true);
const before = first.result, after = second.result;
assert.deepEqual(after.threeD, { ...before.threeD, neutral: after.threeD.neutral });
assert.notEqual(after.twoD.history.sha256, before.threeD.history.sha256);
assert.deepEqual(after.events, before.events);
if (live) assert.equal(after.unity.assembly, before.unity.assembly);
writeFileSync(join(work, "summary.json"), JSON.stringify({ live, before, after }, null, 2) + "\n");
console.log({ live, twoD: [before.twoD.play, after.twoD.play], history3d: before.threeD.history.sha256,
  before: before.unity, after: after.unity });
