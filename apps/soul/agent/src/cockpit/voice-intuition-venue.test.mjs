import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep, setImmediate as settle } from "node:timers/promises";
import { createCockpitServer, createInMemorySettingsStore } from "./cockpit-server.mjs";
import { createVisionTargetHooks } from "../eyes/cockpit-vision-target.mjs";
import { createVisualExperience } from "../visual-intuition/visual-experience.mjs";
import { voiceIntuitionUsageRecord } from "../mind/session-usage-log.mjs";

const secret = "うわっ、秘密の言葉";

/** One microphone ear, real transcript, real experiences, no model and no capture device. */
async function open(t, { connected = true, title = "Game", visual = false, mode, answer } = {}) {
  const fires = [], records = [], ears = [], captures = [];
  const settingsStore = createInMemorySettingsStore();
  settingsStore.setVisualIntuitionEnabled?.("stream", visual);
  settingsStore.setScreenGazeEnabled?.("stream", false);
  let result = { fired: false, reason: "intentional-silence" };
  const server = createCockpitServer({
    settingsStore,
    ...(mode && { speakStartModeInitial: mode }),
    ...createVisionTargetHooks({ getVisionTarget: () => title, setVisionTarget: value => { title = value; } }),
    selfFireInitialEnabled: true,
    voiceIntuition: {
      connected, store: { load: () => null, save() {} },
      onRecord: info => records.push(voiceIntuitionUsageRecord(info))
    },
    pipelineFactory(options) {
      const ear = {
        options, words: null, busy: false,
        async start() {}, transcribing: () => ear.busy,
        async dispose() {
          if (ear.pending) options.voice.onWords({ id: ear.pending, outcome: "lost", text: null, seq: null, reason: "disposed" });
        },
        voiceHeard(entry) {
          if (!ear.words) return;
          const { id } = ear.words;
          ear.words = null;
          options.voice.onWords({ id, outcome: "heard", text: entry.text, seq: entry.seq, reason: null });
        },
        mark(id) { options.voice.onMark({ id, speakerId: options.voice.speakerId, atMs: Date.now(), tMs: 1000, strength: 2.4 }); },
        say(text, id) {
          ear.words = id ? { id } : null;
          options.transcriptBuffer.append({ startMs: 900, endMs: 1500, text });
        }
      };
      ears.push(ear);
      return ear;
    },
    fireOrchestratorFactory: () => ({
      getState: () => "idle", dispose() {}, async kill() {}, revive() {},
      async fire(input) {
        fires.push(input);
        if (answer) await answer(input);
        return result;
      }
    }),
    visualExperienceFactory: hooks => createVisualExperience({
      ...hooks,
      captureImpl(name) {
        captures.push(name);
        return {
          capturedAtMs: Date.now(), windowIdentity: name, gray: new Uint8Array(320 * 180),
          jpegBase64: "picture" + captures.length, width: 320, height: 180
        };
      }
    })
  });
  t.after(() => server.close());
  const url = await server.listen(0);
  const request = async (path, body) => (await fetch(url + path, body && {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  })).json();
  await request("/api/stream/start", { device: "fixture" });
  return { request, fires, records, ears, captures, get ear() { return ears.at(-1); }, setResult(value) { result = value; } };
}

test("without the connection, a mark is recorded and nothing thinks, watches or speaks", async t => {
  const venue = await open(t, { connected: false });
  assert.deepEqual((await venue.request("/api/state")).voiceIntuitionStatus, { state: "idle", connected: false });
  venue.ear.options.voice.onStatus({ state: "learning" });
  const learning = await venue.request("/api/state");
  assert.equal(learning.voiceIntuitionStatus.state, "learning");
  venue.ear.options.voice.onStatus({ state: "ready" });
  const ready = await venue.request("/api/state");
  assert.equal(ready.voiceIntuitionStatus.state, "ready");
  assert.ok(ready.voiceIntuitionRevision > learning.voiceIntuitionRevision);

  venue.ear.options.onVadEvent({ type: "speechStart", tMs: 800 });
  venue.ear.mark("a");
  venue.ear.options.onVadEvent({ type: "speechEnd", tMs: 1500, startMs: 800, endMs: 1500 });
  venue.ear.say(secret, "a");
  await sleep(2300);
  assert.equal(venue.fires.filter(fire => fire.voice || fire.intuitionOnly).length, 0);
  assert.equal(venue.captures.length, 0);
  assert.deepEqual(venue.records.map(record => record.kind), ["speechStart", "marked", "speechEnd", "words"]);
  assert.equal(venue.records[1].tMs, 1000);
  assert.equal(venue.records[1].level, "standard");
  assert.ok(!JSON.stringify(venue.records).includes("秘密"));
  await venue.request("/api/stream/stop", {});
  assert.equal((await venue.request("/api/state")).voiceIntuitionStatus.state, "idle");
});

test("a connected mark waits for two seconds, silence and its words, then is thought about once with both pictures", async t => {
  const venue = await open(t);
  await sleep(150);
  venue.ear.options.onVadEvent({ type: "speechStart", tMs: 800 });
  const at = Date.now();
  venue.ear.mark("a");
  await sleep(300);
  venue.ear.say(secret, "a");
  await sleep(1900);
  assert.equal(venue.fires.length, 0); // still speaking
  venue.ear.busy = true;
  venue.ear.options.onVadEvent({ type: "speechEnd", tMs: 3000, startMs: 800, endMs: 3000 });
  await sleep(50);
  assert.equal(venue.fires.length, 0); // the last words are not written yet
  venue.ear.busy = false;
  venue.ear.options.onTranscriptionIdle();
  await settle();
  await settle();
  assert.equal(venue.fires.length, 1);
  const [fire] = venue.fires;
  assert.equal(fire.cause.type, "voice-intuition");
  assert.equal(fire.intuitionOnly, true);
  assert.equal(fire.voice.text, secret);
  assert.equal(typeof fire.voice.seq, "number");
  assert.ok(fire.voice.atMs - at < 50);
  // A still window comes back as one picture, taken by the time the voice jumped.
  assert.equal(fire.voice.screen.frames.length >= 1, true);
  assert.ok(fire.voice.screen.frames[0].capturedAtMs <= at + 5);
  await sleep(300);
  assert.equal(venue.fires.length, 1);
  assert.deepEqual(venue.records.filter(record => record.kind === "completed").map(record => record.reason), ["intentional-silence"]);
});

test("a call answered while the words are being appended carries the voice and uses it up", async t => {
  const venue = await open(t, { mode: "classic" });
  venue.ear.mark("a");
  venue.ear.say("ねえチャッピー、うわっ", "a");
  await sleep(2500);
  const voiced = venue.fires.filter(fire => fire.voice);
  assert.equal(voiced.length, 1, JSON.stringify(venue.fires.map(fire => fire.cause)));
});

test("turning it off, KILL and closing the venue leave no voice behind", async t => {
  const venue = await open(t);
  venue.ear.mark("off");
  venue.ear.say(secret, "off");
  await venue.request("/api/voice-intuition", { venue: "stream", level: "off" });
  assert.equal(venue.ear.options.voice.getLevel(), "off");
  await sleep(2200);
  assert.equal(venue.fires.length, 0);
  const watched = venue.captures.length;
  await sleep(250);
  assert.equal(venue.captures.length, watched); // nobody needs the window any more

  await venue.request("/api/voice-intuition", { venue: "stream", level: "high" });
  venue.ear.mark("kill");
  venue.ear.say(secret, "kill");
  await venue.request("/api/kill", { killed: true });
  venue.ear.mark("killed");
  await venue.request("/api/kill", { killed: false });
  await sleep(2200);
  assert.equal(venue.fires.length, 0);

  const old = venue.ear;
  old.mark("close");
  old.pending = "close";
  await venue.request("/api/stream/stop", {});
  old.mark("late");
  await venue.request("/api/stream/start", { device: "fixture" });
  old.mark("later");
  await sleep(2300);
  assert.equal(venue.fires.length, 0);
});

test("without a window the voice is still thought about, and a thought already running falls silent when turned off", async t => {
  let release;
  const venue = await open(t, { title: null, answer: () => new Promise(resolve => { release = resolve; }) });
  venue.ear.mark("a");
  venue.ear.say(secret, "a");
  await sleep(2150);
  assert.equal(venue.fires.length, 1);
  assert.equal(venue.fires[0].voice.screen, null);
  assert.equal(venue.fires[0].canSpeakForIntuition(), true);
  await venue.request("/api/voice-intuition", { venue: "stream", level: "off" });
  assert.equal(venue.fires[0].canSpeakForIntuition(), false);
  release();
});
