import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { setImmediate as tick } from "node:timers/promises";
import { createLongTermVenue } from "../cockpit/long-term-venue.mjs";
import { createTranscriptBuffer } from "../ears/transcript-buffer.mjs";
import { createLongTermIntuitionFixture } from "../long-term-intuition/fixtures.mjs";
import { createLongTermRuntime } from "../long-term-intuition/runtime.mjs";
import { createFireOrchestrator } from "./fire-orchestrator.mjs";
import { prepareVisionInput } from "./vision-input.mjs";

const { occurrence, scope, utterances } = createLongTermIntuitionFixture();
const { experienceId, fragmentId, revision } = occurrence;
const manual = { cause: { type: "manual", vision: false } };

// 場の寿命、購読、照合の制御、推論への合流を通す。索引の I/O とモデルは合成入力で代用する。
async function scene(enabled, mode = "ordinary") {
  const nowImpl = () => 5_000;
  const buffer = createTranscriptBuffer({ nowImpl });
  const connection = { ...scope, buffer, place: { dir: "fixture", roleId: scope.roleId } };
  const events = [], asks = [], matches = [];
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let inFlight = 0;
  const venue = createLongTermVenue({
    connection: () => connection, getSettings: () => ({ stream: { enabled } }),
    nowImpl, canSpeak: () => true, judging: () => false, busy: () => inFlight > 0,
    fire, onDiagnostic: event => events.push(event),
    createRuntime: hooks => createLongTermRuntime({
      ...hooks,
      createIndex: () => ({
        async refresh() {
          if (mode === "index-failed") throw new Error("synthetic failure");
          return { ok: true };
        },
        needsRefresh: () => false,
        async match(_, { utterances }) {
          matches.push(utterances.length);
          if (mode === "match") { started.resolve(); await release.promise; }
          if (mode === "match-failed") throw new Error("synthetic failure");
          const hit = mode === "revision" || mode === "standalone";
          return { ok: true, candidates: hit ? [{ experienceId, fragmentId, revision, sentenceStart: 0, similarity: .8, z: 9 }] : [] };
        },
        async readPassage() { return occurrence; },
        async isCurrent() {
          if (mode === "revision") { started.resolve(); await release.promise; }
          return true;
        },
        close() {}
      })
    })
  });
  const orch = createFireOrchestrator({
    nowImpl, getBuffer: () => buffer, getRecallScope: venue.recallScope, body: false,
    session: { async ask(content, { visionInput }) {
      const at = performance.now();
      const { input, included } = prepareVisionInput(content, visionInput);
      visionInput?.onDispatch(included);
      asks.push({ at, input });
      if (mode === "standalone" && asks.length === 1) { started.resolve(); await release.promise; }
      return { replyText: "<silent>" };
    } }
  });
  // trackFire の長期側と同じ順序で、HTTP や発話判定を経ずに通常応答を要求する。
  async function fire(requested) {
    const thinking = venue.thinking();
    const deferred = thinking?.defer(requested);
    if (deferred) return deferred;
    const options = thinking?.merge(requested) ?? requested;
    inFlight++;
    let result;
    try {
      result = await orch.fire(options);
      return result;
    } finally {
      inFlight--;
      options.longTerm?.settled(result);
      venue.thinking()?.wake();
    }
  }
  buffer.onAppend(entry => venue.thinking()?.transcript(entry));
  const append = ({ text, speaker }) => buffer.append({ text, speaker, startMs: 0, endMs: 1 });
  venue.sync();
  await tick();
  for (let i = 0; i < 7; i++) append({ ...utterances[0], text: "前置き" + i });
  await tick();
  return {
    append, fire, asks, events, matches, started, release,
    close() { venue.close(); release.resolve(); orch.dispose(); }
  };
}

async function measure(enabled) {
  const f = await scene(enabled);
  try {
    const appendAt = performance.now();
    f.append(utterances[2]);
    const fireAt = performance.now();
    const result = await f.fire(manual);
    await tick(); // 計測の終点は ask 冒頭。購読側の完了は計測外で確かめる。
    assert.equal(result.reason, "intentional-silence");
    assert.equal(f.asks.length, 1);
    assert.deepEqual(f.matches, enabled ? [8] : []);
    assert.equal(f.events.some(e => e.kind === "skipped" && e.reason === "no-candidates"), enabled);
    const { at, input } = f.asks[0];
    assert.ok(input.includes(utterances[2].text));
    return { input, append: at - appendAt, fire: at - fireAt };
  } finally { f.close(); }
}

test("同じ通常応答で正本追記・発火要求から ask 到達までを交互に比較する", async t => {
  const warmup = 16, pairs = 80;
  const samples = { off: [], on: [] };
  for (let i = 0; i < warmup + pairs; i++) {
    const pair = {};
    for (const key of i % 2 ? ["on", "off"] : ["off", "on"]) {
      pair[key] = await measure(key === "on");
      if (i >= warmup) samples[key].push(pair[key]);
    }
    assert.equal(pair.on.input, pair.off.input);
  }
  // nearest rank。速度の差は診断するだけで、環境に依存する合格ラインは置かない。
  const ms = value => Number(value.toFixed(4));
  for (const from of ["append", "fire"]) {
    const sorted = list => list.map(row => row[from]).sort((a, b) => a - b);
    const off = sorted(samples.off), on = sorted(samples.on);
    for (const p of [50, 95]) {
      const index = Math.ceil(pairs * p / 100) - 1;
      t.diagnostic(JSON.stringify({ from, warmup, pairs, p, unit: "ms",
        off: ms(off[index]), on: ms(on[index]), difference: ms(on[index] - off[index]) }));
    }
  }
});

for (const mode of ["match", "revision", "index-failed", "match-failed"]) {
  test("照合側の待機や故障中も通常応答が先に完了する " + mode, { timeout: 3000 }, async t => {
    const f = await scene(true, mode);
    t.after(() => f.close());
    f.append(utterances[2]);
    if (mode.endsWith("failed")) {
      await tick();
      assert.ok(f.events.some(e => mode === "index-failed"
        ? e.kind === "index" && e.reason === "index-failed"
        : e.kind === "discarded" && e.reason === "failed"));
    } else await f.started.promise; // 索引側の待ちを解除するのは試験終了後だけ。
    assert.deepEqual(f.matches, mode === "index-failed" ? [] : [8]);
    assert.ok(!f.events.some(e => e.reason === "no-candidates"));
    assert.equal((await f.fire(manual)).reason, "intentional-silence");
    assert.equal(f.asks.length, 1);
    assert.ok(f.asks[0].input.includes(utterances[2].text));
    assert.ok(!f.asks[0].input.includes(occurrence.excerpt));
    assert.ok(!f.events.some(e => e.kind === "received"));
  });
}

test("既に単独推論中なら手動応答は1件保留し、終了後に一度だけ再開する", { timeout: 3000 }, async t => {
  const f = await scene(true, "standalone");
  t.after(() => f.close());
  f.append(utterances[2]);
  await f.started.promise;
  assert.ok(f.asks[0].input.includes(occurrence.excerpt));
  f.append({ speaker: "you", text: "次の質問です。" });
  const waiting = f.fire(manual);
  assert.equal((await f.fire(manual)).reason, "busy");
  assert.equal(f.asks.length, 1);
  f.release.resolve();
  assert.equal((await waiting).reason, "intentional-silence");
  assert.equal(f.asks.length, 2);
  assert.match(f.asks[1].input, /次の質問です。/);
  assert.ok(!f.asks[1].input.includes(occurrence.excerpt));
});
