import assert from "node:assert/strict";
import test from "node:test";
import { eightLines, launch } from "./long-term-venue-fixture.mjs";

const endpoint = "/api/long-term-intuition";

// Observe the public event stream. Only retain the long-term diagnostics and
// the selected venue's status; the regular conversation stream can carry text.
async function subscribe(t, url, venue) {
  const response = await fetch(url + "/api/events", { signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  t.after(() => reader.cancel());
  const events = [];
  let status, buffer = "";
  async function until(done) {
    while (!done()) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      const parts = (buffer + chunk.value).split("\n\n");
      buffer = parts.pop();
      for (const frame of parts) {
        const match = /^event: (state|longTermIntuition)\ndata: (.+)$/.exec(frame);
        if (!match) continue;
        const data = JSON.parse(match[2]);
        if (match[1] === "state") status = data.longTermIntuitionStatus[venue];
        else events.push(data);
      }
    }
  }
  await until(() => status);
  return {
    events,
    status: expected => until(() => status.state === expected),
    wait: predicate => until(() => events.some(predicate))
  };
}

for (const venue of ["stream", "discord"]) {
  for (const speak of [false, true]) {
    test(`${venue} で設定変更後に一節から無言検索し、結果の受領後に${speak ? "発声を選ぶ" : "黙る"}`, async t => {
      const { url, state, open, post, say, occurrence } = await launch(t);
      await open(venue);
      const feed = await subscribe(t, url, venue);
      const saved = await post(endpoint, { venue, threshold: .925 });
      assert.equal(saved.longTermIntuition[venue].threshold, .925);
      const gate = Promise.withResolvers();
      state.waitRecall = gate.promise;
      state.recallResult = { found: true, summary: "白銀の城の裏で青い舟を見た。" };
      state.reply = () => state.inputs.length === 1 ? "<recall 白銀の城>" : speak ? "青い舟だったよ。" : "<silent>";
      try {
        say(...eightLines("折り紙をしよう。", "船の形にしよう。"));
        await feed.wait(e => e.kind === "recall" && e.phase === "started");
        await feed.wait(e => e.kind === "speech" && e.phase === "silent" && e.requestId == null);
        assert.deepEqual(state.queries, ["白銀の城"]);
        assert.deepEqual(state.spoken, []);
        assert.equal(state.inputs.length, 1);
        for (const text of [occurrence.date, occurrence.source, occurrence.excerpt]) {
          assert.ok(state.inputs[0].includes(text));
        }
        assert.doesNotMatch(state.inputs[0], /0\.925|experienceId|similarity|threshold/);
        assert.equal(feed.events.some(e => e.kind === "recall" && e.phase === "received"), false);
      } finally { gate.resolve(); }
      await feed.wait(e => e.kind === "speech" && e.requestId != null);
      const { events } = feed;
      const occurrences = events.filter(e => e.kind === "occurred");
      const received = events.filter(e => e.kind === "received");
      const recall = events.filter(e => e.kind === "recall");
      const speech = events.filter(e => e.kind === "speech");
      assert.equal(occurrences.length, 1);
      assert.equal(occurrences[0].threshold, .925);
      assert.equal(occurrences[0].count, 8);
      // A spoken reply may itself be observed after the first occurrence.
      const before = events.slice(0, events.indexOf(occurrences[0]));
      assert.deepEqual(before.filter(e => e.kind === "observation").map(e => e.count), [1, 2, 3, 4, 5, 6, 7, 8]);
      assert.ok(Number.isSafeInteger(occurrences[0].occurrenceId));
      assert.equal(received.length, 1);
      assert.equal(received[0].mode, "standalone");
      assert.deepEqual(recall.map(e => e.phase), ["requested", "started", "found", "received"]);
      assert.deepEqual(speech.map(e => e.phase), ["silent", speak ? "spoken" : "silent"]);
      assert.ok(events.every(e => e.venue === venue && e.generation === occurrences[0].generation));
      assert.ok([...received, ...recall, ...speech].every(e => e.occurrenceId === occurrences[0].occurrenceId));
      assert.ok(recall.every(e => e.requestId === speech[1].requestId));
      assert.equal(recall[0].fireId, received[0].fireId);
      assert.equal(speech[0].fireId, received[0].fireId);
      assert.equal(speech[1].fireId, recall.at(-1).fireId);
      assert.notEqual(speech[0].fireId, speech[1].fireId);
      assert.equal(state.inputs.length, 2);
      assert.equal(state.queries.length, 1);
      assert.ok(state.inputs[1].includes(state.recallResult.summary));
      assert.ok(!state.inputs[1].includes(occurrence.excerpt));
      assert.deepEqual(state.spoken, speak ? ["青い舟だったよ。"] : []);
      assert.doesNotMatch(JSON.stringify(events), /折り紙|白銀|葉っぱ|青い舟|fixture|chappy/);
    });
  }

  test(`${venue} の長期 OFF・索引故障・再準備中も手動応答を維持し、復帰後の発言だけを照合する`, async t => {
    const { url, state, open, say, post, occurrence } = await launch(t);
    state.settings[venue] = { enabled: false };
    await open(venue);
    const feed = await subscribe(t, url, venue);
    await post("/api/self-fire", { enabled: false });
    await feed.status("stopped");
    const manual = async label => {
      say(...eightLines(label + "の一行目", label + "の二行目"));
      state.reply = () => label + "の返事です。";
      assert.equal((await post("/api/fire")).fired, true);
      assert.equal(state.spoken.at(-1), label + "の返事です。");
      assert.equal(state.matches.length, 0);
      assert.ok(!state.inputs.at(-1).includes(occurrence.excerpt));
    };
    await manual("停止中");
    state.indexFailure = true;
    await post(endpoint, { venue, enabled: true });
    await feed.status("failed");
    await manual("故障中");
    const gate = Promise.withResolvers();
    state.indexFailure = false;
    state.waitRefresh = gate.promise;
    try {
      await post(endpoint, { venue, threshold: .925 });
      await feed.status("preparing");
      await manual("再準備中");
    } finally { gate.resolve(); }
    await feed.status("ready");
    state.reply = () => "<silent>";
    say(...eightLines("復帰後の一行目", "復帰後の二行目"));
    await feed.wait(e => e.kind === "speech" && e.phase === "silent");
    assert.equal(state.matches.length, 1);
    assert.deepEqual(state.matches[0].utterances.map(u => u.text), eightLines("復帰後の一行目", "復帰後の二行目"));
    assert.equal(state.inputs.length, 4);
    assert.ok(state.inputs[3].includes(occurrence.excerpt));
    assert.equal(state.spoken.length, 3);
    assert.equal(feed.events.filter(e => e.kind === "received").length, 1);
  });
}
