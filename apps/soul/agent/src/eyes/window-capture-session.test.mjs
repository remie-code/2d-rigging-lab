import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as turn } from "node:timers/promises";
import { createWindowCaptureSession } from "./window-capture-session.mjs";
import { createVisionHistory } from "./vision-history.mjs";
import { createGameDialogueOcrScheduler } from "./game-dialogue-ocr-scheduler.mjs";
import { createVenueWindowAudio } from "../cockpit/venue/window-audio.mjs";

const title = "  Sample  ";
const first = { title, pid: 42, hwnd: "123", processStartedAt: "999", key: "42:123:999" };
const second = { ...first, hwnd: "345", key: "42:345:999" };

function setup() {
  const h = {
    states: [], cameras: [], calls: [], modes: [], lookups: 0, now: 1000,
    resolve: () => ({ target: first }),
    deliver: image => image
  };
  h.session = createWindowCaptureSession({
    now: () => h.now,
    onState: ({ state }) => h.states.push(state),
    resolveTarget: (...args) => { h.lookups++; return h.resolve(...args); },
    createCamera(target, { onEvent }) {
      const closed = Promise.withResolvers();
      const camera = {
        event: onEvent, target, closed: closed.promise, crash: closed.resolve, stopped: false,
        stop() { this.stopped = true; closed.resolve(); return closed.promise; },
        capture({ maxSide, secondarySide, sample, gray }) {
          h.modes.push({ sample, gray });
          h.calls.push([maxSide, secondarySide]);
          const image = width => ({
            capturedAtMs: h.now, windowIdentity: target.key, jpegBase64: String(h.now) + "/" + width,
            width, height: 100, elapsedMs: 1
          });
          return h.deliver({ ...image(maxSide), ...(gray ? { gray: new Uint8Array(320 * 180) } : {}), ...(secondarySide ? { secondary: image(secondarySide) } : {}) });
        }
      };
      h.cameras.push(camera);
      return camera;
    }
  });
  return h;
}

test("one helper and one fresh frame serve simultaneous requests at both resolutions", async () => {
  const h = setup();
  const s = h.session;
  assert.deepEqual(s.status(), { state: "unset" });
  s.setSource(1, title);
  assert.equal(s.status().state, "waiting");
  assert.equal(h.lookups, 0);
  assert.equal((await s.capture(title.trim())).error.kind, "notFound");
  const [history, ocr, fire] = await Promise.all([
    s.capture(title, { background: true }), s.capture(title, { maxSide: 1474 }), s.capture(title)
  ]);
  assert.equal(fire.width, 1024);
  assert.equal(ocr.width, 1474);
  assert.equal(ocr.capturedAtMs, fire.capturedAtMs);
  assert.equal(fire.jpegBase64, history.jpegBase64);
  assert.equal("secondary" in history, false);
  assert.deepEqual(h.calls, [[1024, 1474]]);
  s.setSource(1, title);
  h.now += 500;
  assert.notEqual((await s.capture(title)).jpegBase64, history.jpegBase64);
  assert.equal(h.cameras.length, 1);
  assert.equal(h.lookups, 1);
  await s.stop();
  assert.deepEqual(h.states, ["waiting", "capturing", "unset"]);
  assert.equal(fire.isCurrent(), false);
  assert.equal(h.cameras[0].stopped, true);
});

test("speech during in-flight background capture gets a later frame, OCR abort does not poison it", async () => {
  const h = setup();
  const s = h.session;
  s.setSource(1, title);
  const started = Promise.withResolvers(), proceed = Promise.withResolvers();
  h.deliver = async image => { started.resolve(); await proceed.promise; return image; };
  const sample = s.capture(title, { background: true });
  await started.promise;
  h.now += 50;
  const fire = s.capture(title);
  const controller = new AbortController();
  const ocr = s.capture(title, { maxSide: 1474, signal: controller.signal });
  controller.abort();
  proceed.resolve();
  assert.equal((await sample).capturedAtMs, 1000);
  assert.equal((await fire).capturedAtMs, 1050);
  assert.equal((await ocr).error.kind, "aborted");
  assert.deepEqual(h.calls, [[1024, undefined], [1024, undefined]]);
  await s.stop();
});

test("late resolution, late capture, closed venues and reused titles cannot republish old results", async () => {
  const h = setup();
  const s = h.session;
  const lookup = Promise.withResolvers();
  const started = Promise.withResolvers();
  h.resolve = (_, { signal }) => { started.resolve(signal); return lookup.promise; };
  s.setSource(1, title);
  const a = s.capture(title);
  const signal = await started.promise;
  s.setSource(1, "other");
  assert.equal(signal.aborted, true);
  assert.equal((await a).error.kind, "aborted");
  lookup.resolve({ target: first });
  await turn();
  assert.equal(h.cameras.length, 0);
  const late = Promise.withResolvers();
  const sent = Promise.withResolvers();
  h.resolve = () => ({ target: first });
  h.deliver = async image => { sent.resolve(); await late.promise; return image; };
  s.setSource(1, title);
  const b = s.capture(title);
  await sent.promise;
  await s.stop();
  assert.equal((await b).error.kind, "aborted");
  s.setSource(2, title);
  h.resolve = () => ({ target: second });
  h.deliver = image => image;
  const fresh = await s.capture(title);
  late.resolve();
  h.cameras[0].event("lost");
  await turn();
  assert.equal(fresh.windowIdentity, second.key);
  assert.equal(fresh.isCurrent(), true);
  assert.equal(s.status().state, "capturing");
  await s.stop();
});

test("ambiguity fails closed, keeps retries bounded and re-resolves after loss or exit", async () => {
  const h = setup();
  const s = h.session;
  s.setSource(1, title);
  h.resolve = () => ({ error: { kind: "ambiguous" } });
  assert.equal((await s.capture(title)).error.kind, "notFound");
  assert.equal(s.status().state, "ambiguous");
  assert.equal(h.cameras.length, 0);
  await s.capture(title, { background: true });
  await s.capture(title, { maxSide: 1474 });
  assert.equal(h.lookups, 1);
  h.now += 1000;
  h.resolve = () => ({ target: first });
  const initial = await s.capture(title, { background: true });
  h.cameras[0].event("lost");
  assert.equal(initial.isCurrent(), false);
  assert.equal(s.status().state, "notFound");
  h.resolve = () => ({ target: second });
  const fresh = await s.capture(title);
  assert.equal(fresh.windowIdentity, second.key);
  assert.equal((await s.capture(title, { background: true })).windowIdentity, second.key);
  assert.equal((await s.capture(title, { maxSide: 1474 })).windowIdentity, second.key);
  h.cameras[1].crash();
  await turn();
  assert.equal(s.status().state, "failed");
  assert.equal(fresh.isCurrent(), false);
  assert.equal((await s.capture(title)).windowIdentity, second.key);
  h.deliver = () => ({ error: { kind: "timeout" } });
  assert.equal((await s.capture(title)).error.kind, "timeout");
  assert.equal(h.cameras[2].stopped, true);
  assert.equal(s.status().state, "failed");
  await s.stop();
});

test("pinned audio and camera leases both gate delivery, without resolving another window", async () => {
  const h = setup();
  const s = h.session;
  const buffer = {};
  let state, update;
  const audio = createVenueWindowAudio({ captureFactory({ onState }) {
    update = target => {
      state = { target, status: target ? "capturing" : "resolving", generation: (state?.generation ?? 0) + 1 };
      onState(state);
      s.setAudioTarget(target);
    };
    return { stop() {}, setTarget() { update(null); }, getState: () => state };
  } });
  s.setSource(buffer, title, true);
  audio.sync({ buffer, title, fixed: true, live: true });
  const capture = audio.guardCapture(s.capture);
  assert.equal((await capture(title)).error.kind, "notFound");
  update(first);
  const previous = await capture(title);
  assert.equal(previous.windowIdentity, first.key);
  h.cameras[0].event("paused");
  h.cameras[0].event("resumed");
  assert.equal(previous.isCurrent(), false);
  const resumed = await capture(title);
  update(second);
  assert.equal(resumed.isCurrent(), false);
  assert.equal((await s.capture(title, { target: first })).error.kind, "aborted");
  assert.equal((await capture(title)).windowIdentity, second.key);
  assert.equal(h.cameras[0].stopped, true);
  update(null);
  assert.equal((await capture(title)).error.kind, "notFound");
  assert.equal(h.cameras[1].stopped, true);
  assert.equal((await s.capture(title, { target: first })).error.kind, "aborted");
  assert.equal((await s.capture(title)).error.kind, "notFound");
  assert.equal(h.cameras.length, 2);
  assert.equal(h.lookups, 0);
  await s.stop();
});

test("real history and OCR share a camera; paused windows invalidate even between sampler ticks", async () => {
  const h = setup();
  const s = h.session;
  const timers = new Map();
  const options = {
    captureImpl: s.capture, nowImpl: () => h.now,
    setIntervalImpl(fn, ms) { timers.set(ms, fn); return ms; },
    clearIntervalImpl(ms) { timers.delete(ms); }
  };
  const history = createVisionHistory(options);
  const texts = [];
  const ocr = createGameDialogueOcrScheduler({ ...options, recognizeImpl(image) {
    texts.push(image.jpegBase64);
    return { error: { kind: "blank" } };
  } });
  const venue = {};
  s.setSource(venue, title);
  history.setSource(venue, title);
  ocr.setSource(venue, title);
  await turn();
  await turn();
  assert.deepEqual(texts, ["1000/1474"]);
  assert.deepEqual(h.calls, [[1024, 1474]]);
  h.now += 500;
  timers.get(500)();
  await turn();
  h.now += 500;
  const fresh = await history.capture(title);
  assert.deepEqual(fresh.frames.map(f => f.offsetMs), [-1000, -500, 0]);
  h.cameras[0].event("paused");
  assert.equal(s.status().state, "minimized");
  h.cameras[0].event("resumed");
  assert.equal(s.status().state, "waiting");
  h.now += 50;
  assert.deepEqual((await history.capture(title)).frames.map(f => f.offsetMs), [0]);
  history.stop();
  ocr.setSource(null);
  await s.stop();
  assert.equal(timers.size, 0);
  s.setSource(2, title);
  history.setSource(2, title, { frameCount: 1 });
  assert.equal(timers.size, 0);
  assert.equal(h.cameras.length, 1);
  assert.equal((await history.capture(title)).frames.length, 1);
  assert.equal(h.cameras.length, 2);
  history.stop();
  await s.stop();
});

test("a static WGC frame keeps its original time and is not multiplied by history ticks", async () => {
  const h = setup();
  const s = h.session;
  let tick;
  const history = createVisionHistory({
    captureImpl: s.capture, nowImpl: () => h.now,
    setIntervalImpl(run) { tick = run; return 1; }, clearIntervalImpl() {}
  });
  const ocrTimes = [];
  const ocr = createGameDialogueOcrScheduler({
    captureImpl: s.capture, nowImpl: () => h.now,
    recognizeImpl(frame) { ocrTimes.push(frame.capturedAtMs); return { error: { kind: "blank" } }; },
    setIntervalImpl() { return 1; }, clearIntervalImpl() {}
  });
  h.deliver = image => ({
    ...image, capturedAtMs: 980, jpegBase64: "still",
    ...(image.secondary ? { secondary: { ...image.secondary, capturedAtMs: 980, jpegBase64: "still" } } : {})
  });
  s.setSource(1, title);
  history.setSource(1, title);
  await turn();
  await turn();
  h.now = 1500;
  tick();
  await turn();
  h.now = 2000;
  ocr.setSource({}, title);
  const result = await history.capture(title);
  await turn();
  if (result.error) throw new Error(result.error.message);
  assert.equal(result.capturedAtMs, 980);
  assert.equal(result.requestedAtMs, 2000);
  assert.deepEqual(result.frames.map(f => f.jpegBase64), ["still"]);
  assert.deepEqual(ocrTimes, [980]);
  h.cameras[0].event("resized");
  assert.equal(result.isCurrent(), false);
  assert.equal(s.status().state, "waiting");
  history.stop();
  ocr.setSource(null);
  await s.stop();
});

test("an observation never downgrades the fresh-frame request of speech, history or OCR", async () => {
  const h = setup();
  const s = h.session;
  s.setSource(1, title);
  const sample = () => s.capture(title, { observe: true });
  const [observed, ocr, fire, history] = await Promise.all([
    sample(), s.capture(title, { maxSide: 1474 }), s.capture(title), s.capture(title, { background: true })
  ]);
  assert.deepEqual(h.modes, [{ sample: false, gray: true }]);
  assert.deepEqual(h.calls, [[1474, 1024]]);
  assert.equal(observed.gray.length, 57600);
  assert.equal(observed.width, 1024);
  assert.equal(observed.capturedAtMs, ocr.capturedAtMs);
  assert.equal(ocr.width, 1474);
  assert.equal(fire.width, 1024);
  assert.equal(history.width, 1024);
  for (const frame of [fire, history, ocr]) assert.equal("gray" in frame, false);

  h.deliver = () => ({ error: { kind: "gap" } });
  assert.equal((await sample()).error.kind, "gap");
  assert.deepEqual(h.modes[1], { sample: true, gray: true });
  assert.equal(observed.isCurrent(), true);
  h.deliver = image => image;
  await Promise.all([sample(), s.capture(title, { maxSide: 1474 })]);
  assert.deepEqual(h.calls[2], [1474, undefined]);
  assert.deepEqual(h.modes[2], { sample: false, gray: true });
  assert.equal(h.cameras.length, 1);
  await s.stop();
});

test("speech and OCR arriving during observation receive their own later frame after a cancellation", async () => {
  const h = setup();
  const s = h.session;
  const started = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  const controller = new AbortController();
  s.setSource(1, title);
  h.deliver = async image => { started.resolve(); await proceed.promise; return image; };
  const pending = s.capture(title, { observe: true, signal: controller.signal });
  await started.promise;
  h.now += 30;
  const fire = s.capture(title);
  const ocr = s.capture(title, { maxSide: 1474 });
  controller.abort();
  assert.equal((await pending).error.kind, "aborted");
  proceed.resolve();
  assert.equal((await fire).capturedAtMs, 1030);
  assert.equal((await ocr).capturedAtMs, 1030);
  assert.deepEqual(h.modes, [{ sample: true, gray: true }, { sample: false, gray: false }]);
  assert.equal(h.cameras.length, 1);
  await s.stop();
});

test("observation honors same-title window selection, revokes a late frame and stops on ambiguity", async () => {
  const h = setup();
  const s = h.session;
  const requested = [];
  h.resolve = (name, { selection }) => {
    requested.push([name, selection?.key]);
    return selection ? { target: selection } : { error: { kind: "ambiguous" } };
  };
  const observe = () => s.capture(title, { observe: true });
  s.setSource({ selection: first }, title);
  const original = await observe();
  assert.equal(original.windowIdentity, first.key);
  assert.equal(original.gray.length, 57600);
  const sent = Promise.withResolvers();
  const late = Promise.withResolvers();
  h.deliver = image => { sent.resolve(); return late.promise.then(() => image); };
  const old = observe();
  await sent.promise;
  s.setSource({ selection: second }, title);
  assert.equal(original.isCurrent(), false);
  assert.equal((await old).error.kind, "aborted");
  h.deliver = image => image;
  const [fresh, fire, ocr] = await Promise.all([observe(), s.capture(title), s.capture(title, { maxSide: 1474 })]);
  late.resolve();
  await turn();
  assert.ok([fresh, fire, ocr].every(frame => frame.windowIdentity === second.key && frame.isCurrent()));
  assert.equal(fresh.gray.length, 57600);
  assert.equal(h.cameras[0].stopped, true);
  s.setSource({ selection: null }, title);
  assert.equal(fresh.isCurrent(), false);
  assert.equal((await observe()).error.kind, "notFound");
  assert.equal(s.status().state, "ambiguous");
  assert.deepEqual(requested, [[title, first.key], [title, second.key], [title, undefined]]);
  assert.equal(h.cameras.length, 2);
  await s.stop();
});
