import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as settle } from "node:timers/promises";
import { createVisualThinking } from "./visual-thinking.mjs";
import { createVoiceExperience } from "./voice-experience.mjs";

// The eyes are a stand-in with the contract's shape. The voice experience is
// real. A virtual clock drives every timer.
function fixture({ overlapYields = true } = {}) {
  let clock = 10_000, seen = null, formingAtMs = null, nextId = 1, eyeRevision = 0;
  const timers = new Set(), fires = [], eyeEvents = [], voiceEvents = [], holds = { held: 0, released: 0 };
  const state = { available: true, eyes: true, ears: true, judging: false, busy: false, enabled: true, generation: 1 };
  const nowImpl = () => clock;
  const setTimeoutImpl = (callback, delay) => {
    const timer = { callback, at: clock + delay };
    timers.add(timer);
    return timer;
  };
  const clearTimeoutImpl = timer => timers.delete(timer);
  let thinking;
  const voice = createVoiceExperience({
    nowImpl, setTimeoutImpl, clearTimeoutImpl,
    holdScreen() {
      holds.held++;
      return { peek: () => ({ frames: [{ capturedAtMs: clock }], isCurrent: () => true }), release() { holds.released++; } };
    },
    onReady: () => thinking.wake(), onReset: () => thinking.reset(), onEvent: event => voiceEvents.push(event)
  });
  const experience = {
    peek: () => seen,
    take() { const value = seen; seen = null; return value; },
    formingSince: () => formingAtMs
  };
  // The same claim and settlement as the cockpit's trackFire.
  let inFlight = 0;
  function fire(requested) {
    const deferred = thinking.defer(requested);
    if (deferred) return deferred;
    const options = thinking.merge(requested);
    const turn = Promise.withResolvers();
    inFlight++;
    thinking.started(options);
    const settled = turn.promise.catch(() => undefined).then(result => {
      inFlight--;
      thinking.settled(options, result);
      thinking.wake();
      return result;
    });
    fires.push({ options, finish: async (result = { fired: true }) => { turn.resolve(result); await settled; await settle(); } });
    return settled;
  }
  thinking = createVisualThinking({
    experience, voice, nowImpl, fire, setTimeoutImpl, clearTimeoutImpl,
    onEvent: event => eyeEvents.push(event), onVoiceEvent: event => voiceEvents.push(event),
    available: () => state.available, observing: () => state.eyes, voiceObserving: () => state.ears,
    judging: () => state.judging, busy: () => state.busy || inFlight > 0, enabled: () => state.enabled,
    generation: () => state.generation, yieldToSpeech: () => overlapYields
  });
  return {
    state, thinking, voice, fires, fire, timers, holds, eyeEvents, voiceEvents, nowImpl,
    mark() {
      const id = nextId++;
      voice.mark({ id, speakerId: "streamer", atMs: clock, tMs: 0, strength: 2.2 });
      return id;
    },
    words: (id, text = "ビームだよビーム", outcome = "heard") => voice.words({ id, outcome, text, seq: outcome === "heard" ? id : null }),
    eyesStart() { formingAtMs = clock; },
    eyesReady(startTick = 10) {
      const revision = eyeRevision;
      formingAtMs = null;
      seen ??= { startTick, confirmedTick: startTick + 20, readyAtMs: clock, frames: [], isCurrent: () => revision === eyeRevision };
      thinking.wake();
    },
    eyesVanish() { formingAtMs = null; }, // Familiar or unavailable: no signal at all.
    eyesReset() { eyeRevision++; seen = formingAtMs = null; thinking.reset(); },
    async advance(ms) {
      const end = clock + ms;
      await settle();
      for (;;) {
        const next = [...timers].filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.delete(next);
        clock = next.at;
        next.callback();
        await settle();
      }
      clock = end;
      await settle();
    }
  };
}

const shape = ({ options }) => [options.cause.type, !!options.intuition, !!options.voice, options.intuitionOnly];
const EYES = ["visual-intuition", true, false, true];
const EARS = ["voice-intuition", false, true, true];
const BOTH = ["visual-intuition", true, true, true];

test("the eyes alone and the ears alone each think once", async () => {
  const eyes = fixture();
  eyes.eyesReady();
  await settle();
  assert.deepEqual(eyes.fires.map(shape), [EYES]);

  const h = fixture();
  h.words(h.mark());
  await h.advance(1999);
  assert.equal(h.fires.length, 0);
  await h.advance(1);
  assert.deepEqual(h.fires.map(shape), [EARS]);
  assert.equal("intuition" in h.fires[0].options, false);
  await h.fires[0].finish({ fired: false, reason: "intentional-silence" });
  await h.advance(60_000);
  assert.equal(h.fires.length, 1);
  assert.deepEqual(h.voiceEvents.map(e => e.kind), ["marked", "words", "ready", "thinking", "completed"]);
  assert.equal(h.voiceEvents.at(-1).reason, "intentional-silence");
  assert.deepEqual(h.eyeEvents, []);
  assert.equal(h.holds.held, h.holds.released);
});

test("never starts while speech or a judgment is going on", async () => {
  const h = fixture();
  h.state.judging = true;
  h.words(h.mark());
  await h.advance(8000);
  assert.equal(h.fires.length, 0);
  h.state.judging = false;
  h.thinking.wake();
  await settle();
  assert.deepEqual(h.fires.map(shape), [EARS]);
});

test("the side ready first waits for the other if it had begun, and both are thought about once", async () => {
  const eyesFirst = fixture();
  const id = eyesFirst.mark();
  await eyesFirst.advance(500);
  eyesFirst.eyesReady();
  await eyesFirst.advance(4000);
  assert.equal(eyesFirst.fires.length, 0);
  eyesFirst.words(id);
  await settle();
  assert.deepEqual(eyesFirst.fires.map(shape), [BOTH]);

  const earsFirst = fixture();
  earsFirst.words(earsFirst.mark());
  await earsFirst.advance(1000);
  earsFirst.eyesStart();
  await earsFirst.advance(1500);
  assert.equal(earsFirst.fires.length, 0);
  earsFirst.eyesReady();
  await settle();
  assert.deepEqual(earsFirst.fires.map(shape), [BOTH]);

  for (const h of [eyesFirst, earsFirst]) {
    await h.fires[0].finish();
    await h.advance(60_000);
    assert.equal(h.fires.length, 1);
    assert.equal(h.holds.held, h.holds.released);
  }
});

test("what begins after the other became ready is not waited for", async () => {
  const eyesFirst = fixture();
  eyesFirst.state.judging = true;
  eyesFirst.eyesReady();
  await eyesFirst.advance(100);
  const id = eyesFirst.mark();
  eyesFirst.state.judging = false;
  eyesFirst.thinking.wake();
  await settle();
  assert.deepEqual(eyesFirst.fires.map(shape), [EYES]);
  eyesFirst.words(id);
  await eyesFirst.fires[0].finish();
  await eyesFirst.advance(2000);
  assert.deepEqual(eyesFirst.fires.map(shape), [EYES, EARS]);

  const earsFirst = fixture();
  earsFirst.state.judging = true;
  earsFirst.words(earsFirst.mark());
  await earsFirst.advance(2100);
  earsFirst.eyesStart();
  earsFirst.state.judging = false;
  earsFirst.thinking.wake();
  await settle();
  assert.deepEqual(earsFirst.fires.map(shape), [EARS]);
});

test("eyes waiting for the ears go on when the words are lost, cough-like, late forever or cancelled", async () => {
  for (const [name, finish, ms] of [
    ["lost", (h, id) => h.words(id, null, "lost"), 0],
    ["cough-like", (h, id) => h.words(id, "うん", "discarded"), 2000],
    ["never", () => {}, 30_000],
    ["cancelled", h => h.voice.cancel(), 0],
    ["switched off", h => { h.state.ears = false; }, 200]
  ]) {
    const h = fixture();
    const id = h.mark();
    await h.advance(100);
    h.eyesReady();
    await settle();
    assert.equal(h.fires.length, 0, name);
    finish(h, id);
    await h.advance(ms);
    assert.deepEqual(h.fires.map(shape), [EYES], name);
  }
});

test("ears waiting for the eyes go on when the eyes reset, stop, vanish silently or are switched off", async () => {
  for (const [name, finish] of [
    ["reset", h => h.eyesReset()],
    ["vanished", h => h.eyesVanish()],
    ["switched off", h => { h.state.eyes = false; }]
  ]) {
    const h = fixture();
    h.words(h.mark());
    await h.advance(500);
    h.eyesStart();
    await h.advance(2000);
    assert.equal(h.fires.length, 0, name);
    finish(h);
    await h.advance(200);
    assert.deepEqual(h.fires.map(shape), [EARS], name);
  }
  // Even eyes that never finish cannot keep the ears, their screen or a timer forever.
  const h = fixture();
  h.eyesStart();
  h.words(h.mark());
  await h.advance(40_000);
  assert.equal(h.fires.length, 0);
  assert.equal(h.holds.released, 1);
  assert.equal(h.timers.size, 0);
});

test("an eye reset between the wake and the start does not strand a ready voice", async () => {
  const h = fixture();
  h.state.judging = true;
  h.words(h.mark());
  await h.advance(2000);
  h.state.judging = false;
  h.thinking.wake();
  h.eyesReset();
  await settle();
  assert.deepEqual(h.fires.map(shape), [EARS]);
});

test("an ordinary reply carries what is ready or already in words, and the same mark never thinks again", async () => {
  for (const [name, text, outcome, after, carried] of [
    ["ready", "うわっ", "heard", 2000, true],
    ["forming with words", "うわっ", "heard", 500, true],
    ["forming without words", null, null, 500, false],
    ["forming with a cough", "うん", "discarded", 500, false]
  ]) {
    const h = fixture();
    h.state.judging = true;
    const id = h.mark();
    if (outcome) h.words(id, text, outcome);
    await h.advance(after);
    h.state.judging = false;
    h.eyesReady();
    void h.fire({ cause: { type: "speak-now", choice: "respond" } });
    assert.deepEqual(h.fires.map(shape), [["speak-now", true, carried, false]], name);
    assert.equal(h.fires[0].options.canSpeakForIntuition, undefined);
    if (!outcome) h.words(id);
    await h.fires[0].finish();
    await h.advance(60_000);
    assert.equal(h.fires.length, 1, name);
    assert.equal(h.holds.held, h.holds.released);
    assert.equal(h.voiceEvents.filter(e => e.kind === "joined").length, carried ? 1 : 0);
  }
});

test("only a reply to the speaker uses up a forming voice; anything may carry a ready one", async () => {
  for (const [cause, reply] of [
    [{ type: "manual" }, true], [{ type: "call" }, true], [{ type: "turn-end" }, true],
    [{ type: "speak-now", choice: "respond" }, true], [{ type: "speak-now", choice: "initiate" }, true],
    [{ type: "speak-now", choice: "look" }, true], [{ type: "speak-now", choice: "backchannel" }, false],
    ...["comment-react", "comment", "comment-call", "silence", "interjection", "recall", "local-task-result"]
      .map(type => [{ type }, false])
  ]) {
    const name = JSON.stringify(cause);
    const forming = fixture();
    forming.words(forming.mark());
    await forming.advance(500);
    void forming.fire({ cause });
    assert.equal(!!forming.fires[0].options.voice, reply, name);
    await forming.fires[0].finish();
    await forming.advance(2000);
    assert.deepEqual(forming.fires.slice(1).map(shape), reply ? [] : [EARS], name);
    assert.equal(forming.holds.held, forming.holds.released);

    const ready = fixture();
    ready.state.judging = true;
    ready.words(ready.mark());
    await ready.advance(2000);
    void ready.fire({ cause });
    assert.equal(!!ready.fires[0].options.voice, true, name);
    await ready.fires[0].finish();
    ready.state.judging = false;
    await ready.advance(60_000);
    assert.equal(ready.fires.length, 1, name);
  }
});

test("a refused reply during another turn leaves the voice experience intact", async () => {
  const h = fixture();
  h.state.busy = true;
  h.words(h.mark());
  await h.advance(2000);
  const options = { cause: { type: "call" } };
  assert.equal(h.thinking.merge(options), options);
  h.state.busy = false;
  h.thinking.wake();
  await settle();
  assert.deepEqual(h.fires.map(shape), [EARS]);
});

test("words arriving during a voice thought follow the overlap setting, without asking again", async () => {
  for (const overlapYields of [false, true]) {
    const h = fixture({ overlapYields });
    h.words(h.mark());
    await h.advance(2000);
    const { options, finish } = h.fires[0];
    assert.equal(options.canSpeakForIntuition(), true);
    h.thinking.transcript({ speaker: "you", seq: 9 });
    assert.equal(options.canSpeakForIntuition(), !overlapYields);
    await finish({ fired: false, reason: "intuition-muted" });
    await h.advance(60_000);
    assert.equal(h.fires.length, 1);
  }
});

test("a manual reply waits for a voice thought, then runs without its restriction", async () => {
  const h = fixture();
  h.words(h.mark());
  await h.advance(2000);
  const manual = h.fire({ cause: { type: "manual" } });
  assert.equal(h.fires.length, 1);
  assert.equal(h.fires[0].options.canSpeakForIntuition(), false);
  await h.fires[0].finish({ fired: false, reason: "intuition-muted" });
  assert.deepEqual(shape(h.fires[1]), ["manual", false, false, undefined]);
  await h.fires[1].finish();
  assert.equal((await manual).fired, true);
});

test("permission to speak is revoked by a mute, self-fire off or a new venue", async () => {
  for (const revoke of [h => h.thinking.mute(), h => { h.state.enabled = false; }, h => { h.state.generation++; }]) {
    const h = fixture();
    h.words(h.mark());
    await h.advance(2000);
    const { canSpeakForIntuition } = h.fires[0].options;
    h.thinking.mute({ keepVoice: true });
    assert.equal(canSpeakForIntuition(), true, "losing only the screen keeps the voice");
    revoke(h);
    assert.equal(canSpeakForIntuition(), false);
  }
  const eyes = fixture();
  eyes.eyesReady();
  await settle();
  eyes.thinking.mute({ keepVoice: true });
  assert.equal(eyes.fires[0].options.canSpeakForIntuition(), false);
});

test("closing the venue drops the held voice, revokes the running one and answers the waiting reply", async () => {
  const h = fixture();
  h.words(h.mark());
  await h.advance(2000);
  const manual = h.fire({ cause: { type: "manual" } });
  h.words(h.mark());
  h.thinking.cancel();
  h.state.available = false;
  assert.equal((await manual).reason, "inactive");
  assert.equal(h.fires[0].options.canSpeakForIntuition(), false);
  assert.equal(h.fires[0].options.voice.isCurrent(), false);
  assert.equal(h.holds.held, h.holds.released);
  h.state.available = true;
  await h.fires[0].finish({ fired: false, reason: "intuition-stale" });
  await h.advance(60_000);
  assert.equal(h.fires.length, 1);
  assert.equal(h.timers.size, 0);
});

test("no order of events strands a ready side, a held screen or a timer", async () => {
  for (let seed = 1; seed <= 400; seed++) {
    let value = seed;
    const pick = n => {
      value = (Math.imul(value, 1103515245) + 12345) >>> 0;
      return (value >>> 16) % n;
    };
    const h = fixture();
    const ids = [], used = [];
    const trail = [];
    for (let step = 0; step < 25; step++) {
      const action = pick(11);
      trail.push(action);
      if (action === 0) ids.push(h.mark());
      if (action === 1 && ids.length) h.words(ids.shift());
      if (action === 2 && ids.length) h.words(ids.shift(), null, "lost");
      if (action === 3 && ids.length) h.words(ids.shift(), "うん", "discarded");
      if (action === 4) h.eyesStart();
      if (action === 5) h.eyesReady(step);
      if (action === 6) h.eyesVanish();
      if (action === 7) h.eyesReset();
      if (action === 8) { h.state.judging = !h.state.judging; if (!h.state.judging) h.thinking.wake(); }
      if (action === 9 && !h.state.judging) void h.fire({ cause: pick(2) ? { type: "speak-now", choice: "respond" } : { type: "comment-react" } });
      if (action === 10) h.voice.cancel();
      await h.advance(pick(1500));
      while (used.length < h.fires.length && pick(2)) {
        const turn = h.fires[used.length];
        used.push(turn);
        await turn.finish();
      }
    }
    h.state.judging = false;
    h.thinking.wake();
    await h.advance(0);
    for (;;) {
      while (used.length < h.fires.length) {
        const turn = h.fires[used.length];
        used.push(turn);
        await turn.finish();
      }
      await h.advance(31_000);
      if (used.length === h.fires.length) break;
    }
    const context = `seed ${seed}: ${trail}`;
    assert.equal(h.holds.held, h.holds.released, context);
    assert.equal(h.timers.size, 0, context);
    assert.equal(h.thinking.standalone(), false, context);
    h.thinking.wake();
    await settle();
    assert.equal(h.fires.length, used.length, context + " left something ready");
    const marks = h.fires.filter(f => f.options.voice).map(f => f.options.voice.atMs);
    assert.equal(new Set(marks).size, marks.length, context + " thought twice about one mark");
  }
});

test("switching the ears off silences only thoughts they had a part in", async () => {
  const eyes = fixture();
  eyes.eyesReady();
  await settle();
  assert.equal(eyes.fires[0].options.cause.type, "visual-intuition");
  eyes.thinking.muteVoice();
  assert.equal(eyes.fires[0].options.canSpeakForIntuition(), true);

  const ears = fixture();
  ears.words(ears.mark());
  await ears.advance(2000);
  assert.equal(ears.fires[0].options.cause.type, "voice-intuition");
  assert.equal(ears.fires[0].options.canSpeakForIntuition(), true);
  ears.thinking.muteVoice();
  assert.equal(ears.fires[0].options.canSpeakForIntuition(), false);
});
