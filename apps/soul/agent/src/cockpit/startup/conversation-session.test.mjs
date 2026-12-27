import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTranscriptBuffer } from "../../ears/transcript-buffer.mjs";
import { createShortTermMemoryStore } from "../../memory/short-term-memory-store.mjs";
import { createSessionMemory } from "../../mind/codex-session-memory.mjs";
import { createFireOrchestrator } from "../../mind/fire-orchestrator.mjs";
import { createReflectionWorkspace } from "../../mind/reflection-workspace.mjs";
import { normalizeRole, roleIdentity } from "../../roles/role-store.mjs";
import { createFakeStreamPlayer } from "../../test-support/fake-stream-player.mjs";
import { createFakeVoiceEngine } from "../../test-support/fake-voice-engine.mjs";
import { createCockpitServer } from "../cockpit-server.mjs";
import { createStreamVenueHooks } from "../venue/role-hooks.mjs";
import { createConversationAudioMode } from "./conversation-audio-mode.mjs";
import { conversationMemoryOptions, createConversationFirePreparation } from "./conversation-session.mjs";
import { createCockpitShutdown } from "./shutdown.mjs";
import { createCockpitShortTermMemory } from "./short-term-memory.mjs";

const brain = "codex-63-astra";
const local = normalizeRole("fable", { brain });
const visitor = normalizeRole("nova", { brain });
const target = {
  guildId: "100000000000000001", channelId: "100000000000000002",
  roleId: visitor.id, expectedRole: { id: visitor.id, model: brain }, expectedBotId: "fixture"
};

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "soul-venue-memory-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "short-term-memory");
  const sessions = join(home, "sessions");
  const dateDir = join(sessions, "2026", "12", "20");
  mkdirSync(dateDir, { recursive: true });
  const store = () => createShortTermMemoryStore({ root });
  return { root, sessions, dateDir, store, control: () => createCockpitShortTermMemory({ store: store() }) };
}

// 実際の抽出・復元と保存を通し、App Server の通知・rollout と注入の受け手だけを合成する。
async function startMemory(f, role, ephemeral = false) {
  const { shortTermMemory } = conversationMemoryOptions(f.control(), role.brain, role.id, ephemeral);
  const memory = createSessionMemory(shortTermMemory, f.sessions, ephemeral);
  const id = randomUUID();
  const file = join(f.dateDir, `rollout-2026-12-20T12-00-00-${id}.jsonl`);
  const received = [];
  const thread = { id, ephemeral, path: ephemeral ? null : file };
  const started = await memory.start(thread, async (method, { items }) => {
    assert.equal(method, "thread/inject_items");
    received.push(...items);
  });
  assert.equal(started, true);
  let text;
  async function compact(phase, fail = false) {
    const ticket = memory.begin(id, phase);
    if (!ticket) return;
    const turn_id = randomUUID();
    const rows = [
      { type: "session_meta", payload: { id } },
      { type: "event_msg", payload: { type: "task_started", turn_id } },
      { type: "compacted", payload: { replacement_history: [
        { type: "message", role: "user", content: [{ type: "input_text", text }] },
        { type: "compaction", id: "cmp_123abc", encrypted_content: "YmFzZTY0dGVzdA==" }
      ] } },
      { type: "event_msg", payload: { type: "task_complete", turn_id } }
    ];
    writeFileSync(file, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
    await memory.capture(ticket, fail ? null : turn_id);
  }
  return {
    received,
    say(line) {
      text = line;
      memory.accepted(id, [{ type: "text", text }], null);
    },
    checkpoint: () => compact("checkpoint"),
    close: (fail = false) => {
      memory.prepareClose(false);
      return memory.finalize(() => compact("final", fail));
    }
  };
}

// 開閉と日記の呼び出し順は本物の Cockpit で確認する。マイク、発話、Discord、日記の書き手は起動しない。
function cockpit(t, f, { remote = false, delayClose, fail = false, spokenPrefix } = {}) {
  const events = [];
  const rooms = [];
  const finished = Promise.withResolvers();
  const saving = Promise.withResolvers();
  let transcript, session, server;
  let connection = "connected";
  const role = () => server?.discordVenueRole() ?? local;
  const venue = createStreamVenueHooks({
    memoryPlaces: { beginStream() {}, place: () => null },
    memoryRecorder: {
      record: async entries => {
        events.push(["diary", role().id, entries.map(entry => entry.text)]);
        return entries.length ? "saved" : "not-needed";
      },
      whenIdle: async () => {}, isRecording: () => false
    },
    hasBody: () => false,
    channel: { close: async () => {} },
    openSession: async () => { session = await startMemory(f, role()); },
    closeSession: async () => {
      events.push("saving");
      saving.resolve();
      await delayClose;
      await session.close(fail);
      events.push("saved-or-failed");
    }
  });
  const id = randomUUID();
  server = createCockpitServer({
    port: 0, roles: [{ id: () => role().id, identity: () => roleIdentity(role()), hooks: venue.hooks }],
    brainStatus: () => ({ brain: role().brain }),
    reflectionWorkspaceFactory(options) {
      const workspace = createReflectionWorkspace(options);
      return {
        ...workspace,
        async prepare(transcript) {
          const room = await workspace.prepare(transcript);
          rooms.push({ ...room, text: readFileSync(join(room.root, "conversation.jsonl"), "utf8") });
          return room;
        }
      };
    },
    resolveDiscordVenueRole: () => visitor,
    ...(remote ? { remoteVenue: { id, finish: async outcome => finished.resolve(outcome) } } : {}),
    pipelineFactory: options => {
      transcript = options.transcriptBuffer;
      return {
        transcriptBuffer: transcript, start: async () => {}, dispose: async () => { events.push("mic-stop"); },
        isDisposed: () => false, streamMs: () => 0, stats: () => ({})
      };
    },
    fireOrchestratorFactory: () => ({
      getState: () => "speaking",
      async kill() {
        events.push("voice-stop");
        if (spokenPrefix) transcript.append({ speaker: "soul", startMs: 0, endMs: 0, text: spokenPrefix });
      },
      revive() {}, dispose() {},
      getKilled: () => false, interrupt: async () => ({ interrupted: false })
    }),
    experiences: { discord: {
      openEntrance(_, context) { transcript = context.transcriptBuffer; return { ok: true }; },
      closeEntrance() { events.push("discord-stop"); },
      connectionStatus: () => connection,
      vc: {
        leave() { connection = "outside"; return { ok: true }; },
        join() { connection = "connected"; return { ok: true }; },
        move() { return { ok: true }; }
      }
    } },
    decisionsApiKeyProvider: () => ({ ok: false, reason: "fixture" }),
    elevenLabsApiKeyProvider: () => ({ ok: false, reason: "fixture" })
  });
  t.after(() => server.close());
  return {
    server, events, rooms, saving: saving.promise, finished: finished.promise, id,
    get session() { return session; },
    say(text) {
      transcript.append({ startMs: 0, endMs: 1000, text });
      session.say(text);
    },
    shutdown: createCockpitShutdown({
      server, venue, write() {}, forceExit: () => assert.fail("unexpected forced exit"),
      disposeRest: async () => { events.push("dispose"); }, finalize: async () => { events.push("exit"); }
    })
  };
}

test("配信の正常終了は発話・収録を止めて最終保存を待つ。再起動後の同じロールで Discord に引き継ぐ", async t => {
  const f = fixture(t);
  const wait = Promise.withResolvers();
  const first = cockpit(t, f, { delayClose: wait.promise, spokenPrefix: "楽しみだね" });
  assert.equal((await first.server.startStream({ device: "fixture" })).ok, true);
  first.say("明日は海に行く");
  const done = first.shutdown("EOF");
  await first.saving;
  assert.deepEqual(first.events, ["voice-stop", "mic-stop", "saving"]);
  assert.equal(first.server.streamStatus().phase, "closing");
  assert.deepEqual(first.server.getTranscript(), []);
  wait.resolve();
  await done;
  assert.deepEqual(first.rooms[0].text.trim().split("\n").map(row => JSON.parse(row).text), ["明日は海に行く", "楽しみだね"]);
  assert.deepEqual(first.events.slice(3), ["saved-or-failed", ["diary", "fable", ["明日は海に行く"]], "dispose", "exit"]);
  const next = cockpit(t, f);
  assert.equal((await next.server.startStream({ experience: "discord" })).ok, true);
  assert.match(JSON.stringify(next.session.received), /明日は海に行く/);
  const before = f.store().read(local.id);
  await next.shutdown("SIGINT");
  assert.deepEqual(f.store().read(local.id), before, "空の場で前回の記憶を上書きしない");
});

test("リモート Discord の VC 一時退出は場を保ち、閉場時に一時指定のロールだけへ保存する", { timeout: 5000 }, async t => {
  const f = fixture(t);
  const h = cockpit(t, f, { remote: true, spokenPrefix: "また明日" });
  const url = await h.server.listen();
  const post = path => fetch(url + path, { method: "POST", headers: { "x-soul-venue-id": h.id } });
  assert.equal((await h.server.startStream({ experience: "discord", discordVenue: target })).ok, true);
  h.say("架空の通話の約束");
  assert.equal((await post("/api/remote-venue/leave")).status, 200);
  assert.equal(h.server.streamStatus().phase, "open");
  assert.deepEqual(h.events, []);
  assert.deepEqual(h.rooms, []);
  assert.equal(f.store().read(visitor.id).record, null);
  assert.equal((await post("/api/remote-venue/close")).status, 202);
  assert.equal((await h.finished).recording, "saved");
  assert.deepEqual(h.rooms.map(room => room.roleId), [visitor.id]);
  assert.deepEqual(h.rooms[0].text.trim().split("\n").map(row => JSON.parse(row).text), ["架空の通話の約束", "また明日"]);
  assert.equal(existsSync(h.rooms[0].root), false);
  assert.deepEqual(h.events, ["voice-stop", "discord-stop", "saving", "saved-or-failed", ["diary", "nova", ["架空の通話の約束"]]]);
  assert.equal(f.store().read(local.id).record, null);
  assert.match(f.store().read(visitor.id).record.payload, /架空の通話の約束/);
});

test("途中保存の後で終了処理を失っても復元でき、最終保存の失敗時にも日記を残す", async t => {
  const f = fixture(t);
  const lost = await startMemory(f, local);
  lost.say("途中で話した予定");
  await lost.checkpoint();
  lost.say("まだ保存していない話");
  const prior = f.store().read(local.id);
  assert.equal(prior.record.trigger, "checkpoint");
  const h = cockpit(t, f, { fail: true });
  assert.equal((await h.server.startStream({ experience: "discord" })).ok, true);
  assert.match(JSON.stringify(h.session.received), /途中で話した予定/);
  assert.doesNotMatch(JSON.stringify(h.session.received), /まだ保存していない話/);
  h.say("次の日記に残す");
  await h.server.endStream();
  assert.deepEqual(f.store().read(local.id), { ...prior, saveFailed: true });
  assert.deepEqual(h.events.at(-1), ["diary", "fable", ["次の日記に残す"]]);
  assert.equal((await h.server.startStream({ device: "fixture" })).ok, true);
  assert.match(JSON.stringify(h.session.received), /途中で話した予定/);
  await h.server.endStream();
});

test("壊れた記録は注入も上書きもせず、新しい会話と日記を続ける", async t => {
  const f = fixture(t);
  mkdirSync(f.root);
  const file = join(f.root, "fable.json");
  writeFileSync(file, '{"incomplete":');
  const h = cockpit(t, f);
  assert.equal((await h.server.startStream({ device: "fixture" })).ok, true);
  assert.deepEqual(h.session.received, []);
  h.say("復元できなくても話せる");
  await h.server.endStream();
  assert.deepEqual(h.events.at(-1), ["diary", "fable", ["復元できなくても話せる"]]);
  assert.equal(readFileSync(file, "utf8"), '{"incomplete":');
});

test("音声への切替は通常の保存を待つ。一時スレッドは復元だけで、Claude に渡さない", async t => {
  const f = fixture(t);
  const ordinary = await startMemory(f, local);
  ordinary.say("明日は山に行く");
  let required = true;
  const audioMode = createConversationAudioMode(() => required);
  const prepare = createConversationFirePreparation({
    openGeneration: () => 1, discordPlayer: () => null, audioMode, applySettings: () => ordinary.close()
  });
  await prepare();
  const file = join(f.root, "fable.json");
  const previous = readFileSync(file, "utf8");
  const voice = await startMemory(f, local, audioMode.capture().ephemeral);
  assert.match(JSON.stringify(voice.received), /明日は山に行く/);
  voice.say("音声だけの区間");
  await voice.checkpoint();
  required = false;
  audioMode.onSessionRequiredChange(false);
  await voice.close();
  assert.equal(readFileSync(file, "utf8"), previous);
  const resumed = await startMemory(f, local, audioMode.capture().ephemeral);
  assert.match(JSON.stringify(resumed.received), /明日は山に行く/);
  assert.deepEqual(conversationMemoryOptions(f.control(), "claude", local.id, false), {});
});

test("設定変更時の保存待ちの間に閉場・再開場・VC 移動・音声切替したら古い発話を再開しない", async () => {
  for (const change of ["close", "reopen", "move", "audio"]) {
    let generation = 1, outlet = {}, required = true;
    const wait = Promise.withResolvers();
    const audioMode = createConversationAudioMode(() => required);
    const prepare = createConversationFirePreparation({
      openGeneration: () => generation, discordPlayer: () => outlet, audioMode, applySettings: () => wait.promise
    });
    const pending = prepare();
    if (change === "close") generation = null;
    if (change === "reopen") generation++;
    if (change === "move") outlet = {};
    if (change === "audio") { required = false; audioMode.onSessionRequiredChange(false); }
    wait.resolve();
    await assert.rejects(pending, /接続が変わりました/);
  }
});

test("最終保存を待っている間に変更された出力デバイスと器を受理時に使う", async () => {
  const wait = Promise.withResolvers();
  const applied = [];
  let device = "old", url = "ws://old.invalid";
  const prepare = createConversationFirePreparation({
    openGeneration: () => 1, discordPlayer: () => null, audioMode: createConversationAudioMode(() => false),
    applySettings: () => wait.promise,
    applyOutput: () => applied.push({ device, url })
  });
  const pending = prepare();
  device = "new";
  url = "ws://new.invalid";
  assert.deepEqual(applied, []);
  wait.resolve();
  await pending;
  assert.deepEqual(applied, [{ device, url }]);
});

for (const action of ["kill", "kill-revive", "dispose"]) {
  test(`体なし Codex で保存待ち中に ${action} した発話を再開しない`, { timeout: 5000 }, async t => {
    const saving = Promise.withResolvers();
    const wait = Promise.withResolvers();
    const buffer = createTranscriptBuffer();
    buffer.append({ startMs: 0, endMs: 900, text: "架空の声かけ" });
    const player = createFakeStreamPlayer({ autoStart: true, autoEnd: true });
    const engine = createFakeVoiceEngine();
    let asked = 0;
    const prepare = createConversationFirePreparation({
      openGeneration: () => 1, discordPlayer: () => null, audioMode: createConversationAudioMode(() => false),
      applySettings() { saving.resolve(); return wait.promise; }
    });
    const orch = createFireOrchestrator({
      getBuffer: () => buffer, player, engine, progressivePlayback: true,
      session: {
        async ask(_, { onTextDelta }) {
          asked++;
          onTextDelta("テストの返事。");
          return { replyText: "テストの返事。" };
        }
      },
      async acquireFireResources() {
        await prepare();
        return { configuration: { brain }, body: false };
      }
    });
    t.after(() => orch.dispose());
    const pending = orch.fire();
    await saving.promise;
    if (action === "dispose") orch.dispose();
    else await orch.kill();
    if (action === "kill-revive") orch.revive();
    wait.resolve();
    assert.equal((await pending).reason, action === "dispose" ? "disposed" : "killed-inflight");
    assert.deepEqual({ asked, opened: player.opened.length, spoken: engine.requests.length }, { asked: 0, opened: 0, spoken: 0 });
    if (action === "kill-revive") {
      assert.equal((await orch.fire()).fired, true);
      assert.equal(asked, 1);
      assert.equal(player.opened.length, 1);
    }
  });
}
