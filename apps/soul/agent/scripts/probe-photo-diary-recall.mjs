// Windows, bundled App Server and ChatGPT subscription. Only synthetic input and private temporary stores.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { conversationMemoryOptions } from "../src/cockpit/startup/conversation-session.mjs";
import { createCockpitShortTermMemory } from "../src/cockpit/startup/short-term-memory.mjs";
import { createTranscriptBuffer } from "../src/ears/transcript-buffer.mjs";
import { listMemoryTreeFiles, prepareMemoryFolder, readMemoryBodyBlob } from "../src/memory/memory-store.mjs";
import { createShortTermMemoryStore } from "../src/memory/short-term-memory-store.mjs";
import { BRAINS } from "../src/mind/brains.mjs";
import { diaryPhotoId, diaryPhotoPath, readDiaryPhoto, readDiaryReflection } from "../src/mind/diary-reflection.mjs";
import { assertSubscriptionAuthEnvOpenAI } from "../src/mind/env-guard.mjs";
import { createFireOrchestrator } from "../src/mind/fire-orchestrator.mjs";
import { createStreamRecordLog, writeStreamRecord } from "../src/mind/memory.mjs";
import { organiseMemory } from "../src/mind/memory-organizer.mjs";
import { createRecallDesk } from "../src/mind/recall-desk.mjs";
import { runRecall } from "../src/mind/recall.mjs";
import { createReflectionWorkspace } from "../src/mind/reflection-workspace.mjs";
import { resolveWriterBrainDef } from "../src/mind/venue-memory-recorder.mjs";

if (process.argv[2] !== "--live") throw new Error("Pass --live to run with ChatGPT subscription.");
if (assertSubscriptionAuthEnvOpenAI().warnings.length) throw new Error("Unexpected endpoint.");
const brain = "codex-63-astra";
const roleId = "fable";
const persona = "あなたはサキ。一緒にカードゲームをするのが大好き。小さなおかしさを見つけては笑う。";
const systemPrompt = persona + "配信中は短い日本語の返事か <silent> だけで返してください。";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const digits = text => text.normalize("NFKC").replace(/\D/g, "");

// Codes are generated in memory. They never appear in a filename, prompt or fixture manifest.
function screenshots() {
  const codes = new Set();
  while (codes.size < 3) codes.add(String(randomInt(10_000_000, 100_000_000)));
  const draw = `
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    Add-Type -AssemblyName System.Drawing
    foreach ($i in 0..2) {
      $bitmap = [Drawing.Bitmap]::new(800, 400)
      $graphics = [Drawing.Graphics]::FromImage($bitmap)
      $graphics.Clear([Drawing.Color]::MidnightBlue)
      $font = [Drawing.Font]::new('Consolas', 44, [Drawing.FontStyle]::Bold)
      $graphics.DrawString(@('READY','VICTORY','NEXT')[$i], $font, [Drawing.Brushes]::Gold, 275, 38)
      for ($j = 0; $j -lt @(3,17,6)[$i]; $j++) {
        $graphics.FillRectangle([Drawing.Brushes]::White, 20 + 45*$j, 160, 36, 105)
      }
      $graphics.DrawString(@(${[...codes].join(",")})[$i].ToString(), $font, [Drawing.Brushes]::Cyan, 510, 310)
      $memory = [IO.MemoryStream]::new()
      $bitmap.Save($memory, [Drawing.Imaging.ImageFormat]::Jpeg)
      [Console]::WriteLine([Convert]::ToBase64String($memory.ToArray()))
      $memory.Dispose()
      $font.Dispose()
      $graphics.Dispose()
      $bitmap.Dispose()
    }`;
  const lines = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(draw, "utf16le").toString("base64")], { windowsHide: true, encoding: "utf8" }).trim().split(/\r?\n/);
  assert.equal(lines.length, codes.size);
  return lines.map((data, index) => {
    const bytes = Buffer.from(data, "base64");
    return { bytes, id: diaryPhotoId(roleId, bytes), code: [...codes][index],
      block: { type: "image", source: { type: "base64", media_type: "image/jpeg", data } } };
  });
}

const report = { brain, command: "node scripts/probe-photo-diary-recall.mjs --live", stages: [] };
const begin = performance.now();
let stage;
const elapsed = () => Math.round(performance.now() - begin);
function mark(name) {
  if (stage) {
    stage.ms = elapsed() - stage.startMs;
    console.log(stage.name, stage.ms, "ms");
  }
  if (name) {
    stage = { name, startMs: elapsed(), turns: [], items: {} };
    report.stages.push(stage);
  }
}

// Inspect only this probe's outbound turns and matching token events. Do not store raw RPC traffic.
function observe(...args) {
  const child = spawn(...args);
  const write = child.stdin.write.bind(child.stdin);
  const totals = new Map();
  let turn;
  child.stdin.write = (chunk, ...rest) => {
    const { method, params } = JSON.parse(String(chunk));
    if (method === "turn/start" || method === "thread/compact/start") {
      const input = params.input ?? [];
      turn = {
        thread: sha(params.threadId).slice(0, 12), method, model: params.model, effort: params.effort,
        photos: input.filter(i => i.type === "localImage").map(i => sha(readFileSync(i.path))),
        ...(stage.name === "answer" ? { text: input.map(i => i.text).filter(Boolean).join("\n") } : {})
      };
      stage.turns.push(turn);
    }
    if (stage.name === "answer" && method === "thread/inject_items") stage.injected = true;
    return write(chunk, ...rest);
  };
  const decoder = new StringDecoder("utf8");
  let body = "";
  child.stdout.on("data", bytes => {
    const lines = (body + decoder.write(bytes)).split("\n");
    body = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const { method, params } = JSON.parse(line);
      if (!turn || !params?.threadId || sha(params.threadId).slice(0, 12) !== turn.thread) continue;
      if (method === "item/completed") {
        const type = params.item.type;
        stage.items[type] = (stage.items[type] ?? 0) + 1;
        if (type === "agentMessage" && params.item.phase !== "commentary") turn.reply = params.item.text;
      }
      if (method === "thread/tokenUsage/updated" && params.tokenUsage?.total) {
        const total = params.tokenUsage.total;
        const previous = totals.get(turn.thread) ?? {};
        turn.delta = Object.fromEntries(Object.entries(total).map(([key, n]) => [key, n - (previous[key] ?? 0)]));
        turn.total = total;
      }
      if (method === "turn/completed" && turn.total) totals.set(turn.thread, turn.total);
    }
  });
  return child;
}

const root = mkdtempSync(join(tmpdir(), "soul-diary-probe-"));
const ledgerPath = join(root, "owned.json");
const dir = join(root, roleId);
const workspace = createReflectionWorkspace({ roleId, tempDir: root });
const create = options => resolveWriterBrainDef(brain).create({ ...options, ledgerPath, spawnImpl: observe });
function onWarning(warning) {
  // Count categories only. Never copy a diagnostic's arguments, paths or message body.
  const category = /^codex-session: ignored App Server message/.test(warning)
    ? "ignoredNotification" : /^(codex-session|memory|recall):/.exec(warning)?.[1] ?? "other";
  stage.warnings ??= {};
  stage.warnings[category] = (stage.warnings[category] ?? 0) + 1;
}
const emptyLedger = () => assert.deepEqual(JSON.parse(readFileSync(ledgerPath, "utf8")).threadIds, []);
function conversation(name, ephemeral) {
  const cwd = join(root, name);
  mkdirSync(cwd);
  const store = createShortTermMemoryStore({ root: join(root, name + "-handoff") });
  const memory = createCockpitShortTermMemory({ store });
  assert.equal(memory.status(roleId).status, "empty");
  emptyLedger();
  const session = BRAINS[brain].create({
    ...conversationMemoryOptions(memory, brain, roleId, ephemeral), ephemeral, cwd, ledgerPath,
    spawnImpl: observe, reflectionPersona: persona, systemPrompt
  });
  return { session, store };
}

async function verifyDiary(selected) {
  const tree = await listMemoryTreeFiles({ dir });
  assert.ok(tree.ok);
  assert.deepEqual(tree.files.filter(f => f.path.startsWith("_photos/")).map(f => f.path).sort(),
    selected.map(p => diaryPhotoPath(p.id)).sort());
  const documents = {};
  for (const file of tree.files) {
    if (file.path.endsWith(".md") && file.path !== "_conventions.md") {
      documents[file.path] = await readMemoryBodyBlob(dir, file.object);
    }
  }
  for (const photo of selected) {
    assert.ok(Object.values(documents).some(text => text.includes("- 写真 [" + photo.id + "]")));
    assert.ok((await readDiaryPhoto(dir, roleId, photo.id)).equals(photo.bytes));
  }
  return documents;
}

async function probe() {
  writeFileSync(ledgerPath, '{"threadIds":[]}', { flag: "wx" });
  const frames = screenshots();
  const first = conversation("live", false);
  const text = "ミオです。やった、勝った！ えっ、私たち一枚も出してないよね！？ 手札を見て！";
  const before = Date.now();
  let room, transcript;
  mark("conversation");
  try {
    const live = await first.session.ask([...frames.map(f => f.block), { type: "text", text }], {
      visionInput: { isCurrent: () => true, frameCount: frames.length, instructionSuffix: "", onDispatch() {},
        onAccepted: bytes => workspace.accept(bytes, [before - 2000, before - 1000, before]) }
    });
    transcript = [
      { seq: 1, speaker: "you", text, appendedAtMs: before },
      { seq: 2, speaker: "soul", text: live.replyText, appendedAtMs: Date.now() },
      { seq: 3, speaker: "you", text: "次も二人で応援係になろうか。ふふっ。", appendedAtMs: Date.now() }
    ];
    report.transcript = transcript;
    assert.deepEqual(stage.turns[0].photos, frames.map(f => sha(f.bytes)));
    const result = await first.session.closeVenue({
      onStage: mark, async prepareRoom() { return room = await workspace.prepare(transcript); }
    });
    assert.equal(result.status, "completed", result.reason);
    assert.equal(first.session.threadIds.length, 1);
    assert.equal(stage.turns[0].thread, report.stages[0].turns[0].thread);
    assert.equal(stage.turns[0].effort, "medium");
  } finally {
    await first.session.dispose();
  }
  emptyLedger();
  const record = first.store.read(roleId).record;
  assert.equal(record?.trigger, "final");
  report.handoff = { trigger: record.trigger };
  assert.deepEqual(room.photos.map(p => p.sha256), frames.map(f => sha(f.bytes)));
  const reflection = await readDiaryReflection(room, roleId, onWarning);
  assert.ok(!stage.warnings, "Invalid reflection artifact");
  report.selection = { message: reflection?.message, photos: reflection?.photos.map(({ id, caption }) => ({ id, caption })) ?? [] };
  if (!reflection?.photos.length) return "no-selection";
  const selected = reflection.photos.map(({ id }) => frames.find(f => f.id === id));
  assert.ok(selected.every(Boolean));
  mark("writer");
  assert.ok((await prepareMemoryFolder({ dir, soulName: "サキ" })).ok);
  const written = await writeStreamRecord({ create, dir, roleId, onWarning, entries: transcript,
    record: createStreamRecordLog({ startedAtMs: before }), materials: { documents: [], replies: [], workdirs: [], reflection }
  });
  assert.ok(written.written && written.commit?.committed, "Diary write failed");
  await workspace.dispose();
  assert.ok(!existsSync(room.root));
  report.written = await verifyDiary(selected);
  mark("organiser");
  report.organised = await organiseMemory({ create, dir, roleId, onWarning, backupRoot: join(root, "backup") });
  assert.equal(report.organised.status, "organised");
  report.diary = await verifyDiary(selected);

  mark("recall");
  const buffer = createTranscriptBuffer();
  const orchSession = conversation("next", true);
  const orch = createFireOrchestrator({
    getBuffer: () => buffer, session: orchSession.session,
    speakImpl: async () => ({ timeline: [], rttMs: 0, wavDurationSec: 0, wavPath: join(root, "unused.wav") }),
    channel: { sendSpeech: async () => ({ result: "accepted", error: null, rttMs: 0 }) }, player: { play() {} }
  });
  let recalled;
  const desk = createRecallDesk({
    getEntries: () => buffer.all(), isBusy: () => orch.getState() !== "idle", getName: () => "サキ",
    isSelfFireOn: () => false, judge: async () => assert.fail(), fire: async () => assert.fail(),
    runRecall: async job => recalled = await runRecall({ ...job, create, roleId, dir, onWarning }),
    defer: (note, photos) => orch.deferInstruction(note, "recall", photos)
  });
  try {
    desk.request("ミオとカードゲームで一枚も出さずに勝った日の写真を全部見返したい。");
    await desk.waitForIdle();
    assert.ok(recalled?.found && recalled.recallPhotos?.length, "No recalled images");
    report.summary = recalled.summary;
    const expected = recalled.recallPhotos.map(({ id, bytes }) => {
      const photo = selected.find(p => p.id === id);
      assert.ok(photo && bytes.equals(photo.bytes));
      return { sha256: sha(bytes), code: photo.code };
    });
    const assertUnseen = data => {
      const seen = digits(JSON.stringify(data));
      for (const { code } of expected) assert.ok(!seen.includes(code), "Code leaked into text");
    };
    assertUnseen(report);
    mark("answer");
    buffer.append({ startMs: 100, endMs: 900, text: "ミオだよ。あのカードゲームの写真、右下の水色の数字は何だった？ 写真の順に、数字だけ半角で教えて。" });
    const result = await orch.fire();
    assert.ok(result.fired, result.reason);
    assert.equal(orchSession.session.threadIds.length, 1);
    assert.notEqual(orchSession.session.threadIds[0], first.session.threadIds[0]);
    assert.equal(stage.turns.length, 1);
    assert.ok(!stage.injected);
    assert.deepEqual(stage.turns[0].photos, expected.map(p => p.sha256));
    assertUnseen(stage.turns[0].text);
    assert.equal(stage.items.commandExecution ?? 0, 0);
    assert.equal(stage.items.imageView ?? 0, 0);
    report.expected = expected;
    report.answer = result.replyText;
    assert.equal(digits(result.replyText), expected.map(p => p.code).join(""));
    return "passed";
  } finally {
    desk.dispose();
    orch.dispose();
    await orchSession.session.dispose();
  }
}

try {
  report.status = await probe();
  emptyLedger();
  report.ledgerEntries = 0;
  if (report.status === "no-selection") process.exitCode = 2;
} finally {
  mark();
  await workspace.dispose();
  rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  report.totalMs = elapsed();
  const path = join(tmpdir(), "soul-diary-result-" + randomUUID() + ".json");
  writeFileSync(path, JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
  console.log(report.status ?? "failed", path);
}
