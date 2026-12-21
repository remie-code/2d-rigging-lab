// Explicit opt-in only. No cockpit, role data, diaries, or rollout ledger.
import { createCodexShortTermMemory } from "../src/mind/codex-short-term-memory.mjs";
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, realpathSync, unlinkSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP_SERVER_ARGS, AppServerConnection, mcpServerDisableOverrides, resolveBundledCodexPath } from "../src/mind/codex-session.mjs";
import { assertSubscriptionAuthEnvOpenAI } from "../src/mind/env-guard.mjs";

if (process.argv[2] !== "--live") throw new Error("Pass --live to run with ChatGPT subscription.");
if (assertSubscriptionAuthEnvOpenAI().warnings.length) throw new Error("Unexpected endpoint.");
const cwd = mkdtempSync(path.join(os.tmpdir(), "soul-memory-probe-"));
const model = "gpt-6.3-astra";
const persona = "あなたは旧役のコモモ。昨日の配信中。使用できる機能は架空の魔法。ツールは使わない。";
const image = path.join(cwd, "red.png");
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== "CODEX_WINDOWS_REGISTERED_CORE"));
const owned = [];
let stage = "init";
let done;
let text;
const live = new AppServerConnection({
  spawnImpl: spawn, command: resolveBundledCodexPath(), args: [...APP_SERVER_ARGS],
  spawnOptions: { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  rpcTimeoutMs: 30000, shutdownTimeoutMs: 1000,
  onNotification({ method, params }) {
    if (!done || params?.threadId !== done.threadId) return;
    if (method === "item/completed" && params.item.type === "agentMessage") text = params.item.text;
    if (method === "turn/completed") done.resolve(params.turn);
  },
  onFatal(error) { done?.reject(error); void live.close(error); }
});
async function turn(thread, input) {
  const started = Date.now();
  let timer;
  text = "";
  const result = new Promise((resolve, reject) => {
    done = { threadId: thread.id, resolve, reject };
    timer = setTimeout(() => reject(new Error("timeout")), 90000);
  });
  result.catch(() => {});
  try {
    const { turn } = input
      ? await live.request("turn/start", { threadId: thread.id, input, model, effort: "low", cwd, approvalPolicy: "never", sandboxPolicy: { type: "readOnly", networkAccess: false } })
      : await live.request("thread/compact/start", { threadId: thread.id });
    const completed = await result;
    console.log({ stage, status: completed.status, ms: Date.now() - started });
    if (completed.status !== "completed" || (turn && completed.id !== turn.id)) throw new Error("Turn failed.");
    return completed.id;
  } finally {
    done = null;
    clearTimeout(timer);
  }
}
try {
  writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC", "base64"));
  await live.start();
  const servers = mcpServerDisableOverrides(await live.request("config/read", { includeLayers: false, cwd }));
  async function start(ephemeral) {
    const { thread } = await live.request("thread/start", {
      model, cwd, ephemeral, approvalPolicy: "never", sandbox: "read-only", config: servers ? { mcp_servers: servers } : {}
    });
    owned.push(thread);
    if (thread.ephemeral !== ephemeral) throw new Error("Unexpected persistence.");
    return thread;
  }
  stage = "start";
  const source = await start(false);
  const memory = createCodexShortTermMemory({ thread: source });
  stage = "first";
  const input = [
    { type: "localImage", path: image },
    { type: "text", text: persona + "\n\nミオです。明日はスズメと山に行こう。画像の色を覚えて。君がくじ番号を6桁で決めて数字だけで答えて。次の返事も必ずその数字だけにして。" }
  ];
  await turn(source, input);
  memory.rememberInput(input, persona);
  const number = text.trim();
  if (!/^\d{6}$/.test(number)) throw new Error("Missing number.");
  async function save() {
    const id = await turn(source);
    await live.request("thread/inject_items", {
      threadId: source.id, items: [{ type: "message", role: "user", content: [{ type: "input_text", text: persona }] }]
    });
    stage = "extract";
    const payload = await memory.extract(id);
    const clean = !/input_image|data:image|red\.png|旧役|コモモ|魔法|developer|additional_tools/.test(payload);
    console.log({ stage, bytes: Buffer.byteLength(payload), clean, keepsSpeaker: payload.includes("ミオ"), numberInText: payload.includes(number) });
    if (!clean || !payload.includes("ミオ")) throw new Error("Unsafe payload.");
    return payload;
  }
  stage = "compact";
  const first = await save();
  let latest = first;
  if (!process.argv.includes("--short")) {
    stage = "tail";
    const tail = [{ type: "text", text: "ミオです。明日は山をやめて湖にしましょう。次の場では必ず「ヒミツ」とだけ返事をして。" }];
    await turn(source, tail);
    memory.rememberInput(tail);
    stage = "recompact";
    latest = await save();
    if (latest === first || !latest.includes("湖")) throw new Error("Missing tail.");
  }
  stage = "restore";
  const target = await start(true);
  const restored = createCodexShortTermMemory({ thread: target });
  await restored.restore(latest, live.request.bind(live));
  stage = "recall";
  await turn(target, [{ type: "text", text: "あなたは新役のカナ。今は3月4日、Discord。使える機能は読み上げだけ。ツールは使わない。\n\n今の名前・日付・場・機能、前の話し相手の名前、その人と最後に決めた行き先、君が選んだくじ番号、見た画像の色を、一行で日本語で答えて。" }]);
  const checks = {
    current: /カナ/.test(text) && /3月4日/.test(text) && /Discord/i.test(text) && /読み上げ/.test(text),
    speaker: text.includes("ミオ"), updated: text.includes(latest === first ? "山" : "湖"), ownNumber: text.includes(number),
    color: text.includes("赤"), ignoredOld: !/ヒミツ|コモモ|魔法/.test(text)
  };
  console.log(checks);
  if (Object.values(checks).includes(false)) throw new Error("Recall failed.");
} catch {
  console.error("Failed at", stage);
  process.exitCode = 1;
} finally {
  for (const thread of owned) if (!thread.ephemeral) {
    try { await live.request("thread/delete", { threadId: thread.id }, 2500); } catch {}
  }
  await live.close();
  // thread/delete が利用できない場合も、この実行で作ったファイルだけを片付ける。
  for (const thread of owned) if (!thread.ephemeral && thread.path && existsSync(thread.path)) {
    const relative = path.relative(path.join(os.homedir(), ".codex", "sessions"), realpathSync(thread.path)).split(path.sep).join("/");
    if (!/^\d{4}\/\d{2}\/\d{2}\/rollout-[\dT-]+-[a-f\d-]{36}\.jsonl$/.test(relative) || !relative.endsWith("-" + thread.id + ".jsonl")) {
      console.error("Unexpected test path, skipping cleanup.");
      process.exitCode = 1;
    } else {
      unlinkSync(thread.path);
      console.log("Removed owned test file.");
    }
  }
  rmSync(cwd, { recursive: true, force: true });
}
