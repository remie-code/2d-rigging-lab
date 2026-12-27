// Explicit live probe with the bundled App Server. No configured role, diary, active venue or shared ledger.
import { execFileSync, spawn } from "node:child_process";
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createCockpitShortTermMemory } from "../src/cockpit/startup/short-term-memory.mjs";
import { conversationMemoryOptions } from "../src/cockpit/startup/conversation-session.mjs";
import { createShortTermMemoryStore } from "../src/memory/short-term-memory-store.mjs";
import { BRAINS } from "../src/mind/brains.mjs";
import { assertSubscriptionAuthEnvOpenAI } from "../src/mind/env-guard.mjs";
import { createReflectionWorkspace } from "../src/mind/reflection-workspace.mjs";

if (process.argv[2] !== "--live") throw new Error("Pass --live to run with ChatGPT subscription.");
if (assertSubscriptionAuthEnvOpenAI().warnings.length) throw new Error("Unexpected endpoint.");

// Three invented screenshots. Only the pictures reveal the card counts and labels.
function cards() {
  const draw = `
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    Add-Type -AssemblyName System.Drawing
    foreach ($i in 0..2) {
      $bitmap = [Drawing.Bitmap]::new(680, 320)
      $graphics = [Drawing.Graphics]::FromImage($bitmap)
      $graphics.Clear([Drawing.Color]::MidnightBlue)
      $font = [Drawing.Font]::new('Consolas', 38)
      $graphics.DrawString(@('READY','VICTORY','NEXT')[$i], $font, [Drawing.Brushes]::Gold, 220, 50)
      for ($j = 0; $j -lt @(3,17,6)[$i]; $j++) {
        $graphics.FillRectangle([Drawing.Brushes]::White, 14 + 38*$j, 180, 32, 100)
      }
      $memory = [IO.MemoryStream]::new()
      $bitmap.Save($memory, [Drawing.Imaging.ImageFormat]::Jpeg)
      [Console]::WriteLine([Convert]::ToBase64String($memory.ToArray()))
      $memory.Dispose()
      $font.Dispose()
      $graphics.Dispose()
      $bitmap.Dispose()
    }`;
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(draw, "utf16le").toString("base64")], { windowsHide: true, encoding: "utf8" })
    .trim().split(/\r?\n/).map(data => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }));
}

const counts = {};
// Count only the types of completed items so we can distinguish viewing files from guessing.
function observe(...args) {
  const child = spawn(...args);
  const decoder = new StringDecoder("utf8");
  let body = "";
  child.stdout.on("data", bytes => {
    const lines = (body + decoder.write(bytes)).split("\n");
    body = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const { method, params } = JSON.parse(line);
      if (method !== "item/completed") continue;
      const type = params.item.type;
      counts[type] = (counts[type] ?? 0) + 1;
    }
  });
  return child;
}

const brain = "codex-63-astra";
const roleId = "fable";
const fixture = mkdtempSync(join(tmpdir(), "soul-reflection-probe-"));
const ledgerPath = join(fixture, "owned.json");
const workspace = createReflectionWorkspace({ roleId, tempDir: fixture });
let session;
try {
  const cwd = join(fixture, "live");
  mkdirSync(cwd);
  writeFileSync(ledgerPath, '{"threadIds":[]}', { flag: "wx" });
  const store = createShortTermMemoryStore({ root: join(fixture, "handoff") });
  const events = [];
  const memory = createCockpitShortTermMemory({ store, onDiagnostic: e => events.push(e.kind + "/" + e.phase) });
  const reflectionPersona = "あなたはサキ。一緒にカードゲームをするのが大好き。小さなおかしさを見つけては笑う。";
  const images = cards();
  session = BRAINS[brain].create({
    ...conversationMemoryOptions(memory, brain, roleId, false), cwd, ledgerPath, spawnImpl: observe,
    reflectionPersona, systemPrompt: reflectionPersona + "配信中は短い日本語の返事か <silent> だけで返してください。"
  });
  const start = performance.now();
  const text = "ミオです。やった、勝った！ えっ、私たち一枚も出してないよね！？ 手札を見て！";
  const before = Date.now();
  const live = await session.ask([...images, { type: "text", text }], {
    visionInput: {
      isCurrent: () => true, frameCount: images.length, instructionSuffix: "", onDispatch() {},
      onAccepted: bytes => workspace.accept(bytes, [before - 2000, before - 1000, before])
    }
  });
  const transcript = [
    { seq: 1, speaker: "you", text, appendedAtMs: before },
    { seq: 2, speaker: "soul", text: live.replyText, appendedAtMs: Date.now() },
    { seq: 3, speaker: "you", text: "次も二人で応援係になろうか。ふふっ。", appendedAtMs: Date.now() }
  ];
  console.log({ brain, askMs: live.elapsedMs, usage: live.tokenUsage?.last, liveItems: { ...counts } });
  for (const key of Object.keys(counts)) delete counts[key];
  let room;
  const result = await session.closeVenue({
    onStage: stage => console.log({ stage, atMs: Math.round(performance.now() - start) }),
    async prepareRoom() {
      room = await workspace.prepare(transcript);
      return room;
    }
  });
  const record = store.read(roleId).record;
  const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  console.log(JSON.stringify({ result, counts, events, totalMs: Math.round(performance.now() - start),
    ownedThreads: session.threadIds.length, ledgerEntries: ledger.threadIds.length, candidates: room?.photos.length }));
  if (result.status !== "completed" || room.photos.length !== 3 || session.threadIds.length !== 1 ||
      ledger.threadIds.length || record?.trigger !== "final" || record.payload.includes("reflection.json")) {
    throw new Error("Probe failed");
  }
  const output = join(room.root, "reflection.json");
  const stat = lstatSync(output, { throwIfNoEntry: false });
  if (!stat) console.log("No selection.");
  else {
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) throw new Error("Unexpected probe output");
    const artifact = JSON.parse(readFileSync(output, "utf8").replace(/^\uFEFF/, ""));
    for (const photo of artifact.photos ?? []) await room.readPhoto(photo.id);
    console.log(JSON.stringify(artifact));
  }
} finally {
  try { await session?.dispose(); }
  finally {
    await workspace.dispose();
    rmSync(fixture, { recursive: true, force: true });
  }
}
