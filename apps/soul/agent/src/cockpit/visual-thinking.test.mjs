import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import { createVisualExperience } from "../visual-intuition/visual-experience.mjs";
import { TurnInterruptedError } from "../mind/turn-interrupted.mjs";
import { createFireOrchestrator } from "../mind/fire-orchestrator.mjs";
import { createCockpitServer } from "./cockpit-server.mjs";
import { createFireScheduler, SILENCE_BASE_MS } from "../mind/fire-scheduler.mjs";
import { prepareVisionInput } from "../mind/vision-input.mjs";

async function fixture(t, { enabled = true, mode = "speak-now", factory, experience, fireSchedulerFactory, bargeIn = true } = {}) {
  let clock = 1000, buffer, observer, hooks, pending = null, generation = 1, state = "idle";
  let takes = 0, ear = null, transcribing = false;
  const events = [], fires = [], decisions = [];
  const deferred = Promise.withResolvers();
  const nowImpl = () => clock;
  const server = createCockpitServer({
    nowImpl, selfFireInitialEnabled: enabled, bargeInInitialEnabled: bargeIn, speakStartModeInitial: mode, fireSchedulerFactory,
    visionTargetStatus: () => ({ title: "Game" }),
    pipelineFactory(options) {
      buffer = options.transcriptBuffer;
      ear = options;
      return {
        transcribing: () => transcribing,
        transcriptBuffer: buffer, async start() {}, async dispose() {},
        isDisposed: () => false, streamMs: () => 0, stats: () => ({})
      };
    },
    visualExperienceFactory(callbacks) {
      if (experience) return experience(callbacks);
      observer = callbacks;
      return {
        setSource() {},
        peek: () => pending,
        take() {
          const value = pending;
          pending = null;
          if (value) takes++;
          return value;
        },
        stop() { pending = null; generation++; observer.onReset(); }
      };
    },
    onVisualIntuition(event) {
      events.push(event);
      if (event.kind === "response-wait") deferred.resolve();
    },
    fireOrchestratorFactory(callbacks) {
      hooks = callbacks;
      if (factory) return factory(callbacks, nowImpl);
      return {
        getState: () => state,
        fire(options) {
          const turn = Promise.withResolvers();
          fires.push({ options, ...turn });
          return turn.promise;
        },
        async interrupt() {},
        dispose() {}
      };
    },
    speakNowJudge(request) {
      const result = Promise.withResolvers();
      decisions.push({ request, ...result });
      return result.promise;
    }
  });
  t.after(() => server.close());
  const url = await server.listen(0);
  await server.startStream({ device: "Mic" });
  assert.ok(buffer);
  return {
    server, events, fires, decisions, responseWaiting: deferred.promise, takes: () => takes,
    manual: () => fetch(url + "/api/fire", { method: "POST" }).then(r => r.json()),
    advance(ms) { clock += ms; },
    speak(type) {
      if (type === "speechEnd") transcribing = true;
      ear.onVadEvent({ type, tMs: 0 });
    },
    transcribed() { transcribing = false; ear.onTranscriptionIdle(); },
    enter(next) { state = next; hooks.onState(next); },
    say(text) { return buffer.append({ text, startMs: 100, endMs: 900 }); },
    ready(startTick) {
      const current = generation;
      const frames = [{ capturedAtMs: clock - 2000, jpegBase64: "YWJj" }, { capturedAtMs: clock, jpegBase64: "ZGVm" }];
      if (pending) {
        pending.frames[1] = frames[1];
        return;
      }
      pending = {
        startTick, confirmedTick: startTick + 20, readyAtMs: clock,
        frames, isCurrent: () => current === generation
      };
      observer.onReady();
    },
    reset() { generation++; pending = null; observer.onReset(); }
  };
}

test("coalesces observations across thinking and speaking, then fires once without restarting the delay", async t => {
  const h = await fixture(t);
  h.ready(10);
  await settle();
  assert.equal(h.decisions.length, 0);
  assert.equal(h.fires[0].options.intuitionOnly, true);
  h.enter("thinking");
  h.ready(40);
  h.enter("speaking");
  h.advance(8000);
  h.ready(70);
  h.enter("idle");
  await settle();
  assert.equal(h.fires.length, 1, "the claim still owns the slot until its promise settles");
  h.fires[0].resolve({ fired: true });
  await settle();
  await settle();
  assert.equal(h.fires.length, 2);
  assert.equal(h.fires[1].options.intuition.startTick, 40);
  assert.equal(h.fires[1].options.intuition.frames.at(-1).capturedAtMs, 9000);
  assert.equal(h.events.at(-1).waitMs, 8000);
  h.fires[1].resolve({ fired: false, reason: "intentional-silence" });
  await settle();
  assert.equal(h.events.at(-1).reason, "intentional-silence");
  assert.equal(h.takes(), 2);
});

test("a Decision in progress owns priority and joins the latest images exactly once", async t => {
  const h = await fixture(t);
  h.say("もう一回見て");
  h.ready(10);
  await settle();
  assert.equal(h.fires.length, 0);
  assert.equal(h.takes(), 0);
  h.decisions[0].resolve({ choice: "respond" });
  await settle();
  const [{ options, resolve }] = h.fires;
  assert.equal(options.cause.type, "speak-now");
  assert.equal(options.intuitionOnly, false);
  assert.equal(options.intuition.startTick, 10);
  assert.equal(h.events[0].kind, "joined");
  resolve({ fired: true });
  await settle();
  await settle();
  assert.equal(h.fires.length, 1);
  assert.equal(h.takes(), 1);
});

test("speech during standalone inference gets after-busy priority over the next intuition", async t => {
  const h = await fixture(t);
  h.ready(10);
  await settle();
  const first = h.fires[0];
  assert.equal(first.options.canSpeakForIntuition(), true);
  h.say("一緒に見ていた？");
  h.advance(1250);
  h.say("あの攻撃さ");
  h.ready(40);
  assert.equal(first.options.canSpeakForIntuition(), false);
  assert.equal(h.decisions.length, 0);
  first.resolve({ fired: false, reason: "intuition-muted" });
  await settle();
  await settle();
  assert.equal(h.events.find(e => e.kind === "human-wait").waitMs, 1250);
  assert.equal(h.decisions.length, 1);
  assert.equal(h.fires.length, 1);
  h.decisions[0].resolve({ choice: "respond" });
  await settle();
  assert.equal(h.fires[1].options.cause.trigger, "after-busy");
  assert.equal(h.fires[1].options.intuition.startTick, 40);
  h.fires[1].resolve({ fired: true });
});

test("with overlap off, words arriving during a standalone thought leave the choice to speak intact", async t => {
  const h = await fixture(t, { bargeIn: false });
  h.ready(10);
  await settle();
  const { options, resolve } = h.fires[0];
  h.say("ビームだよビーム");
  assert.equal(options.canSpeakForIntuition(), true);
  assert.equal(h.decisions.length, 0);
  resolve({ fired: true });
  await settle();
  assert.equal(h.decisions.length, 1, "the new words still get an ordinary judgment");
});

test("finished speech is awaited as text, then judged before the intuition thinks alone", async t => {
  const h = await fixture(t);
  h.speak("speechStart");
  h.ready(10);
  h.speak("speechEnd");
  await settle();
  assert.equal(h.fires.length, 0, "the words have not arrived yet");
  h.say("ビームだよビーム");
  h.transcribed();
  await settle();
  assert.equal(h.fires.length, 0);
  h.decisions[0].resolve({ choice: "wait" });
  await settle();
  await settle();
  assert.equal(h.fires.length, 1);
  assert.equal(h.fires[0].options.canSpeakForIntuition(), true, "earlier words are not an interruption");
  h.fires[0].resolve({ fired: false, reason: "intentional-silence" });
});

test("speech discarded as a cough or failed transcription still releases the waiting intuition", async t => {
  const h = await fixture(t);
  h.speak("speechStart");
  h.ready(10);
  h.speak("speechEnd");
  await settle();
  assert.equal(h.fires.length, 0);
  h.transcribed();
  await settle();
  assert.equal(h.fires.length, 1);
  h.fires[0].resolve({ fired: false, reason: "intentional-silence" });
});

test("wait and failed judgments release pending intuition, failed fire is not retried", async t => {
  for (const fail of [false, true]) {
    const h = await fixture(t);
    h.say("そうか");
    h.ready(10);
    await settle();
    if (fail) h.decisions[0].reject(new Error("judge unavailable"));
    else h.decisions[0].resolve({ choice: "wait" });
    await settle();
    await settle();
    assert.equal(h.fires[0].options.intuitionOnly, true);
    h.fires[0].reject(new Error("test fire failed"));
    await settle();
    await settle();
    assert.equal(h.fires.length, 1);
    assert.equal(h.takes(), 1);
    assert.equal(h.events.at(-1).reason, "error");
  }
});

test("reset cancels an unsent opportunity and invalidation during normal judgment leaves a plain reply", async t => {
  const h = await fixture(t);
  h.ready(10);
  h.reset();
  await settle();
  assert.equal(h.fires.length, 0);
  h.say("今の見た？");
  h.ready(50);
  await settle();
  h.reset();
  h.decisions[0].resolve({ choice: "respond" });
  await settle();
  assert.equal(h.fires[0].options.intuition, undefined);
  assert.equal(h.takes(), 0);
  h.fires[0].resolve({ fired: true });
});

test("self-fire OFF still thinks, a manual fire waits and has no spontaneous voice restriction", async t => {
  const h = await fixture(t, { enabled: false });
  h.ready(10);
  await settle();
  assert.equal(h.fires[0].options.canSpeakForIntuition(), false);
  h.say("ボタンで話そう");
  const manual = h.manual();
  await h.responseWaiting;
  const queued = await h.manual();
  assert.equal(queued.reason, "busy");
  assert.equal(h.fires.length, 1);
  h.ready(40);
  h.fires[0].resolve({ fired: false, reason: "intuition-muted" });
  await settle();
  assert.equal(h.decisions.length, 0);
  assert.equal(h.fires[1].options.cause.type, "manual");
  assert.equal(h.fires[1].options.intuitionOnly, false);
  assert.equal(h.fires[1].options.canSpeakForIntuition, undefined);
  h.fires[1].resolve({ fired: true });
  assert.equal((await manual).fired, true);
});

test("classic named response can wait for standalone inference without enabling general busy fires", async t => {
  const h = await fixture(t, { mode: "classic" });
  h.ready(10);
  await settle();
  h.enter("thinking");
  h.say("コーディ、今のどうだった？");
  assert.equal(h.fires.length, 1);
  h.enter("idle");
  h.fires[0].resolve({ fired: false, reason: "intuition-muted" });
  await settle();
  assert.equal(h.fires[1].options.cause.type, "call");
  h.fires[1].resolve({ fired: true });
});

test("closing a venue cancels queued requests and late decisions cannot address a new one", async t => {
  const h = await fixture(t);
  h.ready(10);
  await settle();
  h.say("前の場の話");
  const waiting = h.manual();
  await h.responseWaiting;
  await h.server.endStream();
  assert.equal((await waiting).reason, "inactive");
  await h.server.startStream({ device: "Mic" });
  h.fires[0].resolve({ fired: false, reason: "intuition-stale" });
  await settle();
  assert.equal(h.fires.length, 1);
  assert.equal(h.decisions.length, 0);
  h.say("二つ目の場の話");
  assert.equal(h.decisions.length, 1);
  await h.server.endStream();
  await h.server.startStream({ device: "Mic" });
  h.decisions[0].resolve({ choice: "respond" });
  await settle();
  assert.equal(h.fires.length, 1);
});

// One virtual clock drives the real detector, scheduler, server and Fire.
// Only the window, microphone, model, voice output and timer source are fake.
async function game(t, { enabled = true, secondChange = false, answer, ended } = {}) {
  let timer, time = 1000;
  const now = () => time;
  const timers = new Set();
  const asks = [], spoken = [], records = [], accepted = [];
  const h = await fixture(t, {
    enabled,
    fireSchedulerFactory(options) {
      return createFireScheduler({
        ...options, nowImpl: now, rng: () => 0,
        setTimeoutImpl(callback, delay) {
          const item = { callback, at: time + delay };
          timers.add(item);
          return item;
        },
        clearTimeoutImpl(item) { timers.delete(item); }
      });
    },
    experience(callbacks) {
      return createVisualExperience({
        ...callbacks, nowImpl: now, clockImpl: now,
        setTimeoutImpl(callback, delay) { return timer = { callback, delay }; },
        clearTimeoutImpl() { timer = null; },
        captureImpl() {
          const tick = (time - 1000) / 100;
          const gray = new Uint8Array(320 * 180);
          for (let row = 0; row < 20; row++) {
            const left = row * 320;
            if (tick >= 43) gray.fill(120, left + 80, left + 100);
            if (secondChange && tick >= 63) gray.fill(120, left + 180, left + 200);
          }
          return {
            capturedAtMs: time, windowIdentity: "one", isCurrent: () => true,
            gray, width: 320, height: 180, jpegBase64: Buffer.from(String(tick)).toString("base64")
          };
        }
      });
    },
    factory(callbacks, nowImpl) {
      return createFireOrchestrator({
        ...callbacks, nowImpl,
        getVisionTarget: () => "Game",
        captureImpl: async () => ({ jpegBase64: "YWJj", width: 320, height: 180, elapsedMs: 0 }),
        onFire(info) {
          if (info.accepted) accepted.push(info.cause);
          callbacks.onFire(info);
        },
        onAskRecord(record) {
          records.push(record);
          callbacks.onAskRecord?.(record);
        },
        session: {
          conversationKey: () => "same",
          async ask(content, opts) {
            const { input, included } = prepareVisionInput(content, opts.visionInput);
            opts.visionInput?.onDispatch(included);
            asks.push(input);
            return { replyText: await answer(asks.length) };
          }
        },
        speakImpl: async text => { spoken.push(text); return { ended }; },
        player: { play() {} }, channel: { sendSpeech: async () => ({ result: "accepted" }) }
      });
    }
  });
  await settle();
  async function until(tick) {
    while (time < 1000 + tick * 100) {
      const { delay, callback } = timer;
      time += delay;
      h.advance(delay);
      callback();
      for (const item of timers) {
        if (time >= item.at) {
          timers.delete(item);
          item.callback();
        }
      }
      await settle();
    }
    await settle();
  }
  return { ...h, asks, spoken, records, accepted, until };
}

test("real observation to fire: late human speech waits for a silent thought, then enters the next ask", async t => {
  const response = Promise.withResolvers();
  const h = await game(t, { answer: n => n === 1 ? response.promise : "<silent>" });
  const { asks, spoken } = h;
  h.say("最初から見てて");
  h.decisions[0].resolve({ choice: "wait" });
  await settle();
  await h.until(63);
  assert.equal(asks.length, 1);
  assert.equal(asks[0][0].source.data, Buffer.from("43").toString("base64"));
  assert.match(asks[0].at(-1).text, /最初から見てて/);
  h.say("あの攻撃さ");
  h.advance(350);
  response.resolve("すごい！");
  await settle();
  assert.deepEqual(spoken, []);
  assert.equal(h.events.find(e => e.kind === "completed").reason, "intuition-muted");
  assert.equal(h.events.find(e => e.kind === "human-wait").waitMs, 350);
  assert.equal(h.decisions.length, 2);
  h.decisions[1].resolve({ choice: "respond" });
  await settle();
  assert.equal(asks.length, 2);
  assert.match(asks[1].at(-1).text, /あの攻撃さ/);
  assert.doesNotMatch(asks[1].at(-1).text, /最初から見てて/);
  assert.deepEqual(spoken, []);
});

function ticks(input) {
  return input.filter(block => block.type === "image").map(block => Number(Buffer.from(block.source.data, "base64").toString()));
}

test("黙って見た後の「あの攻撃さ」を同じセッションの差分で受け、初めて声を出す", async t => {
  const h = await game(t, { answer: n => n === 1 ? "<silent>" : "うん、見てたよ。" });
  h.say("一緒に見てて");
  h.decisions[0].resolve({ choice: "wait" });
  await h.until(63);
  assert.equal(h.events.at(-1).reason, "intentional-silence");
  assert.deepEqual(ticks(h.asks[0]), [43, 53, 63]);
  assert.match(h.asks[0].at(-1).text, /一緒に見てて/);
  assert.deepEqual(h.spoken, []);
  h.say("あの攻撃さ");
  h.decisions[1].resolve({ choice: "respond" });
  await settle();
  assert.match(h.asks[1].at(-1).text, /あの攻撃さ/);
  assert.doesNotMatch(h.asks[1].at(-1).text, /一緒に見てて|あなた自身の直感/);
  assert.deepEqual(h.records.map(r => [r.windowMode, r.windowSeqs]), [["full", [0]], ["delta", [1]]]);
  assert.deepEqual(h.spoken, ["うん、見てたよ。"]);
});

test("発話中に二度変化しても声を重ねず、再生終了後に最初と最新の画像を一度だけ渡す", async t => {
  const playback = Promise.withResolvers();
  const h = await game(t, { secondChange: true, answer: n => n === 1 ? "その話だけど。" : "<silent>", ended: playback.promise });
  h.say("前の話を聞かせて");
  h.decisions[0].resolve({ choice: "respond" });
  await settle();
  assert.deepEqual(h.spoken, ["その話だけど。"]);
  await h.until(93);
  assert.deepEqual(h.events.map(e => [e.kind, e.startTick]), [
    ["started", 43], ["ready", 43], ["started", 63], ["merged", 63]
  ]);
  assert.equal(h.asks.length, 1);
  playback.resolve({ status: "completed" });
  await settle();
  await settle();
  assert.deepEqual(ticks(h.asks[1]), [43, 63, 93]);
  assert.equal(h.events.find(e => e.kind === "thinking").waitMs, 3000);
  assert.equal(h.events.at(-1).reason, "intentional-silence");
  await h.until(115);
  assert.equal(h.asks.length, 2);
  assert.deepEqual(h.spoken, ["その話だけど。"]);
});

test("自発OFFでも指定窓の変化を見て考え、手動応答でだけ声を出す", async t => {
  const h = await game(t, { enabled: false, answer: n => n === 1 ? "独り言。" : "聞いてるよ。" });
  await h.until(63);
  assert.deepEqual(ticks(h.asks[0]), [43, 53, 63]);
  assert.match(h.asks[0].at(-1).text, /声に出さず/);
  assert.equal(h.events.at(-1).reason, "intuition-muted");
  assert.deepEqual(h.spoken, []);
  h.say("どう思う？");
  assert.equal((await h.manual()).fired, true);
  assert.equal(h.decisions.length, 0);
  assert.match(h.asks[1], /声に出ていません/);
  assert.doesNotMatch(h.asks[1], /独り言/);
  assert.deepEqual(h.spoken, ["聞いてるよ。"]);
});

test("相槌の判定後に本人が黙れば、次の相槌は8秒未満でも見送られない", async t => {
  const h = await game(t, { answer: n => n === 1 ? "<silent>" : "うん。" });
  h.say("それでね");
  h.decisions[0].resolve({ choice: "backchannel" });
  await settle();
  assert.match(h.asks[0].at(-1).text, /相槌を打つタイミング/);
  assert.deepEqual(h.spoken, []);
  await h.until(5);
  h.say("ちょっと驚いたんだ");
  h.decisions[1].resolve({ choice: "backchannel" });
  await settle();
  assert.deepEqual(h.accepted.map(c => c.choice), ["backchannel", "backchannel"]);
  assert.deepEqual(h.records.map(r => r.windowSeqs), [[0], [1]]);
  assert.deepEqual(h.spoken, ["うん。"]);
});

test("静かな画面では黙って見た時点から数え直さず、元の沈黙タイマーで話せる", async t => {
  const h = await game(t, { answer: n => n === 1 ? "<silent>" : "さっきの話だけど。" });
  await h.until(SILENCE_BASE_MS / 100 - 1);
  assert.equal(h.events.at(-1).reason, "intentional-silence");
  assert.deepEqual(h.spoken, []);
  assert.equal(h.asks.length, 1);
  await h.until(SILENCE_BASE_MS / 100);
  assert.deepEqual(h.accepted.map(c => c.type), ["visual-intuition", "silence"]);
  assert.deepEqual(h.spoken, ["さっきの話だけど。"]);
  assert.equal(h.decisions.length, 0);
});

test("self-fire turned off during inference stays muted for that turn after re-enabling", async t => {
  const h = await fixture(t);
  h.ready(10);
  await settle();
  const first = h.fires[0];
  h.server.setSelfFireEnabled(false);
  h.server.setSelfFireEnabled(true);
  assert.equal(first.options.canSpeakForIntuition(), false);
  first.resolve({ fired: false, reason: "intuition-muted" });
  h.ready(40);
  await settle();
  await settle();
  assert.equal(h.fires[1].options.canSpeakForIntuition(), true);
  h.fires[1].resolve({ fired: false, reason: "intentional-silence" });
});

for (const outcome of ["spoken", "silent", "late speech", "error", "interrupted"]) {
  test("deferred manual fire acknowledges only delivered speech: " + outcome, async t => {
    const asks = [];
    const thought = Promise.withResolvers(), manual = Promise.withResolvers();
    const spoken = [];
    const h = await fixture(t, {
      factory(hooks, nowImpl) {
        return createFireOrchestrator({
          ...hooks, nowImpl,
          session: {
            conversationKey: () => "same",
            async ask(content) {
              asks.push(content);
              if (asks.length === 1) return thought.promise;
              if (asks.length === 2) return manual.promise;
              return { replyText: "<silent>" };
            }
          },
          speakImpl: async text => {
            spoken.push(text);
            return { timeline: [], rttMs: 0, wavDurationSec: 0, wavPath: "unused" };
          },
          player: { play() {} }, channel: { sendSpeech: async () => ({ result: "accepted" }) }
        });
      }
    });
    h.ready(10);
    await settle();
    assert.equal(asks.length, 1);
    h.say("あの攻撃さ");
    const queued = h.manual();
    await h.responseWaiting;
    thought.resolve({ replyText: "<silent>" });
    await settle();
    assert.equal(asks.length, 2);
    assert.match(asks[1], /あの攻撃さ/);
    if (outcome === "late speech") h.say("この後の動きはどう思う？");
    if (outcome === "error") manual.reject(new Error("fake model failure"));
    else if (outcome === "interrupted") manual.reject(new TurnInterruptedError());
    else manual.resolve({ replyText: outcome === "spoken" ? "見てたよ。" : "<silent>" });
    const result = await queued;
    await settle();
    assert.equal(asks.length, 2);
    if (outcome === "spoken" || outcome === "silent") {
      assert.equal(h.decisions.length, 0, "the manual turn already handled the only new speech");
      assert.equal(result.fired, outcome === "spoken");
      if (outcome === "silent") assert.equal(result.reason, "intentional-silence");
      assert.deepEqual(spoken, outcome === "spoken" ? ["見てたよ。"] : []);
      return;
    }
    assert.equal(h.decisions.length, 1);
    if (outcome === "error") assert.equal(result.reason, "error");
    if (outcome === "interrupted") assert.equal(result.reason, "turn-interrupted");
    h.decisions[0].resolve({ choice: "respond" });
    await settle();
    assert.equal(asks.length, 3);
    if (outcome === "late speech") {
      assert.match(asks[2], /この後の動きはどう思う/);
      assert.doesNotMatch(asks[2], /あの攻撃さ/);
    } else {
      assert.match(asks[2], /あの攻撃さ/);
    }
  });
}
