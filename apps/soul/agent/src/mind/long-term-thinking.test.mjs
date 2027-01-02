import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createVisualThinking } from "../cockpit/visual-thinking.mjs";
import { createLongTermIntuitionFixture } from "../long-term-intuition/fixtures.mjs";
import { createLongTermThinking } from "./long-term-thinking.mjs";

const { scope, occurrence } = createLongTermIntuitionFixture();
const normal = { cause: { type: "call" } };
const manual = { cause: { type: "manual" } };
const silent = { fired: false, reason: "intentional-silence" };
const ready = async () => { await Promise.resolve(); };

function setup(t, overrides = {}) {
  const state = { now: occurrence.matchedAtMs, busy: false, judging: false, enabled: true, speaking: true };
  const events = [], fired = [], checks = [];
  const response = Promise.withResolvers();
  const thinking = createLongTermThinking({
    ...scope, nowImpl: () => state.now,
    isActive: () => state.enabled,
    isCurrent: async item => { checks.push(item); return true; },
    busy: () => state.busy, judging: () => state.judging, canSpeak: () => state.speaking,
    onDiagnostic: event => events.push(event),
    fire(options, resumedManual) {
      fired.push({ options, resumedManual });
      return options.longTerm ? response.promise : Promise.resolve({ fired: true });
    },
    ...overrides
  });
  t.after(() => { thinking.close(); response.resolve(silent); });
  return { thinking, events, fired, checks, state, response };
}

test("通常応答は版確認を待たない。確認済みの一節は一度だけ合流し、送信時に初めて受領する", async t => {
  const gate = Promise.withResolvers();
  const { thinking, events, fired } = setup(t, { isCurrent: () => gate.promise });
  thinking.offer(occurrence);
  assert.equal(thinking.merge(normal), normal);
  await nextTurn();
  assert.deepEqual(fired, []);
  gate.resolve(true);
  await ready();
  const { longTerm } = thinking.merge(normal);
  assert.deepEqual(Object.keys(longTerm).sort(), [
    "date", "dispatched", "excerpt", "isCurrent", "occurrenceId", "received", "rejected", "settled", "source"
  ]);
  for (const key of ["date", "source", "excerpt", "occurrenceId"]) assert.equal(longTerm[key], occurrence[key]);
  assert.equal(thinking.merge(normal), normal);
  assert.deepEqual(events, []);
  longTerm.received(4);
  longTerm.received(5);
  longTerm.settled({ fired: true, replyText: "private" });
  longTerm.settled(silent);
  thinking.offer(occurrence);
  await nextTurn();
  assert.deepEqual(fired, []);
  assert.deepEqual(events.map(e => [e.kind, e.mode, e.fireId, e.phase ?? e.reason]), [
    ["received", "merged", 4, undefined], ["speech", undefined, 4, "spoken"],
    ["skipped", undefined, undefined, "duplicate"]
  ]);
  for (const secret of [scope.roleId, occurrence.excerpt, occurrence.source, occurrence.experienceId, "private"]) {
    assert.equal(JSON.stringify(events).includes(secret), false);
  }
});

test("視覚と同時に起きたときは視覚の単独 Fire に合流し、発話権を変えない", async t => {
  const { thinking, events, fired } = setup(t);
  const image = { isCurrent: () => true };
  const joined = [];
  const visual = createVisualThinking({
    experience: { peek: () => image, take: () => image }, nowImpl: () => 3000, onEvent() {},
    available: () => true, observing: () => true, busy: () => false, judging: () => false,
    enabled: () => false, generation: () => 1,
    async fire(options) {
      const merged = thinking.merge(visual.merge(options));
      joined.push(merged);
      merged.longTerm?.received(9);
      merged.longTerm?.settled(silent);
      visual.settled(merged, silent);
      return silent;
    }
  });
  thinking.offer(occurrence);
  visual.wake();
  await nextTurn();
  await nextTurn();
  assert.equal(joined.length, 1);
  assert.equal(joined[0].intuition, image);
  assert.equal(joined[0].intuitionOnly, true);
  assert.equal(joined[0].canSpeakForIntuition(), false);
  assert.equal(events[0].mode, "merged");
  assert.equal(events[1].phase, "silent");
  assert.deepEqual(fired, []);
});

test("busy・判定中は保留し、空き次第版を再確認して通常応答へ合流する", async t => {
  const { thinking, state, checks, events, fired } = setup(t);
  state.busy = true;
  thinking.offer(occurrence);
  thinking.wake();
  assert.equal(checks.length, 0);
  state.busy = false;
  state.judging = true;
  thinking.wake();
  await ready();
  await nextTurn();
  assert.equal(checks.length, 1);
  assert.equal(thinking.merge(normal), normal);
  state.judging = false;
  thinking.wake();
  await ready();
  assert.equal(checks.length, 2);
  assert.equal(checks[1], occurrence);
  const { longTerm } = thinking.merge(normal);
  longTerm.received(1);
  longTerm.settled(silent);
  assert.deepEqual(events.map(e => e.kind), ["pending", "received", "speech"]);
  assert.deepEqual(fired, []);
});

test("先頭の確認中に通常応答が始まれば保留し、後続を同じ順に一度ずつ処理する", async t => {
  const { thinking, state, checks, events } = setup(t);
  thinking.offer(occurrence);
  state.busy = true;
  thinking.offer({ ...occurrence, occurrenceId: 2, seq: 3 });
  await ready();
  assert.equal(thinking.merge(normal), normal);
  state.busy = false;
  thinking.wake();
  for (const id of [1, 2]) {
    await ready();
    const { longTerm } = thinking.merge(normal);
    assert.equal(longTerm.occurrenceId, id);
    longTerm.received(id);
    longTerm.settled(silent);
  }
  assert.deepEqual(checks.map(item => item.occurrenceId), [1, 1, 2]);
  assert.deepEqual(events.filter(e => e.kind === "received").map(e => e.occurrenceId), [1, 2]);
});

test("未受領の期限は発言から30秒。照合・保留・Fire の準備で延ばさない", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { thinking, state, events, fired } = setup(t);
  state.now = occurrence.observedAtMs + 29_999;
  thinking.offer({ ...occurrence, matchedAtMs: state.now });
  await ready();
  const { longTerm } = thinking.merge(normal);
  assert.equal(longTerm.isCurrent(), true);
  state.now++;
  t.mock.timers.tick(1);
  assert.equal(longTerm.isCurrent(), false);
  longTerm.received(1);
  longTerm.settled({ fired: true });
  thinking.offer({ ...occurrence, occurrenceId: 2 });
  state.busy = true;
  thinking.offer({ ...occurrence, occurrenceId: 3, observedAtMs: state.now });
  state.now += 30_000;
  t.mock.timers.tick(30_000);
  assert.deepEqual(events.filter(e => e.kind === "discarded").map(e => e.reason), ["expired", "expired", "expired"]);
  assert.equal(events.some(e => e.kind === "received"), false);
  assert.deepEqual(fired, []);
});

test("場・世代・ロール・無効化・索引の版・故障を区別し、遅い完了を新世代に渡さない", async t => {
  const gate = Promise.withResolvers();
  const { thinking, events, state, fired } = setup(t, {
    isCurrent(item) {
      if (item.occurrenceId === 1) return false;
      if (item.occurrenceId === 2) throw Error("private");
      return gate.promise;
    }
  });
  for (const change of [{ venue: "discord" }, { generation: 2 }, { roleId: "other" }]) {
    thinking.offer({ ...occurrence, ...change });
  }
  state.enabled = false;
  thinking.offer(occurrence);
  state.enabled = true;
  for (const occurrenceId of [1, 2, 3]) {
    thinking.offer({ ...occurrence, occurrenceId });
    await ready();
  }
  thinking.close("killed");
  gate.resolve(true);
  await nextTurn();
  assert.deepEqual(events.map(e => e.reason), [
    "venue-changed", "venue-changed", "role-changed", "disabled", "stale-source", "failed", "killed"
  ]);
  assert.equal(JSON.stringify(events).includes("private"), false);
  assert.deepEqual(fired, []);
});

test("合流後の版失効は受領に数えず、受領後の割込は二重配送しない", async t => {
  const current = new WeakSet([occurrence]);
  const { thinking, events } = setup(t, { isActive: item => !item || current.has(item) });
  thinking.offer(occurrence);
  await ready();
  const first = thinking.merge(normal).longTerm;
  current.delete(occurrence);
  assert.equal(first.isCurrent(), false);
  first.received(4);
  first.settled({ fired: true });
  const second = { ...occurrence, occurrenceId: 2 };
  current.add(second);
  thinking.offer(second);
  await ready();
  const next = thinking.merge(normal).longTerm;
  next.received(5);
  current.delete(second);
  assert.equal(next.isCurrent(), false);
  next.settled({ fired: true, interrupted: true });
  assert.deepEqual(events.map(e => e.phase ?? e.reason ?? e.kind), ["stale-source", "received", "interrupted"]);
});

async function start({ thinking, fired }) {
  thinking.offer(occurrence);
  await ready();
  await nextTurn();
  assert.equal(thinking.standalone(), true);
  assert.equal(fired.length, 1);
  const { options } = fired[0];
  assert.equal(options.cause.type, "long-term-intuition");
  assert.equal(options.intuitionOnly, true);
  assert.equal(thinking.merge(options), options);
  return options;
}

test("単独受領のあとに沈黙しても再送せず、未発声のまま終了する", async t => {
  const h = setup(t);
  const { longTerm, canSpeakForIntuition } = await start(h);
  assert.equal(canSpeakForIntuition(), true);
  longTerm.received(7);
  h.state.now += 30_000;
  assert.equal(longTerm.isCurrent(), true);
  h.response.resolve(silent);
  await nextTurn();
  assert.equal(h.thinking.standalone(), false);
  assert.equal(canSpeakForIntuition(), false);
  assert.deepEqual(h.events.map(e => e.mode ?? e.phase), ["standalone", "silent"]);
});

test("発話不可での開始、途中の OFF と再 ON、人の発言はそれぞれ声だけを止める", async t => {
  for (const reason of ["initial", "mute", "permission", "transcript"]) {
    const h = setup(t);
    h.state.speaking = reason !== "initial";
    const { longTerm, canSpeakForIntuition } = await start(h);
    h.thinking.transcript({ speaker: "game" });
    assert.equal(canSpeakForIntuition(), reason !== "initial");
    if (reason === "mute") h.thinking.mute();
    if (reason === "permission") {
      h.state.speaking = false;
      assert.equal(canSpeakForIntuition(), false);
    }
    if (reason === "transcript") h.thinking.transcript({ speaker: "you" });
    h.state.speaking = true;
    assert.equal(canSpeakForIntuition(), false);
    assert.equal(longTerm.isCurrent(), true);
    longTerm.received(1);
    longTerm.settled({ fired: false, reason: "intuition-muted" });
    assert.equal(h.events.at(-1).phase, "muted");
  }
});

test("かぶりが OFF なら、考えている間に届いた人の発言で声を取り消さない", async t => {
  const h = setup(t, { yieldToSpeech: () => false });
  const { longTerm, canSpeakForIntuition } = await start(h);
  h.thinking.transcript({ speaker: "you" });
  assert.equal(canSpeakForIntuition(), true);
  longTerm.settled({ fired: true });
});

test("手動は待機中の通常応答を置き換え一度だけ再開する。後続の待機中は声を止める", async t => {
  const h = setup(t);
  assert.equal(h.thinking.defer(normal), null);
  const { longTerm, canSpeakForIntuition } = await start(h);
  longTerm.received(1);
  assert.equal(h.thinking.defer({ intuitionOnly: true, cause: normal.cause }), null);
  assert.equal(h.thinking.defer({ cause: { type: "silence" } }), null);
  const automatic = h.thinking.defer(normal);
  assert.equal(canSpeakForIntuition(), false);
  const requested = h.thinking.defer(manual);
  assert.equal((await automatic).reason, "busy");
  assert.equal((await h.thinking.defer(manual)).reason, "busy");
  h.state.speaking = false;
  longTerm.settled(silent);
  h.response.resolve(silent);
  assert.deepEqual(await requested, { fired: true });
  assert.deepEqual(h.fired.slice(1), [{ options: manual, resumedManual: true }]);
  assert.equal(h.thinking.standalone(), false);
});

test("発声開始後の割込は再生側が判断する。通常応答を再開するときも発話許可が要る", async t => {
  const h = setup(t);
  const { longTerm, canSpeakForIntuition } = await start(h);
  longTerm.received(1);
  h.thinking.speaking();
  h.thinking.transcript({ speaker: "you" });
  assert.equal(canSpeakForIntuition(), true);
  const waiting = h.thinking.defer({ cause: { type: "turn-end" } });
  h.state.speaking = false;
  longTerm.settled({ fired: true, interrupted: true });
  assert.equal((await waiting).reason, "inactive");
  assert.equal(h.fired.length, 1);
  assert.equal(h.events.at(-1).phase, "interrupted");
});

test("場を閉じたら延期中の手動応答と未受領の一節は無効。再開・遅い受領を拒む", async t => {
  const h = setup(t);
  const { longTerm, canSpeakForIntuition } = await start(h);
  const waiting = h.thinking.defer(manual);
  h.thinking.close("memory-unavailable");
  assert.equal((await waiting).reason, "inactive");
  assert.equal(h.thinking.standalone(), false);
  assert.equal(canSpeakForIntuition(), false);
  assert.equal(longTerm.isCurrent(), false);
  longTerm.received(3);
  longTerm.settled(silent);
  assert.deepEqual(h.events.map(e => e.reason), ["memory-unavailable"]);
  assert.equal(h.fired.length, 1);
});

test("単独起動の同期・非同期失敗、診断の例外でも保留を解放する", async t => {
  for (const fail of [() => { throw Error("private"); }, async () => { throw Error("private"); }]) {
    const reported = [];
    const { thinking } = setup(t, {
      fire: fail, onDiagnostic(event) { reported.push(event); return fail(); }
    });
    thinking.offer(occurrence);
    await ready();
    await nextTurn();
    assert.equal(thinking.standalone(), false);
    assert.deepEqual(reported.map(e => [e.kind, e.reason]), [["discarded", "failed"]]);
    assert.equal(JSON.stringify(reported).includes("private"), false);
  }
});

test("長期の単独開始後に到着した視覚は次の空きまで残る", async t => {
  const h = setup(t);
  const { longTerm } = await start(h);
  longTerm.received(1);
  let image = { isCurrent: () => true };
  let calls = 0;
  const visual = createVisualThinking({
    experience: { peek: () => image, take() { const current = image; image = null; return current; } },
    nowImpl: () => 3000, onEvent() {}, available: () => true, observing: () => true,
    busy: h.thinking.standalone, judging: () => false, enabled: () => true, generation: () => 1,
    async fire(options) { calls++; visual.settled(options, silent); return silent; }
  });
  visual.wake();
  await nextTurn();
  assert.equal(calls, 0);
  assert.ok(image);
  longTerm.settled({ fired: false, reason: "turn-interrupted" });
  assert.equal(h.events.at(-1).phase, "interrupted");
  visual.wake();
  await nextTurn();
  assert.equal(calls, 1);
  assert.equal(image, null);
});

test("保留中の単独発話と延期中の自動応答は一度 OFF にすれば再 ON でも復活しない", async t => {
  const h = setup(t);
  h.state.busy = true;
  h.thinking.offer(occurrence);
  h.thinking.mute();
  h.state.busy = false;
  h.thinking.wake();
  await ready();
  await nextTurn();
  const { longTerm, canSpeakForIntuition } = h.fired[0].options;
  assert.equal(canSpeakForIntuition(), false);
  longTerm.received(1);
  const pending = h.thinking.defer(normal);
  h.thinking.mute();
  longTerm.settled(silent);
  assert.equal((await pending).reason, "inactive");
  assert.equal(h.fired.length, 1);
});

test("送信から受理までに期限を越えても受領を一度記録し、発話権を戻さない", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = setup(t);
  h.state.now = occurrence.observedAtMs + 29_990;
  const { longTerm, canSpeakForIntuition } = await start(h);
  longTerm.dispatched();
  h.state.now += 15;
  t.mock.timers.tick(15);
  assert.deepEqual(h.events, []);
  longTerm.received(7);
  longTerm.received(7);
  assert.equal(longTerm.isCurrent(), false);
  assert.equal(canSpeakForIntuition(), false);
  longTerm.settled(silent);
  assert.deepEqual(h.events.map(e => [e.kind, e.fireId, e.phase]), [
    ["received", 7, undefined], ["speech", 7, "silent"]
  ]);
});

test("受理待ちで停止した場合も受理記録と権限を分け、受理されなかった場合だけ破棄する", async t => {
  for (const accepted of [false, true]) {
    const h = setup(t);
    const { longTerm, canSpeakForIntuition } = await start(h);
    longTerm.dispatched();
    h.thinking.close("disabled");
    assert.equal(longTerm.isCurrent(), false);
    assert.deepEqual(h.events, []);
    if (accepted) longTerm.received(8);
    assert.equal(canSpeakForIntuition(), false);
    longTerm.settled({ fired: false, reason: "error" });
    longTerm.received(8);
    assert.deepEqual(h.events.map(e => e.phase ?? e.reason ?? e.kind), accepted ? ["received", "failed"] : ["disabled"]);
  }
});

test("拒否後の再試行は元の期限を用いる。再送準備中・拒否時の双方で失効を確認する", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const retry of ["late", "preparing", "accepted"]) {
    const h = setup(t);
    h.state.now = occurrence.observedAtMs + 29_990;
    h.thinking.offer(occurrence);
    await ready();
    const { longTerm } = h.thinking.merge(normal);
    longTerm.dispatched();
    if (retry === "late") h.state.now += 10;
    longTerm.rejected();
    if (retry === "preparing") {
      h.state.now += 10;
      t.mock.timers.tick(10);
    }
    if (retry === "accepted") {
      assert.equal(longTerm.isCurrent(), true);
      longTerm.dispatched();
      h.state.now += 15;
      t.mock.timers.tick(15);
      longTerm.received(1);
    }
    assert.equal(longTerm.isCurrent(), false);
    longTerm.settled(silent);
    assert.deepEqual(h.events.map(e => e.reason ?? e.kind), retry === "accepted" ? ["received", "speech"] : ["expired"]);
  }
});

test("同じ場で長期だけを停止したときは手動応答を失わず、単独推論が終わってから一回再開する", async t => {
  for (const reason of ["disabled", "memory-unavailable", "venue-changed"]) {
    const h = setup(t);
    const { longTerm } = await start(h);
    const pending = h.thinking.defer(manual);
    h.state.enabled = false;
    h.thinking.close(reason, isManual => isManual === true);
    assert.equal(h.fired.length, 1);
    assert.equal(longTerm.isCurrent(), false);
    longTerm.settled(silent);
    longTerm.settled(silent);
    assert.deepEqual(await pending, { fired: true });
    assert.deepEqual(h.fired.slice(1), [{ options: manual, resumedManual: true }]);
  }
});

test("停止後の再開には接続の継続が必要で、キル・ロール変更や自動発話不可では再開しない", async t => {
  for (const reason of ["killed", "role-changed", "venue-closed", "disabled", "memory-unavailable"]) {
    const h = setup(t);
    const { longTerm } = await start(h);
    let sameVenue = true;
    const pending = h.thinking.defer(reason === "memory-unavailable" ? normal : manual);
    h.thinking.close(reason, () => sameVenue);
    if (reason === "disabled") sameVenue = false;
    if (reason === "memory-unavailable") h.state.speaking = false;
    longTerm.settled(silent);
    assert.deepEqual(await pending, { fired: false, reason: "inactive" });
    assert.equal(h.fired.length, 1);
  }
});

test("長期停止後に自発発話を OFF・ON した世代では自動応答を再開しない", async t => {
  const h = setup(t);
  const { longTerm } = await start(h);
  const pending = h.thinking.defer(normal);
  const checked = [];
  let samePermission = true;
  h.thinking.close("disabled", isManual => {
    checked.push(isManual);
    return isManual || samePermission;
  });
  samePermission = false;
  longTerm.settled(silent);
  assert.deepEqual(await pending, { fired: false, reason: "inactive" });
  assert.deepEqual(checked, [false, false]);
  assert.equal(h.fired.length, 1);
});
