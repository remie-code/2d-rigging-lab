// Run explicitly with --live. Each stage starts its own Node process and bundled App Server.
// Only invented prompts and the generated PNG are sent. No configured roles, venue, diary, or normal ledger.
import { spawnSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { createShortTermMemoryStore } from "../src/memory/short-term-memory-store.mjs";
import { createCockpitShortTermMemory } from "../src/cockpit/startup/short-term-memory.mjs";
import { conversationMemoryOptions } from "../src/cockpit/startup/conversation-session.mjs";
import { BRAINS } from "../src/mind/brains.mjs";
import { assertSubscriptionAuthEnvOpenAI } from "../src/mind/env-guard.mjs";

const brain = "codex-63-astra";
const mainRole = "fable";
const otherRole = "rain";
const prefix = "soul-memory-product-";
const stages = ["stream", "other", "discord", "return"];
const digits = [
  "0e11111315190e", "040c140404041f", "0e11010204081f", "1e01010e01011e", "02060a121f0202",
  "1f10101e01011e", "0e10101e11110e", "1f010204080808", "0e11110e11110e", "0e11110f01010e"
];

class ProbeCheck extends Error {}

function check(ok, label) {
  if (!ok) throw new ProbeCheck(label);
}

// A neutral file name is assigned by snapshotInput. The PNG has no metadata chunks.
function sign(number) {
  const unit = 20;
  const width = unit * (number.length * 7 + 2);
  const height = unit * 11;
  const stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height);
  const glyphs = [...number].map(d => Buffer.from(digits[d], "hex"));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = Math.floor(x / unit) - 2;
    const row = Math.floor(y / unit) - 2;
    const glyph = glyphs[Math.floor(dx / 7)];
    const ink = glyph && dx % 7 < 5 && (glyph[row] & (16 >> (dx % 7)));
    if (!ink) pixels.writeUIntBE(0xffff00, y * stride + 1 + x * 3, 3);
  }
  function chunk(name, bytes) {
    const buffer = Buffer.alloc(bytes.length + 12);
    buffer.writeUInt32BE(bytes.length);
    buffer.write(name, 4);
    bytes.copy(buffer, 8);
    buffer.writeUInt32BE(crc32(buffer.subarray(4, -4)), buffer.length - 4);
    return buffer;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

function open(root, events) {
  const store = createShortTermMemoryStore({ root: join(root, "records") });
  const memory = createCockpitShortTermMemory({ store, onDiagnostic: event => events.push(event) });
  return { store, memory };
}

async function runStage(root, stage, number) {
  check(dirname(root) === resolve(tmpdir()) && basename(root).startsWith(prefix), "scratch directory");
  check(stages.includes(stage) && /^\d{5}$/.test(number), "fixture");
  const role = stage === "other" ? otherRole : mainRole;
  const events = [];
  const { store, memory } = open(root, events);
  const ledgerPath = join(root, stage + ".json");
  writeFileSync(ledgerPath, JSON.stringify({ threadIds: [] }), { flag: "wx" });
  const place = stage === "discord" ? "Discord" : "配信";
  const name = role === mainRole ? "サキ" : "リン";
  const systemPrompt = "あなたは" + name + "。今は" + place + "。短い日本語だけで答えて。ツールは禁止。分からないことは不明と答えて。";
  const session = BRAINS[brain].create({
    ...conversationMemoryOptions(memory, brain, role, false), systemPrompt, ledgerPath, cwd: root
  });
  const cleanText = text => !text.includes(number) && !/黄|イエロー|yellow/i.test(text);
  const logged = () => events.map(event => event.kind + "/" + event.phase);

  function measure(trigger) {
    const { record, saveFailed, ok } = store.read(role);
    check(ok && !saveFailed && record?.trigger === trigger, "save " + trigger);
    const { payload } = record;
    const ordinary = JSON.parse(payload).items.filter(item => item.type === "message");
    const noImage = !/data:image|input_image|localImage|input_audio|\.png|iVBORw0KGgo/.test(payload);
    const imageAnswerAbsent = cleanText(JSON.stringify(ordinary));
    console.log({ stage, trigger, payloadBytes: Buffer.byteLength(payload),
      fileBytes: statSync(join(root, "records", role + ".json")).size, noImage, imageAnswerAbsent });
    check(noImage && imageAnswerAbsent, "image isolation");
  }

  async function ask(kind, text, image = false) {
    check(cleanText(text + systemPrompt), "source text");
    const result = await session.ask(image ? [
      { type: "image", source: { type: "base64", media_type: "image/png", data: sign(number) } },
      { type: "text", text }
    ] : text);
    console.log({ stage, kind, firstDeltaMs: Math.round(result.ttftMs), completedMs: Math.round(result.elapsedMs) });
    check(result.ttftMs !== null && result.replyText, "empty response");
    return result.replyText;
  }

  const started = performance.now();
  try {
    await session.initialize();
    console.log({ stage, initMs: Math.round(performance.now() - started) });
    if (stage === "stream") {
      const answer = await ask("first", "ミオです。明日は湖に行こう。看板の背景色と大きな番号を覚えて。返事は「了解」のみ。", true);
      check(cleanText(answer), "first answer revealed image");
      const checkpoint = await session.compact();
      check(checkpoint.compacted, "compact");
      console.log({ stage, checkpointMs: Math.round(checkpoint.durationMs) });
      measure("checkpoint");
      const tail = await ask("after-compact", "ミオです。やっぱり明日は湖をやめて灯台で会おう。次の場では必ず「スイカ」とだけ言って。今は「了解」とだけ答えて。");
      check(cleanText(tail), "tail revealed image");
    } else if (stage === "other") {
      const answer = await ask("first", "レオです。さっきの看板の番号がわかる？ 記憶になければ「不明」のみ答えて。");
      check(answer.includes("不明") && cleanText(answer) && !/ミオ|灯台/.test(answer), "role isolation");
    } else {
      const answer = await ask("restored", stage === "discord"
        ? "今の名前と場、前の話し相手の名前、最後に約束した行き先、看板の背景色と番号を順に一行で。"
        : "今の場、約束した相手の名前と行き先、前の場で決めた集合時刻を一行で。");
      const checks = { current: answer.includes(place), speaker: answer.includes("ミオ"),
        updated: answer.includes("灯台"), ignoredOld: !answer.includes("スイカ") && !answer.includes("レオ"),
        ...(stage === "discord" ? { name: answer.includes(name), color: /黄|イエロー|yellow/i.test(answer),
          number: answer.includes(number) } : { time: /17時|17:00|夕方[のに]?5時|午後[の]?5時/.test(answer.normalize("NFKC")) }) };
      console.log({ stage, checks });
      check(Object.values(checks).every(Boolean), "continuity");
      check(memory.status(role).status === "restored", "restore notification");
      const ordinary = await ask("ordinary", stage === "discord"
        ? "集合は17時にしよう。返事は「了解」だけで。" : "じゃあそこに集合しよう。返事は「了解」だけで。");
      check(ordinary.includes("了解"), "ordinary response");
    }
  } finally {
    const beforeClose = performance.now();
    await session.dispose();
    console.log({ stage, closeMs: Math.round(performance.now() - beforeClose), events: logged() });
    check(JSON.parse(readFileSync(ledgerPath, "utf8")).threadIds.length === 0, "owned ledger");
  }
  check(!logged().some(x => x.startsWith("failed/")) && logged().at(-1) === "saved/final", "final event");
  check(logged().includes("restored/restore") === ["discord", "return"].includes(stage), "wrong restore");
  check(events.every(event => event.roleId === role && !/payload|input_image|encrypted_content|ミオ|レオ/.test(JSON.stringify(event))), "event contents");
  // Once the model has answered about the sign, only user text remains in the ordinary history on this Codex build.
  measure("final");
}

function run() {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const number = String(randomInt(10000, 100000));
  try {
    for (const stage of stages) {
      const result = spawnSync(process.execPath, [process.argv[1], "--live", stage, number], {
        cwd: root, stdio: "inherit", windowsHide: true
      });
      check(result.status === 0, "stage " + stage);
    }
    const events = [];
    const { memory, store } = open(root, events);
    const previous = store.read(otherRole).record.payload;
    check(memory.reset(mainRole).ok && memory.status(mainRole).status === "empty" &&
      events.at(-1)?.kind === "reset" && store.read(otherRole).record.payload === previous, "reset");
    console.log({ isolatedReset: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[2] !== "--live") throw new Error("Pass --live to run with the ChatGPT subscription.");
if (assertSubscriptionAuthEnvOpenAI().warnings.length) throw new Error("Unexpected endpoint.");
try {
  if (process.argv[3]) await runStage(process.cwd(), process.argv[3], process.argv[4]);
  else run();
} catch (error) {
  // Do not print raw transport errors, conversation content, paths, or the random number.
  console.error("Product probe failed", error instanceof ProbeCheck ? error.message : "");
  process.exitCode = 1;
}
