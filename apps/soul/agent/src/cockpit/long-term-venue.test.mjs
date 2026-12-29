import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { createFireScheduler } from "../mind/fire-scheduler.mjs";
import { MODEL_IDENTITIES } from "../mind/model-identity.mjs";
import { createRecallContext } from "../mind/recall-context.mjs";
import { eightLines, launch } from "./long-term-venue-fixture.mjs";

async function eventually(check) {
  for (let i = 0; i < 100 && !check(); i++) await tick();
  assert.ok(check());
}

test("手動の返事は版確認を待たず、自発 OFF でも発声し、後から単独の一節だけを黙って受け取る", async t => {
  const { state, open, say, post, occurrence } = await launch(t, { selfFireInitialEnabled: false });
  await open();
  assert.equal(state.events.find(e => e.kind === "settings").threshold, .7);
  const gate = Promise.withResolvers();
  state.waitCheck = gate.promise;
  say(...eightLines("最初", "続き"));
  await eventually(() => state.events.some(e => e.kind === "occurred"));
  state.reply = () => state.inputs.length === 1 ? "通常の返事です。" : "<silent>";
  try {
    assert.equal((await post("/api/fire")).fired, true);
    assert.deepEqual(state.spoken, ["通常の返事です。"]);
    assert.ok(!state.inputs[0].includes(occurrence.excerpt));
  } finally { gate.resolve(); }
  await eventually(() => state.events.some(e => e.kind === "speech"));
  assert.equal(state.inputs.length, 2);
  assert.ok(state.inputs[1].includes(occurrence.excerpt));
  assert.equal(state.events.filter(e => e.kind === "received" && e.mode === "standalone").length, 1);
  assert.equal(state.events.find(e => e.kind === "speech").phase, "silent");
  assert.doesNotMatch(JSON.stringify(state.events), /葉っぱ|fixture|通常の返事/);
});

test("画面単独の推論に一節を合流し、双方とも一度だけ送る", async t => {
  let visual, pending;
  const { state, open, say, occurrence } = await launch(t, {
    visionTargetStatus: () => ({ title: "fixture" }),
    visualExperienceFactory(hooks) {
      visual = hooks;
      return {
        setSource() {}, stop() {}, peek: () => pending,
        take() { const next = pending; pending = null; return next; }
      };
    }
  });
  await open();
  state.onCheck = () => {
    pending = {
      startTick: 1, confirmedTick: 2, readyAtMs: Date.now(), isCurrent: () => true,
      frames: [{ tick: 1, jpegBase64: "YQ==", width: 1, height: 1, capturedAtMs: Date.now(), offsetMs: 0 }]
    };
    visual.onReady();
  };
  say(...eightLines("最初", "続き"));
  await eventually(() => state.events.some(e => e.kind === "speech"));
  await tick();
  assert.equal(state.inputs.length, 1);
  assert.ok(state.inputs[0].includes(occurrence.excerpt));
  assert.ok(state.inputs[0].includes("YQ=="));
  assert.equal(state.events.filter(e => e.kind === "received" && e.mode === "merged").length, 1);
});

test("長期 OFF で通常の検索依頼と結果受領がつながり、発話を要求しない", async t => {
  const { state, open, say, post } = await launch(t);
  state.settings = { stream: { enabled: false } };
  await open();
  say("続きから遊ぶよ");
  state.reply = () => state.inputs.length === 1 ? "<recall 前回の記録>" : "<silent>";
  const result = await post("/api/fire");
  assert.equal(result.reason, "intentional-silence");
  await eventually(() => state.events.some(e => e.kind === "recall" && e.phase === "received"));
  const request = state.events.find(e => e.phase === "requested");
  assert.ok(request && request.fireId === result.fireId);
  assert.equal(state.events.find(e => e.phase === "received").requestId, request.requestId);
  assert.deepEqual(state.queries, ["前回の記録"]);
  assert.equal(state.inputs.length, 2);
  assert.deepEqual(state.spoken, []);
  assert.deepEqual(state.starts, []);
});

test("単独の無言検索は自発を戻しても声を出さず、次の手動入力で初めて結果を受領する", async t => {
  const { state, open, say, server, post } = await launch(t, { selfFireInitialEnabled: false });
  await open();
  const gate = Promise.withResolvers();
  state.waitRecall = gate.promise;
  state.reply = () => state.inputs.length === 1 ? "<recall 紙の船>" : "ありがとう。";
  say(...eightLines("最初", "続き"));
  await eventually(() => state.queries.length === 1);
  server.setSelfFireEnabled(true);
  gate.resolve();
  await eventually(() => state.events.some(e => e.phase === "deferred"));
  assert.deepEqual(state.queries, ["紙の船"]);
  assert.deepEqual(state.spoken, []);
  assert.equal(state.inputs.length, 1);
  assert.ok(!state.events.some(e => e.phase === "received"));
  const result = await post("/api/fire");
  assert.equal(result.fired, true);
  const received = state.events.filter(e => e.kind === "recall" && e.phase === "received");
  assert.equal(received.length, 1);
  assert.equal(received[0].fireId, result.fireId);
  assert.equal(received[0].occurrenceId, state.events.find(e => e.kind === "received").occurrenceId);
  assert.deepEqual(state.spoken, ["ありがとう。"]);
});

test("確認中に記憶が使えなくなったら予約を破棄し、通常応答だけを続ける", async t => {
  const { state, open, say, server, post } = await launch(t);
  await open();
  const gate = Promise.withResolvers();
  state.waitCheck = gate.promise;
  say(...eightLines("最初", "続き"));
  await eventually(() => state.events.some(e => e.kind === "occurred"));
  state.available = false;
  server.memoryStatusChanged();
  gate.resolve();
  await tick();
  assert.equal(state.events.filter(e => e.kind === "discarded" && e.reason === "memory-unavailable").length, 1);
  assert.equal(state.inputs.length, 0);
  state.reply = () => "通常の返事です。<recall 前回の記録>";
  assert.equal((await post("/api/fire")).fired, true);
  assert.deepEqual(state.queries, []);
  assert.deepEqual(state.spoken, ["通常の返事です。"]);
});

for (const change of ["記憶不可", "長期 OFF", "閾値変更", "OFF 後に同じ VC へ再入室", "OFF 後にロール交代"]) {
  test(`単独推論中に受け付けた手動応答は同じ会話でだけ再開する（${change}）`, async t => {
    const { state, open, scope, say, server, post } = await launch(t);
    const reconnect = change.includes("VC");
    const switchRole = change.includes("ロール");
    await open(reconnect ? "discord" : "stream");
    const original = scope();
    const gate = Promise.withResolvers();
    state.reply = () => state.inputs.length === 1 ? gate.promise : "手動の返事です。";
    say(...eightLines("最初", "続き"));
    await eventually(() => state.inputs.length === 1);
    // Wait for the server to check the deferred manual request's ownership.
    let admitted = false;
    state.onPlace = () => { admitted = true; };
    const pending = post("/api/fire");
    try {
      await eventually(() => admitted);
      state.onPlace = null;
      if (change === "記憶不可") {
        state.available = false;
        server.memoryStatusChanged();
      } else {
        await post("/api/long-term-intuition", {
          venue: original.venue, ...(change === "閾値変更" ? { threshold: .925 } : { enabled: false })
        });
      }
      if (state.available) assert.equal(original.isCurrent(), true);
      else assert.equal(original.isCurrent(), false);
      assert.equal((await post("/api/fire")).reason, "busy");
      server.setSelfFireEnabled(false);
      server.setSelfFireEnabled(true);
      if (reconnect) {
        state.vc = null;
        state.discord.voiceLinkDetached();
        state.vc = "first";
        state.discord.changed();
      } else if (switchRole) {
        state.identity = MODEL_IDENTITIES.cody;
        server.memoryStatusChanged();
        state.identity = MODEL_IDENTITIES.chappy;
        server.memoryStatusChanged();
      } else if (change === "長期 OFF") {
        await post("/api/long-term-intuition", { venue: "stream", enabled: true });
        assert.equal(scope().generation, original.generation);
        assert.equal(original.isCurrent(), true);
      }
    } finally { gate.resolve("<silent>"); }
    const result = await pending;
    if (reconnect || switchRole) {
      assert.equal(result.reason, "inactive");
      assert.equal(state.inputs.length, 1);
      assert.deepEqual(state.spoken, []);
    } else {
      assert.equal(result.fired, true);
      assert.equal(state.inputs.length, 2);
      assert.deepEqual(state.spoken, ["手動の返事です。"]);
    }
  });
}

for (const mute of [false, true]) {
  test(`長期 OFF 前に待たせた呼びかけ応答は自発 OFF を経たら取り消す（切替${mute ? "あり" : "なし"}）`, async t => {
    let scheduler;
    const { state, open, say, server, post } = await launch(t, {
      fireSchedulerFactory(hooks) {
        scheduler = hooks;
        return createFireScheduler(hooks);
      }
    });
    await open();
    const gate = Promise.withResolvers();
    state.reply = () => state.inputs.length === 1 ? gate.promise : "呼びかけへの返事です。";
    say(...eightLines("最初", "続き"));
    await eventually(() => state.inputs.length === 1);
    try {
      assert.equal(scheduler.canDeferResponse(), true);
      scheduler.onFireRequest({ kind: "call" });
      await post("/api/long-term-intuition", { venue: "stream", enabled: false });
      if (mute) {
        server.setSelfFireEnabled(false);
        server.setSelfFireEnabled(true);
      }
    } finally { gate.resolve("<silent>"); }
    await eventually(() => state.events.some(e => e.kind === "speech"));
    if (!mute) await eventually(() => state.spoken.length === 1);
    await tick();
    assert.equal(state.inputs.length, mute ? 1 : 2);
    assert.deepEqual(state.spoken, mute ? [] : ["呼びかけへの返事です。"]);
  });
}

test("同じ VC への再入室・移動では旧世代の照合と検索を引き継がない", async t => {
  const { state, open, scope, say, server } = await launch(t);
  state.settings = { stream: { enabled: false }, discord: { threshold: 0.925 } };
  await open("discord");
  const first = scope();
  assert.equal(first.venue, "discord");
  assert.equal(state.events.find(e => e.kind === "settings").threshold, .925);
  const gate = Promise.withResolvers();
  state.waitMatch = gate.promise;
  say(...eightLines("一行目", "二行目"));
  await tick();
  assert.equal(state.matches.length, 1);
  state.vc = null;
  state.discord.voiceLinkDetached();
  assert.equal(scope(), null);
  state.vc = "first";
  state.discord.changed();
  await tick();
  const second = scope();
  assert.ok(second.generation > first.generation);
  assert.equal(first.isCurrent(), false);
  state.vc = "second";
  state.discord.changed();
  assert.ok(scope().generation > second.generation);
  assert.equal(second.isCurrent(), false);
  gate.resolve();
  await tick();
  assert.equal(state.events.some(e => e.kind === "occurred"), false);
  assert.equal(state.inputs.length, 0);
  await server.endStream();
  assert.equal(scope(), null);
});

test("ロール別の記憶利用・終了・再開・キルを確認し、検索の発話許可は復帰させない", async t => {
  const { state, open, scope, post, server } = await launch(t);
  state.available = false;
  await open();
  assert.equal(scope(), null);
  assert.deepEqual(state.starts, []);
  assert.ok(state.events.some(e => e.reason === "memory-unavailable"));
  state.available = true;
  server.memoryStatusChanged();
  await tick();
  const old = scope();
  assert.equal(old.canSpeak(), true);
  assert.equal(state.hooks.getRecallScope({}), null);
  server.setSelfFireEnabled(false);
  const muted = scope();
  server.setSelfFireEnabled(true);
  assert.equal(old.isCurrent(), true);
  assert.equal(old.canSpeak(), false);
  assert.equal(muted.canSpeak(), false);
  assert.equal(scope().canSpeak(), true);
  state.identity = MODEL_IDENTITIES.cody;
  assert.equal(old.isCurrent(), false);
  server.memoryStatusChanged();
  await tick();
  const next = scope();
  assert.equal(next.roleId, "cody");
  await post("/api/kill", { killed: true });
  assert.equal(next.isCurrent(), false);
  assert.equal(scope(), null);
  await post("/api/kill", { killed: false });
  assert.ok(scope().generation > next.generation);
  const beforeClose = scope();
  await server.endStream();
  await open();
  assert.equal(beforeClose.isCurrent(), false);
  assert.ok(scope().generation > beforeClose.generation);
  assert.deepEqual(state.starts, ["chappy", "cody", "cody", "cody"]);
  await server.close();
  assert.equal(state.stops, 4);
});

test("長期 OFF でも検索の予約が残り、記憶が無効になれば配送を取り消す", async t => {
  const { open, state, scope, server } = await launch(t, { selfFireInitialEnabled: false });
  state.settings = { stream: { enabled: false } };
  await open();
  assert.equal(state.starts.length, 0);
  const context = createRecallContext({ scope: scope(), fireId: 1, muted: true });
  state.hooks.onRecallRequest({ request: "前回の記録", fireId: 1, recallContext: context });
  await tick();
  assert.deepEqual(state.queries, ["前回の記録"]);
  assert.equal(context.isReceived(), false);
  assert.ok(state.events.some(e => e.kind === "recall" && e.phase === "deferred"));
  state.available = false;
  server.memoryStatusChanged();
  assert.equal(context.isCurrent(), false);
  assert.equal(state.inputs.length, 0);
  assert.doesNotMatch(JSON.stringify(state.events), /前回の記録|chappy/);
});

test("先頭ロール自身の検索口と日記の名義が両方そろうまで照合しない", async t => {
  const { open, state, scope, server } = await launch(t, {
    roles: [{ identity: () => MODEL_IDENTITIES.chappy }, { recall: { run() {} } }]
  });
  await open();
  assert.equal(scope(), null);
  assert.equal(state.starts.length, 0);
  await server.endStream();
  const other = await launch(t, { getLongTermMemoryPlace: () => ({ roleId: "cody", dir: "fixture/cody" }) });
  await other.open();
  assert.equal(other.scope(), null);
  assert.deepEqual(other.state.starts, []);
});
