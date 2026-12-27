import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createReflectionWorkspace } from "../../mind/reflection-workspace.mjs";
import { normalizeRole, roleIdentity } from "../../roles/role-store.mjs";
import { createCockpitServer } from "../cockpit-server.mjs";
import { createCockpitShutdown } from "../startup/shutdown.mjs";
import { discordJoinView } from "../view-logic/discord.mjs";
import { statusPillView, streamStartView } from "../view-logic/glance-meters.mjs";
import { createStreamVenueHooks } from "./role-hooks.mjs";

// Use the actual Cockpit, venue hooks, temporary room and diary selection reader.
// No voice, Discord connection, Codex process or real diary.
async function fixture(t, options = {}) {
  const id = randomUUID();
  const brain = "codex-63-astra";
  const role = normalizeRole("fixture", { brain });
  const events = [];
  const records = [];
  const rooms = [];
  const finished = Promise.withResolvers();
  let server, buffer, workspace;
  const venue = createStreamVenueHooks({
    memoryPlaces: { beginStream() {}, place: () => ({ roleId: role.id }) },
    hasBody: () => Boolean(options.bodyFails),
    channel: { getUrl: () => null, close: async () => {} },
    openSession() {},
    async closeSession(request) {
      if (!request) { events.push("dispose"); return; }
      events.push("handoff");
      request.onStage("handoff");
      if (options.handoffFails) server.broadcastShortTermMemory({
        kind: "failed", phase: "final", type: "shortTermMemory", roleId: role.id
      });
      await options.wait?.handoff;
      request.onStage("reflection");
      events.push("reflection");
      const room = await request.prepareRoom();
      rooms.push(room);
      if (options.selection) writeFileSync(join(room.root, "reflection.json"), JSON.stringify(options.selection));
      await options.wait?.reflection;
      if (options.throwOnClose) throw new Error("private conversation");
      return { status: options.status ?? "completed" };
    },
    memoryRecorder: {
      async record(entries, materials) {
        events.push("recording");
        records.push({ entries, materials });
        await options.wait?.recording;
        if (options.throwOnRecord) throw new Error("private diary");
        return options.recordings?.shift() ?? "saved";
      },
      whenIdle: async () => {}, isRecording: () => false
    },
    organiser: {
      async organiseIfDue() {
        events.push("organising");
        server.setMemoryOrganising(true);
        await options.wait?.organising;
        server.setMemoryOrganising(false);
        if (options.throwOnOrganiseOnce) {
          options.throwOnOrganiseOnce = false;
          throw new Error("private organiser error");
        }
        return options.organising?.shift() ?? "organised";
      }
    }
  });
  server = createCockpitServer({
    port: 0,
    roles: [{ identity: () => roleIdentity(role), hooks: venue.hooks }, ...(options.otherRoles ?? [])],
    brainStatus: () => ({ brain }),
    reflectionWorkspaceFactory(params) {
      workspace = createReflectionWorkspace(params);
      return {
        ...workspace,
        async dispose() {
          events.push("release");
          await workspace.dispose();
        }
      };
    },
    ...(options.remote ? { remoteVenue: {
      id, async finish(result) {
        // Production finish re-enters shutdown. It must not wait on itself.
        await server.endStream();
        finished.resolve(result);
      }
    } } : {}),
    pipelineFactory(params) {
      buffer = params.transcriptBuffer;
      return { transcriptBuffer: buffer, start: async () => {}, dispose: async () => {},
        isDisposed: () => false, streamMs: () => 0, stats: () => ({}) };
    },
    experiences: { discord: {
      openEntrance(_, context) { buffer = context.transcriptBuffer; return { ok: true }; },
      closeEntrance() {
        if (options.failExitOnce) {
          options.failExitOnce = false;
          throw new Error("fixture exit");
        }
      }
    } },
    decisionsApiKeyProvider: () => ({ ok: false, reason: "fixture" }),
    elevenLabsApiKeyProvider: () => ({ ok: false, reason: "fixture" })
  });
  const url = await server.listen();
  t.after(async () => {
    for (const gate of options.gates ?? []) gate.resolve();
    await server.close();
  });
  return {
    server, events, records, rooms, venue, finished: finished.promise,
    async start(experience = "stream") {
      const result = await server.startStream({ experience, device: "fixture" });
      assert.equal(result.ok, !options.bodyFails, result.error);
      if (!result.ok) return;
      buffer.append({ startMs: 0, endMs: 10, text: "合成の会話" });
      workspace.accept([Buffer.from("first"), Buffer.from("second")]);
    },
    stop: () => fetch(url + (options.remote ? "/api/remote-venue/close" : "/api/stream/stop"),
      { method: "POST", headers: { "x-soul-venue-id": id } }),
    async until(check) {
      for (let i = 0; i < 200; i++) {
        const state = await (await fetch(url + (options.remote ? "/api/remote-venue" : "/api/state"))).json();
        if (check(state)) return state;
        await delay(5);
      }
      assert.fail("Timed out waiting for venue stage");
    }
  };
}

const selection = { message: "private message", photos: [{ id: "p00000002", caption: "private caption" }] };
for (const experience of ["stream", "discord"]) {
  test(experience + " closes once, publishes progress and awaits reflection, writer and organiser on SIGINT", { timeout: 8000 }, async t => {
    const steps = ["handoff", "reflection", "recording", "organising"];
    const gates = steps.map(() => Promise.withResolvers());
    const wait = Object.fromEntries(steps.map((step, index) => [step, gates[index].promise]));
    const h = await fixture(t, { wait, gates, selection, handoffFails: true });
    await h.start(experience);
    h.venue.noteSaved({ atMs: 0, entriesLength: 1 }); // periodic record just finished
    const stop = h.stop();
    const shutdown = createCockpitShutdown({
      server: h.server, venue: h.venue, write() {}, forceExit: () => assert.fail("forced"),
      disposeRest: async () => {}, finalize: async () => { h.events.push("exit"); }
    });
    let exiting;
    for (const [i, stage] of steps.entries()) {
      const { stream } = await h.until(s => h.events.includes(stage) &&
        (stage === "organising" ? s.stream.organising : s.stream.closeStage === stage));
      const label = ["引き継ぎ中", "振り返り中", "記録中", "整理中"][i];
      assert.equal(statusPillView("idle", "stopped", false, stream).text, label);
      const view = streamStartView(stream);
      assert.equal(view.noteText, label + "…");
      const button = experience === "stream" ? view.startText : discordJoinView(stream, true).text;
      assert.match(button, [/引き継いで/, /振り返って/, /仕上げて/, /整理して/][i]);
      assert.equal(view.startDisabled, true);
      assert.match(view.errorText, /短期記憶/);
      assert.doesNotMatch(JSON.stringify(stream), /private|soul-reflection-/);
      if (stage === "reflection") {
        assert.equal((await h.stop()).status, 409);
        exiting = shutdown("SIGINT");
      }
      if (i >= 2) {
        assert.equal(existsSync(h.rooms[0].root), true);
        const { entries, materials } = h.records[0];
        assert.equal(entries.length, 1);
        assert.equal(materials.reflection.message, selection.message);
        assert.equal((await materials.reflection.photos[0].read()).toString(), "second");
      }
      assert.deepEqual(h.events, steps.slice(0, i + 1));
      gates[i].resolve();
    }
    const response = await (await stop).json();
    await exiting;
    assert.equal(response.stream.phase, "closed");
    assert.match(streamStartView(response.stream).errorText, /短期記憶/);
    assert.deepEqual(h.events, [...steps, "release", "exit"]);
    assert.equal(existsSync(h.rooms[0].root), false);
  });
}

test("remote close keeps candidates for retries without repeating reflection or an already saved diary", { timeout: 8000 }, async t => {
  const h = await fixture(t, {
    remote: true, selection, failExitOnce: true, recordings: ["failed", "saved"], organising: ["start-failed", "organised"]
  });
  await h.start("discord");
  for (const expected of [/退出/, /failed/, /start-failed/]) {
    assert.equal((await h.stop()).status, 202);
    const state = await h.until(s => s.closing === "failed" && expected.test(s.closeError));
    assert.equal(state.retryable, true);
    assert.equal(state.stream.closeStage, "failed");
    assert.equal(discordJoinView(state.stream, true).text, "閉場処理に失敗しました");
    assert.equal(h.rooms.length, 1);
    assert.equal(existsSync(h.rooms[0].root), true);
  }
  assert.equal((await h.stop()).status, 202);
  assert.deepEqual(await h.finished, { recording: "saved", organising: "organised" });
  assert.deepEqual(h.events, ["handoff", "reflection", "recording", "recording", "organising", "organising", "release"]);
  assert.deepEqual(h.records.map(r => r.materials.reflection.message), [selection.message, selection.message]);
  assert.equal(existsSync(h.rooms[0].root), false);
});

test("remote receipt contains only fixed handoff and reflection warnings after the diary succeeds", { timeout: 5000 }, async t => {
  const h = await fixture(t, { remote: true, handoffFails: true, status: "failed", selection });
  await h.start("discord");
  assert.equal((await h.stop()).status, 202);
  assert.deepEqual(await h.finished, {
    recording: "saved", organising: "organised",
    warnings: ["短期記憶を引き継げませんでした。", "振り返りを完了できませんでした。"]
  });
  assert.equal(h.records[0].materials.reflection, undefined);
});

test("remote organiser exception retries only the organiser and does not leak exception text", { timeout: 5000 }, async t => {
  const h = await fixture(t, { remote: true, selection, throwOnOrganiseOnce: true });
  await h.start("discord");
  assert.equal((await h.stop()).status, 202);
  const state = await h.until(s => s.closing === "failed");
  assert.equal(state.retryable, true);
  assert.doesNotMatch(JSON.stringify(state), /private/);
  assert.equal(existsSync(h.rooms[0].root), true);
  assert.equal((await h.stop()).status, 202);
  assert.deepEqual(await h.finished, { recording: "saved", organising: "organised" });
  assert.deepEqual(h.events, ["handoff", "reflection", "recording", "organising", "organising", "release"]);
  assert.equal(existsSync(h.rooms[0].root), false);
});

test("opening rollback and a settings disposal never request reflection", async t => {
  const h = await fixture(t, { bodyFails: true });
  await h.start();
  await h.venue.hooks.closeSession();
  assert.deepEqual(h.events, ["dispose", "dispose"]);
  assert.deepEqual(h.rooms, []);
});

test("a second remote close and normal shutdown wait for the same in-flight reflection", { timeout: 5000 }, async t => {
  const gate = Promise.withResolvers();
  const h = await fixture(t, { remote: true, gates: [gate], wait: { reflection: gate.promise } });
  await h.start("discord");
  assert.equal((await h.stop()).status, 202);
  await h.until(s => s.stream.closeStage === "reflection" && h.rooms.length === 1);
  let ended = false;
  const shutdown = h.server.endStream().then(() => { ended = true; });
  assert.equal((await h.stop()).status, 202);
  assert.equal(ended, false);
  assert.equal(existsSync(h.rooms[0].root), true);
  gate.resolve();
  await Promise.all([shutdown, h.finished]);
  assert.deepEqual(h.events, ["handoff", "reflection", "recording", "organising", "release"]);
});

test("no selection after a checkpoint leaves the final writer with no extra work", async t => {
  const h = await fixture(t, { recordings: ["not-needed"] });
  await h.start();
  h.venue.noteSaved({ atMs: 0, entriesLength: 1 });
  const { stream } = await h.server.endStream();
  assert.equal(stream.error, null);
  assert.deepEqual(h.records, [{ entries: [], materials: { documents: [], replies: [], workdirs: [] } }]);
});

test("only the lead role receives the room, and a bad photo does not erase the valid message", async t => {
  const calls = [];
  const otherRoles = [{ hooks: {
    closeSession: (...args) => calls.push(args),
    saveFinal: (_, materials, _retain, _strict, _previous, room) => calls.push([materials.reflection, room])
  } }];
  const h = await fixture(t, { otherRoles, selection: { ...selection, photos: [{ id: "invalid" }] } });
  await h.start();
  const { stream } = await h.server.endStream();
  assert.deepEqual(calls, [[], [undefined, undefined]]);
  assert.match(stream.error, /読み込めません/);
  assert.equal(h.records[0].materials.reflection.message, selection.message);
  assert.deepEqual(h.records[0].materials.reflection.photos, []);
});

for (const [name, options, warning] of [
  ["nothing selected", {}, null],
  ["failed with leftover output", { selection, status: "failed" }, /振り返り/],
  ["skipped with leftover output", { selection, status: "skipped" }, null],
  ["session threw", { selection, throwOnClose: true }, /振り返り/],
  ["invalid selection", { selection: { path: "private file" } }, /読み込めません/],
  ["writer threw", { throwOnRecord: true }, /保存/],
  ["writer failed", { recordings: ["failed"] }, /保存/]
]) {
  test("close still records and releases the room: " + name, async t => {
    const h = await fixture(t, options);
    await h.start();
    const { stream } = await h.server.endStream();
    assert.equal(stream.phase, "closed");
    if (warning) assert.match(stream.error, warning);
    else assert.equal(stream.error, null);
    assert.doesNotMatch(JSON.stringify(stream), /private|soul-reflection-/);
    assert.equal(h.records.length, 1);
    assert.equal(h.records[0].entries[0].text, "合成の会話");
    assert.equal(h.records[0].materials.reflection, undefined);
    assert.equal(existsSync(h.rooms[0].root), false);
    assert.equal(h.events.at(-1), "release");
    await h.start("discord");
    assert.equal(h.server.streamStatus().error, null);
    await h.server.endStream();
  });
}
