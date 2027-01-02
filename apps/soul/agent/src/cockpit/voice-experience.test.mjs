import test from "node:test";
import assert from "node:assert/strict";
import { createVoiceExperience } from "./voice-experience.mjs";

function fixture({ screen = true } = {}) {
  let clock = 10_000;
  const timers = new Set(), events = [], counts = { held: 0, released: 0, ready: 0, reset: 0 };
  const voice = createVoiceExperience({
    nowImpl: () => clock,
    setTimeoutImpl(callback, delay) {
      const timer = { callback, at: clock + delay };
      timers.add(timer);
      return timer;
    },
    clearTimeoutImpl: timer => timers.delete(timer),
    holdScreen() {
      counts.held++;
      return {
        peek: () => screen ? { frames: [{ capturedAtMs: 9900 }, { capturedAtMs: clock }], isCurrent: () => false } : null,
        release() { counts.released++; }
      };
    },
    onReady: () => counts.ready++, onReset: () => counts.reset++, onEvent: event => events.push(event)
  });
  return {
    voice, events, counts, timers,
    mark: id => voice.mark({ id, speakerId: "streamer", atMs: clock, tMs: 5, strength: 2.4 }),
    heard: (id, text = "ビームだよビーム", seq = 7) => voice.words({ id, outcome: "heard", text, seq }),
    discarded: (id, text) => voice.words({ id, outcome: "discarded", text, reason: "cough" }),
    lost: id => voice.words({ id, outcome: "lost", text: null }),
    advance(ms) {
      const end = clock + ms;
      for (;;) {
        const next = [...timers].filter(timer => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.delete(next);
        clock = next.at;
        next.callback();
      }
      clock = end;
    },
    kinds: () => events.map(event => event.kind),
    clean() {
      assert.equal(counts.held, counts.released, "every held screen is released once");
      assert.equal(timers.size, 0);
      assert.equal(voice.formingSince(), null);
      assert.equal(voice.peek(), null);
    }
  };
}

test("ready needs both two seconds and the words, in either order", () => {
  for (const wordsFirst of [true, false]) {
    const h = fixture();
    h.mark(1);
    assert.equal(h.voice.formingSince(), 10_000);
    if (wordsFirst) h.heard(1);
    h.advance(1999);
    assert.equal(h.voice.peek(), null);
    assert.equal(h.voice.take(), null, "a plain take leaves a forming experience alone");
    h.advance(wordsFirst ? 1 : 3001);
    if (!wordsFirst) {
      assert.equal(h.voice.peek(), null);
      h.heard(1);
    }
    assert.equal(h.counts.ready, 1);
    assert.equal(h.voice.formingSince(), null);
    const { isCurrent, screen, ...rest } = h.voice.take();
    assert.deepEqual(rest, {
      speakerId: "streamer", atMs: 10_000, readyAtMs: wordsFirst ? 12_000 : 15_000, text: "ビームだよビーム", seq: 7
    });
    assert.deepEqual(screen.frames.map(f => f.capturedAtMs), [9900, rest.readyAtMs]);
    assert.equal(isCurrent(), true, "a stale screen does not end the voice");
    h.clean();
    assert.deepEqual(h.kinds(), ["marked", "words", "ready"]);
  }
});

test("later marks join while forming and held without moving the origin or holding another screen", () => {
  const h = fixture();
  h.mark(1);
  h.advance(1500);
  h.mark(2);
  h.heard(1, "うわっ", 7);
  h.advance(500);
  assert.equal(h.counts.ready, 1, "the first words and the first two seconds decide");
  h.mark(3);
  h.heard(2, "ビーム", 8);
  h.advance(10_000);
  const held = h.voice.take();
  assert.equal(h.counts.ready, 1);
  assert.equal(held.atMs, 10_000);
  assert.equal(held.text, "うわっ");
  assert.equal(h.counts.held, 1);
  h.heard(3);
  h.clean();
});

test("thirty seconds run from the origin whatever follows, with or without words", () => {
  for (const ready of [true, false]) {
    const h = fixture({ screen: false });
    h.mark(1);
    if (ready) h.heard(1);
    h.advance(20_000);
    h.mark(2);
    h.advance(9999);
    assert.equal(h.voice.peek() !== null, ready);
    const snapshot = h.voice.peek();
    if (ready) assert.equal(snapshot.screen, null);
    h.advance(1);
    if (ready) assert.equal(snapshot.isCurrent(), false);
    assert.equal(h.kinds().at(-1), "expired");
    assert.equal(h.counts.reset, 1);
    h.clean();
    h.heard(2);
    assert.equal(h.counts.ready, ready ? 1 : 0);
  }
});

test("lost words end the experience at once and the next mark starts afresh", () => {
  const h = fixture();
  h.mark(1);
  h.advance(300);
  h.lost(1);
  assert.equal(h.kinds().at(-1), "dropped");
  assert.equal(h.counts.reset, 1);
  h.clean();
  h.mark(2);
  assert.equal(h.voice.formingSince(), 10_300);
  h.heard(2);
  h.advance(2000);
  assert.equal(h.voice.take().atMs, 10_300);
  h.clean();
});

test("lost words do not take away what another mark in the same experience heard", () => {
  const h = fixture();
  h.mark(1);
  h.mark(2);
  h.lost(1);
  h.advance(2500);
  assert.equal(h.voice.peek(), null);
  h.heard(2, "ビーム", 9);
  const { atMs, text, seq } = h.voice.take();
  assert.deepEqual([atMs, text, seq], [10_000, "ビーム", 9]);
  h.clean();
});

test("discarded words live unless they are what coughs turn into", () => {
  for (const text of ["うん", "アハハ", "ハハ。", "フッ フッ", "あっ", "えっ", "あれ?"]) {
    const h = fixture();
    h.mark(1);
    h.discarded(1, text);
    h.advance(1999);
    assert.equal(h.counts.reset, 0);
    h.advance(1);
    assert.equal(h.counts.ready, 0, text);
    assert.equal(h.kinds().at(-1), "dropped");
    h.clean();
  }
  const h = fixture();
  h.mark(1);
  h.discarded(1, "うわっ");
  h.advance(2000);
  const { text, seq } = h.voice.take();
  assert.deepEqual([text, seq], ["うわっ", null]);
  h.clean();
});

test("cough-like words survive only with a heard mark in the same experience", () => {
  for (const second of ["heard", "discarded", "lost"]) {
    const h = fixture();
    h.mark(1);
    h.discarded(1, "あっ");
    h.advance(1000);
    h.mark(2);
    h.advance(2000);
    assert.equal(h.voice.peek(), null, "the second words may still rescue it");
    h[second](2, second === "lost" ? undefined : second === "heard" ? "ビーム" : "うん");
    assert.equal(h.counts.ready, second === "heard" ? 1 : 0);
    if (second === "heard") {
      const { text, seq, atMs } = h.voice.take();
      assert.deepEqual([text, seq, atMs], ["ビーム", 7, 10_000], "the cough's words are never handed over");
      assert.equal(h.counts.held, 1, "the screen still starts at the first mark");
    }
    h.clean();
  }
});

test("joining uses up a forming experience: with words it is carried, otherwise dropped", () => {
  for (const arrived of ["heard", "cough", "none"]) {
    const h = fixture();
    h.mark(1);
    if (arrived === "heard") h.heard(1, "うわっ");
    if (arrived === "cough") h.discarded(1, "うん");
    h.advance(500);
    const taken = h.voice.take({ joining: true });
    assert.equal(taken?.text, arrived === "heard" ? "うわっ" : undefined);
    if (taken) assert.equal(taken.readyAtMs, 10_500);
    h.clean();
    h.heard(1);
    h.advance(40_000);
    assert.equal(h.counts.ready, 0, "the same mark never comes back");
  }
});

test("cancel releases what is held and revokes what was already taken; a used opportunity does not expire", () => {
  const h = fixture();
  h.mark(1);
  h.heard(1);
  h.advance(29_000);
  const taken = h.voice.take();
  h.advance(5000);
  assert.equal(taken.isCurrent(), true);
  h.mark(2);
  h.voice.cancel();
  assert.equal(taken.isCurrent(), false);
  h.clean();
  h.voice.cancel();
  assert.equal(h.counts.reset, 1);
});

test("a screen that cannot be read is still released, and events carry no content", () => {
  let released = 0;
  const events = [];
  const voice = createVoiceExperience({
    nowImpl: () => 0, setTimeoutImpl: () => null, clearTimeoutImpl() {},
    holdScreen: () => ({ peek() { throw new Error("unreadable"); }, release() { released++; } }),
    onEvent: event => events.push(event)
  });
  voice.mark({ id: 1, speakerId: "secret-name", atMs: 0, strength: 2 });
  voice.words({ id: 1, outcome: "heard", text: "secret-words", seq: 1 });
  assert.throws(() => voice.take({ joining: true }));
  assert.equal(released, 1);
  assert.doesNotMatch(JSON.stringify(events), /secret/);
});
