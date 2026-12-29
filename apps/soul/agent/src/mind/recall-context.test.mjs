// @ts-check
import assert from "node:assert/strict";
import test from "node:test";
import { createRecallContext } from "./recall-context.mjs";

function fixture() {
  const state = { active: true, enabled: true };
  /** @type {any[]} */
  const events = [];
  /** @type {import("./recall-context.mjs").RecallScope} */
  const scope = {
    venue: "discord", roleId: "非公開", generation: 7,
    isCurrent: () => state.active, canSpeak: () => state.enabled,
    onDiagnostic: event => events.push(event)
  };
  const options = { scope, fireId: 11, muted: false, nowImpl: () => 100 };
  return { state, events, options };
}

test("同じ発生と Fire 内でも依頼ごとに番号を付け、受領した Fire の番号で完了を報告する", () => {
  const { events, options } = fixture();
  const a = createRecallContext({ ...options, occurrenceId: 3 });
  const b = createRecallContext({ ...options, occurrenceId: 3 });
  assert.ok(Number.isSafeInteger(a.requestId));
  assert.notEqual(a.requestId, b.requestId);
  const flags = { silent: true, request: "非公開", summary: "非公開", fireId: 999, requestId: 999, kind: "index" };
  a.report("deferred", flags);
  a.settled({ fired: false });
  a.received(15);
  a.received(16);
  a.discard();
  assert.equal(a.isCurrent(), true);
  a.settled({ fired: false, reason: "intentional-silence" });
  a.settled({ fired: true });
  const common = { kind: "recall", venue: "discord", generation: 7, atMs: 100, fireId: 11, occurrenceId: 3, requestId: a.requestId };
  assert.deepEqual(events, [
    { ...common, phase: "requested" },
    { ...common, requestId: b.requestId, phase: "requested" },
    { ...common, phase: "deferred", silent: true },
    { ...common, fireId: 15, phase: "received" },
    { ...common, fireId: 15, kind: "speech", phase: "silent" }
  ]);
});

test("発話・空応答・発話禁止・割込・失敗を区別する。受領後の失効は未受領破棄に変えない", () => {
  for (const { result, phase } of [
    { result: { fired: true }, phase: "spoken" },
    { result: { reason: "empty-reply" }, phase: "empty-reply" },
    { result: { reason: "intuition-muted" }, phase: "muted" },
    { result: { reason: "turn-interrupted" }, phase: "interrupted" },
    { result: { fired: true, interrupted: true }, phase: "interrupted" },
    { result: { reason: "killed-inflight" }, phase: "interrupted" },
    { result: { reason: "非公開" }, phase: "failed" }
  ]) {
    const { events, options, state } = fixture();
    const context = createRecallContext(options);
    context.received(0);
    state.active = false;
    assert.equal(context.isCurrent(), false);
    context.settled(result);
    assert.deepEqual(events.map(e => e.phase), ["requested", "received", phase]);
    assert.equal(events[2].fireId, 0);
    assert.doesNotMatch(JSON.stringify(events), /非公開|occurrenceId/);
  }
});

test("依頼時・途中の発話禁止を維持し、場・記憶の失効後は復帰させない", () => {
  for (const mode of ["muted", "off", "later", "throw"]) {
    const { events, options, state } = fixture();
    state.enabled = mode !== "off";
    const context = createRecallContext({ ...options, muted: mode === "muted" });
    if (mode === "later") state.enabled = false;
    if (mode === "throw") options.scope.canSpeak = () => { throw new Error(); };
    assert.equal(context.canSpeak(), false);
    options.scope.canSpeak = () => true;
    assert.equal(context.canSpeak(), false);
    assert.equal(context.isCurrent(), true);
    state.active = false;
    assert.equal(context.isCurrent(), false);
    state.active = true;
    context.received(12);
    context.discard();
    assert.equal(context.isReceived(), false);
    assert.deepEqual(events.map(e => e.phase), ["requested", "discarded"]);
  }
});

test("診断の例外は依頼を止めず、有効性判定の例外は失効とする", () => {
  const { options } = fixture();
  options.scope.onDiagnostic = () => { throw new Error(); };
  const context = createRecallContext(options);
  assert.equal(context.canSpeak(), true);
  options.scope.onDiagnostic = async () => { throw new Error(); };
  options.scope.isCurrent = () => { throw new Error(); };
  assert.equal(context.canSpeak(), false);
  assert.equal(context.isCurrent(), false);
});

test("送信後に場が失効しても受理された履歴を一度だけ記録し、発話権を戻さない", () => {
  for (const closed of [true, false]) {
    const { options, events, state } = fixture();
    const context = createRecallContext(options);
    context.dispatched();
    if (closed) context.discard();
    else state.active = false;
    assert.equal(context.canSpeak(), false);
    assert.deepEqual(events.map(e => e.phase), ["requested"]);
    context.received(20);
    context.received(21);
    context.rejected();
    state.active = true;
    assert.equal(context.isCurrent(), false);
    assert.equal(context.canSpeak(), false);
    context.settled({ reason: "turn-interrupted" });
    assert.deepEqual(events.map(e => [e.phase, e.fireId]), [["requested", 11], ["received", 20], ["interrupted", 20]]);
  }
});

test("拒否された送信は受領に数えず、有効なら再試行し、失効なら破棄する", () => {
  for (const active of [true, false]) {
    const { options, events, state } = fixture();
    const context = createRecallContext(options);
    context.dispatched();
    state.active = active;
    context.rejected();
    assert.equal(context.isReceived(), false);
    assert.equal(context.isCurrent(), active);
    state.active = true;
    context.dispatched();
    context.received(20);
    assert.deepEqual(events.map(e => e.phase), ["requested", active ? "received" : "discarded"]);
  }
});
