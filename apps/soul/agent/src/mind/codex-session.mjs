// @ts-check
/**
 * Codex App Server backed MindSession.
 *
 * One session owns one persistent stdio JSONL connection and one App Server
 * thread. Ordinary asks append one turn each to that thread. Transport loss
 * replaces the process; a safely-correlated turn failure abandons only its
 * thread so the following ask can recover on the same connection with a fresh
 * thread and the session prompt injected again.
 *
 * ── 長い配信の文脈（context-growth-2026-10.md §5・§6）──────────────────────────────
 *  - ask の戻りに `tokenUsage`（last / total / modelContextWindow・数値だけ）を additive に載せる。
 *  - `conversationKey()` は今の thread（次の ask が新しい thread なら null）。発火側が「会話の世代」の
 *    変わり目を知る口。
 *  - `compact()` は `thread/compact/start` で手動圧縮し、圧縮の turn（ask の外の turn / item 通知）の完了を
 *    待ってから、最初の turn と同じ人格の指示を `thread/inject_items` で 1 回だけ差し込み直す。圧縮の処理中に
 *    来た ask は終わるまで待ち、`compactionWaitMs`（既定 60 秒）を超えたら待つのをやめて turn を始める。
 *    Codex の自動圧縮の設定は使わない。
 *
 * ── ユーザー設定の MCP を引き継がない（記憶の作り直し Wave 1 Domain A・2026-10-21 実機確認 0.163.0）──────
 *  App Server はユーザーの `~/.codex/config.toml` を読む。そこから来る MCP サーバーを 1 つも起動しないよう、
 *  - 起動時に `-c features.plugins=false` と `-c features.apps=false`（プラグイン由来の cua_repl 等と、
 *    ChatGPT のコネクタ codex_apps を止める）を渡す。
 *  - `[mcp_servers]` に書かれたものは、`-c mcp_servers={}` では消えない（`-c` は表に混ぜるだけ・表以外の値は
 *    起動エラー）。そこで接続ごとに 1 回 `config/read`（thread の cwd から見た実効の設定）で名前を読み、
 *    thread/start の config で `mcp_servers.<名前>.enabled=false` にする。
 *  実機では、この 2 つで `mcpServer/startupStatus/updated` が 0 件になった（何もしないと 4 サーバー・8 件）。
 *  `config/read` が失敗したら警告を出して会話は続ける（MCP が起動しうる）。
 *
 * ── 役ごとの設定（同上）─────────────────────────────────────────────────────────────
 *  - `cwd`: thread/start と turn/start の作業フォルダ。既定は使い捨ての一時フォルダ（今までどおり）。指定した
 *    フォルダは消さない。画像の一時ファイルと App Server のプロセスの cwd は、指定があっても一時フォルダのまま。
 *  - `sandbox`: "read-only"（既定）か "workspace-write"。thread/start の `sandbox` と turn/start の
 *    `sandboxPolicy` を揃える。approval は常に never。
 *  - `finalAnswerOnly`: ツールを使う turn では、前置き（phase=commentary）の agentMessage も来る。true のとき
 *    replyText は phase=final_answer の agentMessage だけをつなげる（無ければ最後の agentMessage）。既定 false
 *    （全部つなげる今までの組み立て）。onTextDelta には前置きも含めて全部流れる。
 *
 * ── 記録ファイル（rollout）の掃除と、使い捨てのセッション（応答の遅れの直し・latency-fix-plan.md §1 B・§2-1）──────
 *  Codex は thread ごとに ~/.codex/sessions/ に記録ファイルを書き、魂は自分の thread の id を台帳
 *  （codex-rollouts.local.json）に残して、前回の起動の取り残しを消す。以前は createCodexSession のたびに台帳の
 *  全部を消していたため、使い捨てのセッション（②書き出し役・④思い出し役）を作るたびに、生きている①の記録まで
 *  消えていた（消えた後は項目を書くたびに Codex が flush_rollout の失敗で約 185ms ずつ止まり、返事の締めが遅れた）。
 *  - 掃除（sweepCodexRollouts）は 1 プロセス・1 台帳につき 1 回だけ。操縦席は起動時に呼ぶ。呼ばれていなければ、
 *    最初の（使い捨てでない）セッションを作るときに 1 回だけ走る（cli 等の入口のため）。
 *  - 掃除は、このプロセスで生きている thread（まだ dispose していないセッションの thread）の記録を消さない。
 *  - `ephemeral: true` のセッションは掃除しない。thread/start に `ephemeral: true` を渡し、記録ファイルを作らない
 *    （Codex 0.163 の実機で確認: workspace-write でファイルは書ける・記録ファイルはできない・thread/delete は
 *    「not persisted」で失敗する）。台帳にも載せず、dispose で thread/delete も記録の削除もしない。応答の thread が
 *    ephemeral でなかった（古い Codex 等）ときは、今までどおり台帳に載せて dispose で消す。
 *  - dispose は今までどおり、自分の thread の記録だけを消して台帳から外す。
 *
 * ── 返事の本文の締め（同 §2-2）──────────────────────────────────────────────────────
 *  ask の第 2 引数の `onTextDone` は、agentMessage の item/completed（phase が commentary のものを除く・phase の
 *  無いものは含む）を受け、delta の累積と item の text が一致したことを確かめた直後に呼ぶ。turn/completed を
 *  待たずに逐次の読み上げを締める（最後の文を声に回す）ための口。本文は渡さない。
 *
 * ── 速さの段（service tier・fast）（操縦席の fast の切り替え・2026-10-27 実機確認 0.163.0）──────────────
 *  ask の第 2 引数の `serviceTier`（"priority" = fast / "default" = 通常）を turn/start の `serviceTier` に渡す。
 *  これは「この turn 以降」の上書きで、thread/settings/updated の serviceTier が切り替わる（同じ thread のまま
 *  priority → default → priority と行き来できる・セッションを作り直さない）。指定しなければ今までどおり送らない。
 *  - モデルが持たない段を送ると turn が 400 で失敗する（実機: "Unsupported service_tier"）。そこで "priority" は、
 *    接続ごとに 1 回 `model/list` で今のモデルの serviceTiers を読み、priority があるときだけ送る。無い・読めない
 *    ときは "default" を送る（読めなければ警告を 1 回）。読んだ結果は `onServiceTiers` で知らせる。
 *  - 実際に送った段は ask の戻りの `serviceTier`（送っていなければ null）と、askOptions の `onTurnStarted`
 *    （turn/start の応答の直後・本文なし）で返す。
 *  - thread/settings/updated は黙って受ける（未対応の通知の警告を出さない）。
 */

import { spawn as defaultSpawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { assertSubscriptionAuthEnvOpenAI } from "./env-guard.mjs";
import { DEFAULT_SYSTEM_PROMPT } from "./llm-session.mjs";
import { TurnInterruptedError } from "./turn-interrupted.mjs";
import { createCodexAudioDelivery, removeTempFiles } from "./codex-audio-input.mjs";
import { createSessionMemory } from "./codex-session-memory.mjs";
import { createReflectionTurn, reflectionPrompt } from "./codex-reflection.mjs";
import { prepareVisionInput } from "./vision-input.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const DEFAULT_LEDGER_PATH = path.join(__dirname, "..", "..", "codex-rollouts.local.json");
const ROLLOUT_FILENAME_RE = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)\.jsonl$/;

export const DEFAULT_MODEL = "gpt-5.6-terra";
export const DEFAULT_EFFORT = "none";
export const DIRECT_AUDIO_CODEX_MODEL = "gpt-6.3-astra";

/** @param {unknown} model */
export function supportsDirectAudioForCodexModel(model) {
  return model === DIRECT_AUDIO_CODEX_MODEL;
}

/**
 * `config/read`（ユーザー設定の MCP の名前の読み取り）に失敗したときの警告。onWarning にこの値そのものを渡す。
 * 呼び出し側（scripts/cockpit.mjs）は文言の一部ではなく、この定数との一致で判定する（記憶の作り直し Wave 2 からの
 * 申し送り 2）。
 */
export const MCP_CONFIG_READ_FAILED_WARNING = "codex-session: could not read the MCP server list; user MCP servers may start.";

/** 頭のセッションに許す sandbox（thread/start の SandboxMode）。既定は read-only。 */
export const SANDBOX_MODES = Object.freeze(["read-only", "workspace-write"]);

/** ask の serviceTier に渡せる値（turn/start の serviceTier・"default" = 通常 / "priority" = fast）。 */
export const SERVICE_TIERS = Object.freeze(["default", "priority"]);

/** `model/list` を辿る上限のページ数（モデルが見つからなければ「段なし」とみなす）。 */
const MODEL_LIST_MAX_PAGES = 10;

/**
 * `model/list` に失敗したときの警告（onWarning にこの値そのものを渡す）。この接続では fast を送らない。
 */
export const MODEL_LIST_FAILED_WARNING = "codex-session: could not read the model list; fast (priority) is off for this connection.";

/**
 * `model/list` の 1 ページから、指定のモデルの serviceTiers（id の配列）を探す。見つからなければ undefined。
 * @param {any} page
 * @param {string} model
 * @returns {string[] | undefined}
 */
export function serviceTiersFromModelList(page, model) {
  const data = Array.isArray(page?.data) ? page.data : [];
  const entry = data.find((m) => m && (m.id === model || m.model === model));
  if (!entry) return undefined;
  const tiers = Array.isArray(entry.serviceTiers) ? entry.serviceTiers : [];
  return tiers.map((t) => (t && typeof t.id === "string" ? t.id : null)).filter((id) => typeof id === "string");
}

/**
 * App Server の起動引数。ユーザー設定のプラグインとアプリ（コネクタ）を止める（MCP の切り離しの半分・
 * 残りは thread/start の config で `[mcp_servers]` を 1 つずつ止める）。
 * `notify=[]` は、ユーザー設定の notify フック（turn が終わるたびに動く通知プログラム）を引き継がないため
 * （記憶の作り直し Wave 2・ユーザー決定 2026-10-21。空の配列なら何も起動しない・実機確認は domain-c-report.md）。
 */
export const APP_SERVER_ARGS = Object.freeze([
  "app-server", "--stdio",
  "-c", 'forced_login_method="chatgpt"',
  "-c", 'web_search="disabled"',
  "-c", "features.plugins=false",
  "-c", "features.apps=false",
  "-c", "notify=[]"
]);

/**
 * ツールを使う turn で来るが、魂は使わない通知。「未対応の通知」の警告を出さずに捨てる
 * （役のセッションで警告が溢れないように）。commandExecution / fileChange の item/started・item/completed は
 * もとから turn の通知として受けて、agentMessage 以外は黙って捨てている。
 */
const QUIET_TOOL_NOTIFICATIONS = new Set([
  "turn/diff/updated",
  "turn/plan/updated",
  "item/plan/delta",
  "item/commandExecution/outputDelta",
  "item/commandExecution/terminalInteraction",
  "item/fileChange/outputDelta",
  "item/fileChange/patchUpdated",
  "item/mcpToolCall/progress",
  "serverRequest/resolved"
]);
const QUIET_LOCAL_TOOL_NOTIFICATIONS = new Set([
  "remoteControl/status/changed", "account/updated", "thread/started", "thread/status/changed",
  "turn/moderationMetadata", "skills/changed"
]);

/** turn/start の sandboxPolicy（thread/start の sandbox と揃える・実機の thread/start 応答の実効値と同じ形）。 */
function turnSandboxPolicy(sandbox, exclusiveWorkdir) {
  if (exclusiveWorkdir) {
    return { type: "workspaceWrite", writableRoots: [exclusiveWorkdir], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true };
  }
  if (sandbox === "workspace-write") {
    return { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  }
  return { type: "readOnly", networkAccess: false };
}

/**
 * `config/read` の実効の設定から、止める MCP サーバーの上書き（thread/start の config.mcp_servers）を作る。
 * 名前だけを使い、中身（コマンドや環境変数）は読まない。無ければ null。
 * @param {any} configReadResult
 * @returns {Record<string, { enabled: false }> | null}
 */
export function mcpServerDisableOverrides(configReadResult) {
  const servers = configReadResult?.config?.mcp_servers;
  if (!servers || typeof servers !== "object" || Array.isArray(servers)) return null;
  const names = Object.keys(servers);
  if (names.length === 0) return null;
  return Object.fromEntries(names.map((name) => [name, { enabled: false }]));
}

const TARGET_BY_PLATFORM = Object.freeze({
  "linux:x64": ["@openai/codex-linux-x64", "x86_64-unknown-linux-musl", "codex"],
  "linux:arm64": ["@openai/codex-linux-arm64", "aarch64-unknown-linux-musl", "codex"],
  "darwin:x64": ["@openai/codex-darwin-x64", "x86_64-apple-darwin", "codex"],
  "darwin:arm64": ["@openai/codex-darwin-arm64", "aarch64-apple-darwin", "codex"],
  "win32:x64": ["@openai/codex-win32-x64", "x86_64-pc-windows-msvc", "codex.exe"],
  "win32:arm64": ["@openai/codex-win32-arm64", "aarch64-pc-windows-msvc", "codex.exe"]
});

export function resolveBundledCodexPath() {
  const target = TARGET_BY_PLATFORM[`${process.platform}:${process.arch}`];
  if (!target) throw new Error(`codex-session: unsupported platform ${process.platform}/${process.arch}.`);
  const [packageName, triple, executable] = target;
  let packageJsonPath;
  try {
    packageJsonPath = require.resolve(`${packageName}/package.json`);
  } catch (error) {
    throw new Error(`codex-session: bundled Codex executable is unavailable (${packageName}).`, { cause: error });
  }
  return path.join(path.dirname(packageJsonPath), "vendor", triple, "bin", executable);
}

function mediaTypeToExt(mediaType) {
  if (mediaType === "image/png") return "png";
  if (mediaType === "image/webp") return "webp";
  return "jpg";
}

function extractThreadIdFromRolloutFilename(fileName) {
  const match = ROLLOUT_FILENAME_RE.exec(fileName);
  return match ? match[1] : null;
}

function deleteRolloutForThreadId(homeDir, threadId) {
  const sessionsDir = path.join(homeDir, ".codex", "sessions");
  let deleted = false;
  const walk = (dir) => {
    if (deleted) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (deleted) return;
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(entryPath);
      else if (extractThreadIdFromRolloutFilename(entry.name) === threadId) {
        try {
          unlinkSync(entryPath);
          deleted = true;
        } catch {
          // Best effort. Never widen cleanup beyond the exact owned id.
        }
      }
    }
  };
  walk(sessionsDir);
  return deleted;
}

function readLedger(ledgerPath) {
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
    return Array.isArray(parsed?.threadIds) ? parsed.threadIds.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function writeLedger(ledgerPath, threadIds) {
  try {
    mkdirSync(path.dirname(ledgerPath), { recursive: true });
    writeFileSync(ledgerPath, JSON.stringify({ threadIds }, null, 2), "utf8");
  } catch {
    // Cleanup bookkeeping is best effort and must not stop a session.
  }
}

/** 掃除を済ませた台帳（1 プロセス・1 台帳につき 1 回だけ）。 */
const sweptLedgers = new Set();
/** このプロセスで生きている（まだ dispose していない）使い捨てでないセッションの thread。掃除はこれを消さない。 */
const liveThreadIds = new Set();

/**
 * 前回の起動の取り残し（台帳に残った thread の記録ファイル）を消す。1 プロセス・1 台帳につき 1 回だけ走り、
 * 2 回目以降は何もしない。このプロセスで生きている thread の記録は消さず、台帳に残す。
 * @param {{ homeDir?: string; ledgerPath?: string }} [options]
 * @returns {{ swept: boolean; deleted: number; kept: number }}
 */
export function sweepCodexRollouts(options = {}) {
  const homeDir = options.homeDir ?? os.homedir();
  const ledgerPath = options.ledgerPath ?? DEFAULT_LEDGER_PATH;
  const key = path.resolve(ledgerPath);
  if (sweptLedgers.has(key)) return { swept: false, deleted: 0, kept: 0 };
  sweptLedgers.add(key);
  const kept = [];
  let deleted = 0;
  for (const id of readLedger(ledgerPath)) {
    if (liveThreadIds.has(id)) kept.push(id);
    else if (deleteRolloutForThreadId(homeDir, id)) deleted += 1;
  }
  writeLedger(ledgerPath, kept);
  return { swept: true, deleted, kept: kept.length };
}

function appendLedger(ledgerPath, threadId) {
  const ids = readLedger(ledgerPath);
  if (!ids.includes(threadId)) {
    ids.push(threadId);
    writeLedger(ledgerPath, ids);
  }
}

function removeFromLedger(ledgerPath, ownedThreadIds) {
  const ids = readLedger(ledgerPath);
  writeLedger(ledgerPath, ids.filter((id) => !ownedThreadIds.includes(id)));
}

/** Snapshot caller-owned input and create local-image files before the first await. */
function snapshotInput(content, workingDirectory, tempFiles, screenFrames, screenCount) {
  if (typeof content === "string") {
    if (content.length === 0) throw new TypeError("ask(content): content must be non-empty.");
    return [{ type: "text", text: content }];
  }
  if (!Array.isArray(content) || content.length === 0) {
    throw new TypeError("ask(content): content must be a non-empty string or a non-empty content block array.");
  }
  const input = [];
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string") {
      input.push({ type: "text", text: `${block.text}` });
    } else if (block?.type === "image" && block.source?.type === "base64" && typeof block.source.data === "string") {
      const filePath = path.join(workingDirectory, `image-${randomUUID()}.${mediaTypeToExt(block.source.media_type)}`);
      tempFiles.push(filePath);
      const bytes = Buffer.from(`${block.source.data}`, "base64");
      writeFileSync(filePath, bytes);
      // Reuse exactly the bytes staged for the screen prefix. Discord attachments follow the text.
      if (input.length < screenCount && block.source.media_type === "image/jpeg") screenFrames.push(bytes);
      input.push({ type: "localImage", path: filePath });
    }
  }
  if (input.length === 0) throw new TypeError("ask(content): no supported text or image content blocks.");
  return input;
}

/** @typedef {import("./codex-audio-input.mjs").DirectAudioClip} DirectAudioClip */
/** @typedef {import("./codex-audio-input.mjs").DirectAudioInput} DirectAudioInput */
/** @typedef {import("./codex-audio-input.mjs").DirectAudioSource} DirectAudioSource */
/** @typedef {import("./codex-audio-input.mjs").DirectAudioSourceInput} DirectAudioSourceInput */
/** @typedef {import("./vision-input.mjs").VisionInputGuard} VisionInputGuard */

/** Preserve image-first order by merging the prompt into the first text item. */
function withSystemPrompt(input, systemPrompt) {
  const copied = input.map((item) => ({ ...item }));
  const textIndex = copied.findIndex((item) => item.type === "text");
  if (textIndex >= 0) copied[textIndex].text = `${systemPrompt}\n\n${copied[textIndex].text}`;
  else copied.push({ type: "text", text: systemPrompt });
  return copied;
}

function normalizeUsage(tokenUsage) {
  const last = tokenUsage?.last;
  if (!last || typeof last !== "object") return null;
  return {
    input_tokens: last.inputTokens ?? 0,
    cached_input_tokens: last.cachedInputTokens ?? 0,
    output_tokens: last.outputTokens ?? 0,
    reasoning_output_tokens: last.reasoningOutputTokens ?? 0,
    total_tokens: last.totalTokens ?? 0
  };
}

/** @param {unknown} value */
function finiteOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** TokenUsageBreakdown（App Server の camelCase）を数値だけの形に写す。形が違えば null。 */
function normalizeBreakdown(breakdown) {
  if (!breakdown || typeof breakdown !== "object") return null;
  return {
    inputTokens: finiteOrNull(breakdown.inputTokens),
    cachedInputTokens: finiteOrNull(breakdown.cachedInputTokens),
    outputTokens: finiteOrNull(breakdown.outputTokens),
    reasoningOutputTokens: finiteOrNull(breakdown.reasoningOutputTokens),
    totalTokens: finiteOrNull(breakdown.totalTokens)
  };
}

/**
 * `thread/tokenUsage/updated` の tokenUsage（ThreadTokenUsage = { total, last, modelContextWindow }）を
 * そのまま数値だけで残す（context-growth-2026-10.md §1: 以前は last だけ取り total と modelContextWindow を
 * 捨てていた）。既存の `usage`（last の snake_case 写し）はそのまま残し、これは additive な別フィールド。
 * @returns {{ last: ReturnType<typeof normalizeBreakdown>; total: ReturnType<typeof normalizeBreakdown>; modelContextWindow: number | null } | null}
 */
function normalizeTokenUsage(tokenUsage) {
  if (!tokenUsage || typeof tokenUsage !== "object") return null;
  return {
    last: normalizeBreakdown(tokenUsage.last),
    total: normalizeBreakdown(tokenUsage.total),
    modelContextWindow: finiteOrNull(tokenUsage.modelContextWindow)
  };
}

/**
 * 圧縮の直後に 1 回だけ差し込み直す人格の指示（`thread/inject_items` の Responses API item）。
 * 最初の turn で user メッセージの先頭に連結している systemPrompt と同じ中身を、同じ user の
 * input_text として足す（ResponseItem の "message" 形・型は `codex app-server generate-ts` で確認）。
 * @param {string} text
 */
function personaInjectItem(text) {
  return { type: "message", role: "user", content: [{ type: "input_text", text }] };
}

function protocolError(message) {
  return new Error(`codex-session: malformed App Server message — ${message}`);
}

function turnError(message) {
  return new Error(`codex-session: turn failed — ${message}`);
}

class RpcRejected extends Error {}

export class AppServerConnection {
  constructor(options) {
    this.spawnImpl = options.spawnImpl;
    this.command = options.command;
    this.args = options.args;
    this.spawnOptions = options.spawnOptions;
    this.rpcTimeoutMs = options.rpcTimeoutMs;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs;
    this.onNotification = options.onNotification;
    this.onToolCall = options.onToolCall;
    this.experimentalApi = !!options.onToolCall || options.experimentalApi === true;
    this.mcpConfigRead = false;
    this.onFatal = options.onFatal;
    this.onDiagnostic = options.onDiagnostic;
    this.child = null;
    this.nextRequestId = 1;
    this.pending = new Map();
    this.decoder = new StringDecoder("utf8");
    this.buffer = "";
    this.closed = false;
    this.closing = false;
    this.exited = false;
    this.exitPromise = Promise.resolve();
    this.closePromise = null;
    this.initialized = false;
    this.fatalError = null;
    /** @type {Promise<Record<string, { enabled: false }> | null> | null} 止める MCP サーバーの上書き（接続ごとに 1 回読む）。 */
    this.mcpOverrides = null;
    /** @type {Promise<string[] | null> | null} 今のモデルの serviceTiers（接続ごとに 1 回 model/list で読む・読めなければ null）。 */
    this.serviceTiers = null;
  }

  async start() {
    if (!this.child) {
      let child;
      try {
        child = this.spawnImpl(this.command, this.args, this.spawnOptions);
      } catch (error) {
        throw new Error("codex-session: failed to start App Server process.", { cause: error });
      }
      if (!child?.stdin || !child?.stdout || typeof child.stdin.write !== "function") {
        throw new Error("codex-session: App Server process is missing piped stdio.");
      }
      this.child = child;
      this.exitPromise = new Promise((resolve) => {
        child.once("exit", (code, signal) => {
          this.exited = true;
          resolve();
          if (!this.closing) this.fail(new Error(`codex-session: App Server process exited (${code ?? "null"}/${signal ?? "none"}).`));
        });
      });
      child.once("error", (error) => {
        if (!this.closing) this.fail(new Error("codex-session: App Server process error.", { cause: error }));
      });
      child.stdout.on("data", (chunk) => this.acceptChunk(chunk));
      child.stdin.once?.("error", (error) => {
        if (!this.closing) this.fail(new Error("codex-session: App Server stdin error.", { cause: error }));
      });
      child.stderr?.on?.("data", () => {
        // Drain stderr to prevent child backpressure. Response/prompt content is never retained.
      });
      child.stdout.once("error", (error) => {
        if (!this.closing) this.fail(new Error("codex-session: App Server stdout error.", { cause: error }));
      });
      child.stdout.once("end", () => {
        const tail = this.decoder.end();
        if (tail) this.buffer += tail;
        if (!this.closing) {
          this.fail(
            this.buffer.trim().length > 0
              ? protocolError("truncated JSONL at stdout end")
              : new Error("codex-session: App Server stdout ended unexpectedly.")
          );
        }
      });
    }
    if (this.initialized) return;
    await this.request("initialize", {
      clientInfo: { name: "ai-native-live2d-editor-soul", title: "AI Cohost Soul", version: "1" },
      capabilities: { experimentalApi: this.experimentalApi }
    });
    this.notify("initialized");
    this.initialized = true;
  }

  acceptChunk(chunk) {
    if (this.closed) return;
    this.buffer += this.decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    while (true) {
      const newline = this.buffer.indexOf("\n");
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline).replace(/\r$/, "");
      this.buffer = this.buffer.slice(newline + 1);
      if (line.trim().length === 0) continue;
      try {
        this.acceptLine(line);
      } catch (error) {
        this.fail(error instanceof Error ? error : protocolError("unknown parse error"));
        return;
      }
    }
  }

  acceptLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      throw protocolError(`invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      this.diagnose("non-object JSONL record");
      return;
    }
    if (Object.hasOwn(message, "id") && !Object.hasOwn(message, "method")) {
      const pending = this.pending.get(message.id);
      if (!pending) {
        this.diagnose(`unknown response id ${String(message.id)}`);
        return;
      }
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        const detail = typeof message.error.message === "string" ? message.error.message : "RPC error";
        pending.reject(new RpcRejected(`codex-session: App Server RPC failed — ${detail}`));
      } else if (Object.hasOwn(message, "result")) pending.resolve(message.result);
      else pending.reject(protocolError("response has neither result nor error"));
      return;
    }
    if (Object.hasOwn(message, "id") && typeof message.method === "string") {
      if (message.method === "item/tool/call" && this.onToolCall && !this.closing) {
        void this.onToolCall(message.params).then((result) => {
          if (!this.closed && !this.closing) this.write({ jsonrpc: "2.0", id: message.id, result });
        }).catch((error) => {
          if (!this.closed && !this.closing) this.fail(error);
        });
        return;
      }
      this.write({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Client does not support server requests." } });
      return;
    }
    if (typeof message.method !== "string" || Object.hasOwn(message, "id")) {
      const pending = Object.hasOwn(message, "id") ? this.pending.get(message.id) : null;
      if (pending) {
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.reject(protocolError("response has an invalid method field"));
      } else {
        this.diagnose("uncorrelated object without a usable method");
      }
      return;
    }
    this.onNotification(message);
  }

  diagnose(detail) {
    try { this.onDiagnostic?.(detail); } catch {}
  }

  request(method, params, timeoutMs = this.rpcTimeoutMs) {
    if (this.closed || this.closing) return Promise.reject(new Error("codex-session: App Server connection is closed."));
    const id = this.nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`codex-session: App Server RPC timed out (${method}).`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        this.fail(error instanceof Error ? error : new Error("codex-session: App Server write failed."));
        reject(error);
      }
    });
  }

  notify(method, params) {
    this.write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  write(message) {
    if (this.closed || !this.child?.stdin) throw new Error("codex-session: App Server connection is closed.");
    try {
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch (error) {
      const failure = new Error("codex-session: App Server stdin write failed.", { cause: error });
      this.fail(failure);
      throw failure;
    }
  }

  fail(error) {
    if (this.closed || this.closing) return;
    this.fatalError = error;
    this.onFatal(error);
  }

  close(reason = new Error("codex-session: App Server connection closed.")) {
    if (this.closePromise) return this.closePromise;
    this.closePromise = this.closeNow(reason);
    return this.closePromise;
  }

  async closeNow(reason) {
    this.closing = true;
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    this.pending.clear();
    if (!this.child || this.exited) return;
    try { this.child.kill("SIGTERM"); } catch {}
    await Promise.race([this.exitPromise, new Promise((resolve) => setTimeout(resolve, this.shutdownTimeoutMs))]);
    if (!this.exited) {
      try { this.child.kill("SIGKILL"); } catch {}
      await Promise.race([this.exitPromise, new Promise((resolve) => setTimeout(resolve, this.shutdownTimeoutMs))]);
      if (!this.exited) throw new Error("codex-session: App Server process could not be reaped.");
    }
  }
}

function turnIdFromNotification(message) {
  if (typeof message.params?.turnId === "string") return message.params.turnId;
  if (typeof message.params?.turn?.id === "string") return message.params.turn.id;
  return null;
}

/**
 * @param {object} [options]
 * @param {string} [options.systemPrompt]
 * @param {string} [options.model]
 * @param {string} [options.effort]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {boolean} [options.skipEnvGuard]
 * @param {(warning: string) => void} [options.onWarning]
 * @param {typeof defaultSpawn} [options.spawnImpl]
 * @param {string} [options.codexPath]
 * @param {string} [options.homeDir]
 * @param {string} [options.ledgerPath]
 * @param {number} [options.rpcTimeoutMs]
 * @param {import("./codex-session-memory.mjs").SessionShortTermMemory} [options.shortTermMemory] 会話する役だけに渡す。
 * @param {string} [options.reflectionRoleId] Fixed at conversation creation. Writers and tasks never opt in.
 * @param {string} [options.reflectionPersona] Role name and character, without the live skills.
 * @param {number} [options.reflectionIdleMs=300000] Inactivity timeout, independent of the final handoff timeout.
 * @param {number} [options.shortTermMemoryTimeoutMs=60000] 終了時の応答待ちと最終保存を合わせた上限。
 * @param {number} [options.disposeRpcTimeoutMs]
 * @param {number} [options.shutdownTimeoutMs]
 * @param {(rateLimits: any) => void} [options.onRateLimits]  App Server の `account/rateLimits/updated` 通知（使用率の
 *   差分・RateLimitSnapshot をそのまま渡す）。操縦席の残量ゲージがマージする（cockpit-glance-redesign.md §9.2）。
 * @param {number} [options.compactionWaitMs=60000]  圧縮の処理中に来た ask が待つ上限（超えたら待つのをやめて
 *   turn を始める・context-growth-2026-10.md §6）。
 * @param {number} [options.compactionTimeoutMs=300000]  圧縮の turn の完了を待つ上限（超えたら失敗として畳む）。
 * @param {string} [options.cwd]  役のセッションの作業フォルダ（絶対パス）。thread/start・turn/start に渡す。
 * @param {boolean} [options.exclusiveWorkdir] Restrict workspace writes to cwd, including on Windows.
 * @param {{ spec: { type: "function"; name: string; description: string; inputSchema: object }; run: (args: unknown) => Promise<{ success: boolean; contentItems: object[] }> }} [options.localTool]
 *   既定は使い捨ての一時フォルダ。指定したフォルダは dispose で消さない。
 * @param {"read-only" | "workspace-write"} [options.sandbox="read-only"]  thread/start の sandbox と turn/start の
 *   sandboxPolicy を揃えて指定する。approval は常に never。
 * @param {boolean} [options.finalAnswerOnly=false]  true なら replyText を phase=final_answer の agentMessage だけで
 *   組み立てる（無ければ最後の agentMessage）。ツールを使う turn の前置きを返事に混ぜないため。
 * @param {boolean} [options.ephemeral=false]  true なら使い捨て（thread/start の ephemeral・記録ファイルを作らない・
 *   掃除しない・台帳に載せない）。②書き出し役・④思い出し役が使う。
 * @param {(info: { model: string; serviceTiers: string[] | null }) => void} [options.onServiceTiers]  接続ごとに
 *   `model/list` で今のモデルの serviceTiers を読んだとき（ask に serviceTier を渡したときだけ読む）。読めなければ
 *   serviceTiers は null。操縦席の「このモデルは fast 非対応」の表示に使う。
 */
export function createCodexSession(options = {}) {
  const systemPrompt = `${options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT}`;
  const model = `${options.model ?? DEFAULT_MODEL}`;
  const effort = `${options.effort ?? DEFAULT_EFFORT}`;
  const sandbox = options.sandbox ?? "read-only";
  if (!SANDBOX_MODES.includes(sandbox)) {
    throw new TypeError(`codex-session: sandbox must be one of ${SANDBOX_MODES.join(", ")}.`);
  }
  if (options.cwd !== undefined && (typeof options.cwd !== "string" || !path.isAbsolute(options.cwd))) {
    throw new TypeError("codex-session: cwd must be an absolute path.");
  }
  if (options.exclusiveWorkdir && (sandbox !== "workspace-write" || !options.cwd)) {
    throw new TypeError("codex-session: exclusiveWorkdir requires a writable workspace and explicit cwd.");
  }
  const exclusiveWorkdir = options.exclusiveWorkdir ? options.cwd : undefined;
  const localTool = options.localTool;
  const localToolCalls = new Set();
  const finalAnswerOnly = options.finalAnswerOnly === true;
  const ephemeral = options.ephemeral === true;
  const reflectable = !!options.reflectionRoleId && model === "gpt-6.3-astra" &&
    !!options.shortTermMemory && !localTool && sandbox === "read-only";
  const { env: explicitEnv, codexPath: explicitCodexPath } = options;
  const env = explicitEnv ?? process.env;
  const filterRegisteredCore = process.platform === "win32" && explicitCodexPath == null && explicitEnv == null;
  const spawnImpl = options.spawnImpl ?? defaultSpawn;
  const homeDir = options.homeDir ?? os.homedir();
  const ledgerPath = options.ledgerPath ?? DEFAULT_LEDGER_PATH;
  const rpcTimeoutMs = options.rpcTimeoutMs ?? 15_000;
  const disposeRpcTimeoutMs = options.disposeRpcTimeoutMs ?? 300;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? 1_000;
  const codexPath = explicitCodexPath ?? resolveBundledCodexPath();

  if (!options.skipEnvGuard) {
    const { warnings } = assertSubscriptionAuthEnvOpenAI(env);
    for (const warning of warnings) options.onWarning?.(warning);
  }
  // 使い捨てのセッションは掃除しない。使い捨てでないものも、掃除はこのプロセスで 1 回だけ（生きている thread は残す）。
  if (!ephemeral) sweepCodexRollouts({ homeDir, ledgerPath });
  const workingDirectory = mkdtempSync(path.join(os.tmpdir(), "codex-app-server-session-"));
  // thread/turn の作業フォルダ。役の指定が無ければ使い捨ての一時フォルダ（今までどおり）。
  const threadCwd = options.cwd ?? workingDirectory;
  const threadIds = [];
  /** 記録ファイルを作った（ephemeral でない）thread。dispose で記録を消し、台帳から外す。 */
  const persistedThreadIds = [];
  const memory = options.shortTermMemory
    ? createSessionMemory(options.shortTermMemory, path.join(homeDir, ".codex", "sessions"), ephemeral)
    : null;
  const finalSave = Symbol("final-save");
  let closing = false;
  let handoffEnded = false;
  /** @type {ReturnType<typeof createReflectionTurn> | null} */
  let reflectionTurn = null;
  let disposePromise = null;
  let askDone = null;
  let disposed = false;
  let connection = null;
  let connectionGeneration = 0;
  let threadId = null;
  let threadModel = model;
  /** @type {boolean | null} */
  let threadEphemeral = null;
  let threadHasSuccessfulTurn = false;
  let resetPromise = Promise.resolve();
  let activeAsk = null;
  let askInProgress = false;
  // ask が圧縮の待ちを抜けて turn を始めた（〜終わる）間だけ true。圧縮の処理が人格の指示を差し込む前に見る。
  let askTurnActive = false;
  const compactionWaitMs = options.compactionWaitMs ?? 60_000;
  const compactionTimeoutMs = options.compactionTimeoutMs ?? 300_000;
  /**
   * 直近に成功した ask の tokenUsage（その thread のもの）。圧縮の判定（文脈の大きさ）に使う。
   * thread が替わったとき・圧縮が済んだとき（もう古い）は null に戻す。
   * @type {null | { threadId: string; tokenUsage: NonNullable<ReturnType<typeof normalizeTokenUsage>> }}
   */
  let lastContext = null;
  /**
   * 今の（または直近の）圧縮の turn。settled の後も、同じ turnId の遅れた通知を黙って捨てるために残す
   * （次の圧縮で置き換わる）。
   * @type {null | { generation: number; threadId: string; turnId: string | null; settled: boolean; usage: any; sawCompactionItem: boolean; resolve: () => void; reject: (error: Error) => void }}
   */
  let compaction = null;
  /** 圧縮の処理（compact/start〜人格の差し込み）が片付いたら resolve する。処理中でなければ null。 */
  let compactionProcess = null;
  /** 圧縮が済んだが ask の turn 中で差し込めなかった thread（次の turn の前に 1 回だけ差し込む）。 */
  let pendingPersonaThreadId = null;
  const diagnose = (detail) => {
    try { options.onWarning?.(`codex-session: ignored App Server message — ${detail}`); } catch {}
  };

  /** 圧縮の turn を畳む（成功 = error なし）。二重には畳まない。 */
  const settleCompaction = (error = null) => {
    const current = compaction;
    if (!current || current.settled) return;
    current.settled = true;
    if (error) current.reject(error);
    else current.resolve();
  };

  const invalidateConnection = (error, stale = connection) => {
    if (!stale) return resetPromise;
    if (connection === stale) {
      if (!handoffEnded) memory?.lost(threadId);
      connection = null;
      threadId = null;
      threadEphemeral = null;
      threadHasSuccessfulTurn = false;
      lastContext = null;
      pendingPersonaThreadId = null;
    }
    const reapPromise = stale.close(error);
    resetPromise = Promise.all([resetPromise, reapPromise]).then(() => undefined);
    // Keep the barrier rejected for the calling ask/dispose/next ask, while
    // registering an observer immediately so a delayed reap failure can never
    // become an unhandled rejection between protocol callbacks and await sites.
    resetPromise.catch(() => {});
    return resetPromise;
  };
  const rejectActive = (error) => {
    const active = activeAsk;
    if (!active || active.settled) return;
    active.settled = true;
    active.onTextDelta = null;
    active.onTextDone = null;
    active.reject(error);
  };
  const failTurn = (error) => {
    const active = activeAsk;
    if (active && threadId === active.threadId) {
      memory?.lost(threadId);
      threadId = null;
      threadEphemeral = null;
      threadHasSuccessfulTurn = false;
      lastContext = null;
      pendingPersonaThreadId = null;
    }
    rejectActive(error);
  };

  /**
   * 圧縮の turn の通知を受ける（ask の turn の外で来る turn / item 通知）。圧縮の thread・turn のものなら
   * 処理して true、そうでなければ false（従来の経路へ）。本文は持たない（contextCompaction item は id だけ）。
   */
  const routeCompactionNotification = (generation, message) => {
    const current = compaction;
    if (!current || current.generation !== generation) return false;
    if (message.params?.threadId !== current.threadId) return false;
    const method = message.method;
    const notificationTurnId = turnIdFromNotification(message);
    const active = activeAsk;
    const askOwnsThread = !!active && !active.settled && active.threadId === current.threadId;
    if (current.turnId === null) {
      // turn/start の応答に turn id があるが、thread/compact/start の応答は空（{}）なので、圧縮の turn は
      // 最初の turn/started で知る。ask の turn と取り違えないよう、ask がこの thread を使っていない間だけ。
      if (askOwnsThread) return false;
      if (method === "turn/started" && typeof notificationTurnId === "string") {
        current.turnId = notificationTurnId;
        return true;
      }
      if (current.settled) return false;
    } else if (notificationTurnId !== current.turnId) {
      return false;
    }
    if (current.settled) return true; // 畳んだ後の遅れた通知は黙って捨てる。
    if (method === "item/started" || method === "item/completed") {
      if (message.params?.item?.type === "contextCompaction") current.sawCompactionItem = true;
      return true;
    }
    if (method === "thread/tokenUsage/updated") {
      current.usage = normalizeTokenUsage(message.params?.tokenUsage);
      return true;
    }
    if (method === "error") {
      if (message.params?.willRetry === false) {
        settleCompaction(new Error(`codex-session: compaction failed — ${message.params?.error?.message ?? "error"}`));
      }
      return true;
    }
    if (method === "turn/completed") {
      const status = message.params?.turn?.status;
      if (status === "completed") settleCompaction();
      else settleCompaction(new Error(`codex-session: compaction failed — ${message.params?.turn?.error?.message ?? status ?? "unknown"}`));
      return true;
    }
    // thread/compacted（非推奨の完了通知）・turn/started の重複・その他の turn 内通知は数えるだけで捨てる。
    return true;
  };

  const dispatchNotification = (generation, message) => {
    const active = activeAsk;
    const method = message.method;
    // 使用率の差分は turn に属さない（いつ来てもよい）。本文を含まない数値だけの通知なので、そのまま渡す。
    if (method === "account/rateLimits/updated") {
      try { options.onRateLimits?.(message.params?.rateLimits ?? null); } catch {}
      return;
    }
    if (reflectionTurn && generation === connectionGeneration) {
      reflectionTurn.notify(message);
      return;
    }
    if (routeCompactionNotification(generation, message)) return;
    if (QUIET_TOOL_NOTIFICATIONS.has(method)) {
      if (active && active.generation === generation && active.threadId === message.params?.threadId) active.produced = true;
      return;
    }
    if (localTool && QUIET_LOCAL_TOOL_NOTIFICATIONS.has(method)) return;
    // turn/start の serviceTier 等で thread の設定が変わった知らせ。魂は送った値を自分で持つので黙って受ける。
    if (method === "thread/settings/updated") return;
    const turnScoped = method === "turn/started" || method === "turn/completed" || method === "item/started" ||
      method === "item/completed" || method === "item/agentMessage/delta" ||
      method === "thread/tokenUsage/updated" || method === "error";
    if (!turnScoped) {
      diagnose(`unsupported notification ${method}`);
      return;
    }
    if (!active || active.settled || active.generation !== generation) {
      diagnose(`stale notification ${method}`);
      return;
    }
    if (active.turnId === null) {
      active.queued.push(message);
      return;
    }
    const notificationTurnId = turnIdFromNotification(message);
    if (notificationTurnId !== active.turnId || message.params?.threadId !== active.threadId) {
      const matchesThread = message.params?.threadId === active.threadId;
      const matchesTurn = notificationTurnId === active.turnId;
      if (matchesThread || matchesTurn) failTurn(protocolError(`${method} is missing required current thread/turn correlation`));
      else diagnose(`unowned notification ${method}`);
      return;
    }
    try {
      // 本文・ツール・未知の副作用が始まってからは、復元後の turn を再送しない。
      if ((method === "item/started" || method === "item/completed") &&
          !["userMessage", "reasoning"].includes(message.params?.item?.type)) active.produced = true;
      if (method === "item/started") {
        const item = message.params?.item;
        if (item?.type !== "agentMessage") return;
        if (typeof item.id !== "string") throw protocolError("agent item/started is missing item identity");
        if (active.items.has(item.id)) throw protocolError("duplicate agent item start");
        active.items.set(item.id, { deltaText: "", finalText: null, completed: false, phase: null });
        active.itemOrder.push(item.id);
        return;
      }
      if (method === "item/agentMessage/delta") {
        const { itemId, delta } = message.params ?? {};
        if (typeof itemId !== "string" || typeof delta !== "string") throw protocolError("agent delta is missing itemId/delta");
        const item = active.items.get(itemId);
        if (!item || item.completed) throw protocolError("agent delta is outside its item lifetime");
        item.deltaText += delta;
        active.deltaText += delta;
        if (active.ttftMs === null) active.ttftMs = performance.now() - active.startedAt;
        active.onTextDelta?.(delta, { itemId, threadId: active.threadId, turnId: active.turnId, elapsedMs: performance.now() - active.startedAt });
        return;
      }
      if (method === "item/completed") {
        const item = message.params?.item;
        if (item?.type !== "agentMessage") return;
        if (typeof item.id !== "string") throw protocolError("agent item/completed is missing item identity");
        if (typeof item.text !== "string") throw protocolError("agent item is missing final text");
        const state = active.items.get(item.id);
        if (!state || state.completed) throw protocolError("agent item completed outside its lifetime");
        state.completed = true;
        state.finalText = item.text;
        state.phase = typeof item.phase === "string" ? item.phase : null;
        if (state.deltaText !== item.text) throw turnError("agent delta accumulation does not match the completed item");
        // 本文が揃った（delta の累積 = item の text）。前置き（commentary）でなければ、締めの合図を出す。
        if (state.phase !== "commentary" && typeof active.onTextDone === "function") {
          const meta = { itemId: item.id, phase: state.phase, threadId: active.threadId, turnId: active.turnId, elapsedMs: performance.now() - active.startedAt };
          try { active.onTextDone(meta); } catch {}
        }
        return;
      }
      if (method === "thread/tokenUsage/updated") {
        active.usage = normalizeUsage(message.params?.tokenUsage);
        active.tokenUsage = normalizeTokenUsage(message.params?.tokenUsage);
        return;
      }
      if (method === "error") {
        const params = message.params;
        if (!params?.error || typeof params.error.message !== "string" || typeof params.willRetry !== "boolean") {
          throw protocolError("error notification has an invalid shape");
        }
        if (!params.willRetry) {
          active.rejected = true;
          throw turnError(params.error.message);
        }
        return;
      }
      if (method === "turn/completed") {
        const status = message.params?.turn?.status;
        if (typeof status !== "string") throw protocolError("turn/completed is missing status");
        if (status === "failed") {
          const items = message.params.turn.items;
          active.rejected = items == null || (Array.isArray(items) && items.every((item) => ["userMessage", "reasoning"].includes(item?.type)));
        }
        if (status === "interrupted") throw new TurnInterruptedError();
        if (status !== "completed") throw turnError(message.params?.turn?.error?.message ?? status);
        if (active.itemOrder.length === 0) throw turnError("completed turn has no agent message");
        const completedItems = active.itemOrder.map((id) => active.items.get(id)).map((item) => {
          if (!item?.completed || typeof item.finalText !== "string") throw turnError("completed turn has an incomplete agent item");
          return item;
        });
        const allText = completedItems.map((item) => item.finalText).join("");
        if (active.deltaText !== allText) throw turnError("agent delta accumulation does not match final reply");
        let replyText = allText;
        if (finalAnswerOnly) {
          // 前置き（commentary）を落とす。phase を出さない頭では最後の agentMessage を答えとみなす。
          const finals = completedItems.filter((item) => item.phase === "final_answer");
          replyText = finals.length > 0
            ? finals.map((item) => item.finalText).join("")
            : completedItems[completedItems.length - 1].finalText;
        }
        active.settled = true;
        active.onTextDelta = null;
        active.onTextDone = null;
        active.resolve({ replyText, usage: active.usage, tokenUsage: active.tokenUsage, ttftMs: active.ttftMs });
      }
    } catch (error) {
      failTurn(error instanceof Error ? error : turnError("unknown notification failure"));
    }
  };

  const ensureConnection = async () => {
    await resetPromise;
    if (disposed) throw new Error("codex-session already disposed.");
    if (!connection) {
      const generation = ++connectionGeneration;
      let childEnv = env;
      if (filterRegisteredCore) {
        // The npm executable is unpackaged. Keep FAMILY for sandbox service discovery.
        childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== "CODEX_WINDOWS_REGISTERED_CORE"));
      }
      const fresh = new AppServerConnection({
        experimentalApi: reflectable,
        spawnImpl,
        command: codexPath,
        args: [...APP_SERVER_ARGS],
        spawnOptions: { cwd: workingDirectory, env: childEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
        rpcTimeoutMs,
        shutdownTimeoutMs,
        onNotification: (message) => dispatchNotification(generation, message),
        onToolCall: localTool ? async (params) => {
          const active = activeAsk;
          if (!active || active.settled || disposed || active.generation !== generation ||
              params?.threadId !== active.threadId || !active.turnId || params?.turnId !== active.turnId ||
              params?.tool !== localTool.spec.name || params?.namespace != null) {
            return { success: false, contentItems: [{ type: "inputText", text: "Tool unavailable for this turn." }] };
          }
          active.produced = true;
          const call = Promise.resolve().then(() => localTool.run(params.arguments));
          localToolCalls.add(call);
          try {
            return await call;
          } catch {
            return { success: false, contentItems: [{ type: "inputText", text: "Material tool failed." }] };
          } finally {
            localToolCalls.delete(call);
          }
        } : undefined,
        onDiagnostic: diagnose,
        onFatal: (error) => {
          if (connection === fresh) reflectionTurn?.disconnected();
          invalidateConnection(error, fresh);
          rejectActive(error);
          if (compaction && compaction.generation === generation) settleCompaction(error);
        }
      });
      connection = fresh;
    }
    const current = connection;
    try {
      await current.start();
      return { connection: current, generation: connectionGeneration };
    } catch (error) {
      if (!current.child || current.fatalError) await invalidateConnection(error instanceof Error ? error : protocolError("connection start failed"), current);
      throw error;
    }
  };

  /**
   * ユーザー設定の `[mcp_servers]` を止める上書き（接続ごとに 1 回だけ `config/read` で名前を読む）。
   * 読めなければ警告して null（会話は止めない）。
   * @param {AppServerConnection} live
   * @returns {Promise<Record<string, { enabled: false }> | null>}
   */
  const mcpOverridesFor = (live) => {
    if (!live.mcpOverrides) {
      live.mcpOverrides = live.request("config/read", { includeLayers: false, cwd: threadCwd }).then(
        (result) => {
          const config = result?.config;
          live.mcpConfigRead = !!config && typeof config === "object" && !Array.isArray(config) &&
            (config.mcp_servers == null || (typeof config.mcp_servers === "object" && !Array.isArray(config.mcp_servers)));
          return mcpServerDisableOverrides(result);
        },
        () => {
          if (localTool) throw new Error("codex-session: could not isolate the task from user MCP servers.");
          if (live.closed || live.closing) return null; // 接続ごと落ちた。thread/start 側の失敗に任せる。
          try { options.onWarning?.(MCP_CONFIG_READ_FAILED_WARNING); } catch {}
          return null;
        }
      );
    }
    return live.mcpOverrides;
  };

  /**
   * 今のモデルの serviceTiers（接続ごとに 1 回だけ `model/list` で読む）。読めなければ警告して null。
   * 読んだら onServiceTiers で知らせる（本文なし・モデル名と段の id だけ）。
   * @param {AppServerConnection} live
   * @returns {Promise<string[] | null>}
   */
  const serviceTiersFor = (live) => {
    if (!live.serviceTiers) {
      live.serviceTiers = (async () => {
        let cursor = null;
        for (let page = 0; page < MODEL_LIST_MAX_PAGES; page += 1) {
          const result = await live.request("model/list", { includeHidden: true, ...(cursor ? { cursor } : {}) });
          const found = serviceTiersFromModelList(result, model);
          if (found !== undefined) return found;
          cursor = typeof result?.nextCursor === "string" && result.nextCursor.length > 0 ? result.nextCursor : null;
          if (!cursor) break;
        }
        return []; // 一覧に無いモデルは段を持たないとみなす（priority を送らない）。
      })().then(
        (tiers) => tiers,
        () => {
          if (live.closed || live.closing) return null;
          try { options.onWarning?.(MODEL_LIST_FAILED_WARNING); } catch {}
          return null;
        }
      ).then((tiers) => {
        if (!live.closed && !live.closing) {
          try { options.onServiceTiers?.({ model, serviceTiers: tiers ? [...tiers] : null }); } catch {}
        }
        return tiers;
      });
    }
    return live.serviceTiers;
  };

  /**
   * ask の serviceTier（要求）→ turn/start に実際に送る段。"priority" はモデルが持つときだけ（無い・読めなければ
   * "default"）。要求が無ければ null（送らない）。
   * @param {AppServerConnection} live
   * @param {string | null} requested
   * @returns {Promise<string | null>}
   */
  const resolveServiceTier = async (live, requested) => {
    if (requested == null) return null;
    if (requested === "default") {
      void serviceTiersFor(live); // 対応の有無は画面の表示のために読んでおく（待たない）。
      return "default";
    }
    const tiers = await serviceTiersFor(live);
    return Array.isArray(tiers) && tiers.includes(requested) ? requested : "default";
  };

  /** @param {{ prefetchServiceTiers?: boolean }} [ensureOptions] */
  const ensureThread = async (ensureOptions = {}) => {
    if (connection && threadId) {
      return { connection, threadId, generation: connectionGeneration, model: threadModel, ephemeral: threadEphemeral };
    }
    const ready = await ensureConnection();
    // 段の一覧は thread/start の準備（config/read）と並べて読み始める（最初の ask で待ちを重ねない）。
    if (ensureOptions.prefetchServiceTiers) void serviceTiersFor(ready.connection);
    try {
      const mcpOverrides = await mcpOverridesFor(ready.connection);
      const result = await ready.connection.request("thread/start", {
        model, cwd: threadCwd, approvalPolicy: "never", sandbox,
        ...(ephemeral ? { ephemeral: true } : {}),
        ...(localTool ? { dynamicTools: [localTool.spec] } : {}),
        config: {
          forced_login_method: "chatgpt", web_search: "disabled",
          ...(exclusiveWorkdir ? { sandbox_workspace_write: {
            writable_roots: [exclusiveWorkdir], network_access: false, exclude_tmpdir_env_var: true, exclude_slash_tmp: true
          } } : {}),
          ...(mcpOverrides ? { mcp_servers: mcpOverrides } : {})
        }
      });
      const id = result?.thread?.id;
      if (typeof id !== "string" || id.length === 0) throw protocolError("thread/start response is missing thread.id");
      threadId = id;
      threadModel = typeof result?.model === "string" ? result.model : model;
      threadEphemeral = typeof result?.thread?.ephemeral === "boolean" ? result.thread.ephemeral : null;
      threadHasSuccessfulTurn = false;
      lastContext = null;
      pendingPersonaThreadId = null;
      if (!threadIds.includes(id)) {
        threadIds.push(id);
        // 使い捨て（応答の thread も ephemeral）なら記録ファイルは無い。台帳に載せず、掃除の対象にもしない。
        if (!(ephemeral && threadEphemeral === true)) {
          persistedThreadIds.push(id);
          liveThreadIds.add(id);
          appendLedger(ledgerPath, id);
        }
      }
      if (memory && !await memory.start(result.thread, ready.connection.request.bind(ready.connection))) {
        // 注入要求の失敗後には、部分的に復元された可能性のある thread を使わない。
        if (threadId === id) threadId = null;
        return ensureThread(ensureOptions);
      }
      return { connection: ready.connection, threadId: id, generation: ready.generation, model: threadModel, ephemeral: threadEphemeral };
    } catch (error) { throw error; }
  };

  /** getContextUsage の実体（compact からも呼ぶので this に頼らない）。 */
  const readContextUsage = () => {
    const context = lastContext;
    if (disposed || !context || !connection || threadId !== context.threadId) return null;
    return {
      conversationKey: context.threadId,
      lastInputTokens: context.tokenUsage.last?.inputTokens ?? null,
      lastCachedInputTokens: context.tokenUsage.last?.cachedInputTokens ?? null,
      totalInputTokens: context.tokenUsage.total?.inputTokens ?? null,
      modelContextWindow: context.tokenUsage.modelContextWindow
    };
  };

  const session = {
    /** Start and initialize the bundled App Server (and read the MCP server list) without creating a thread or turn. */
    async initialize() {
      if (closing || disposed) throw new Error("codex-session already disposed.");
      const ready = await ensureConnection();
      // MCP を止める上書きも先に読んでおく（最初の ask で待たない）。
      await mcpOverridesFor(ready.connection);
    },

    /**
     * Existing one-argument callers remain valid. Wave 2 can opt into the
     * ordered append-only stream through the additive second argument.
     * @param {string | Array<any>} content
     * @param {{onTextDelta?: (delta: string, meta: {itemId:string;threadId:string;turnId:string;elapsedMs:number}) => void; onTextDone?: (meta: {itemId:string;phase:string|null;threadId:string;turnId:string;elapsedMs:number}) => void; serviceTier?: "default" | "priority" | null; onTurnStarted?: (meta: {threadId:string;turnId:string;serviceTier:string|null;audioInput?:DirectAudioInput;audioInputs?:DirectAudioSourceInput[]}) => void; audioSources?: readonly DirectAudioSource[]; audioClips?: readonly DirectAudioClip[]; isAudioInputCurrent?: () => boolean; visionInput?: VisionInputGuard}} [askOptions]
     *   onTextDone: commentary でない agentMessage の本文が揃った（item/completed）ときに呼ぶ（本文は渡さない）。
     *   serviceTier: turn/start の serviceTier（この turn 以降の速さの段）。"priority" はモデルが持つときだけ送り、
     *   持たなければ "default" を送る。省略（null）なら送らない（今までどおり）。
     *   onTurnStarted: turn/start の応答の直後に、実際に送った段（送っていなければ null）を渡す。
     *   audioSources: 音源ごとに検査・準備し、audioInputs で音源別の受理結果を返す。
     *   audioClips: テキスト・画像に続けて各ラベルと PCM16 WAV を配列順で渡す。
     *   App Server が thread.ephemeral === true と応答したスレッドだけに音声を送る。
     *   空でないときは audioInput を通知と成功結果に付ける。sent は turn/start の受理を示す。
     *   isAudioInputCurrent: turn/start の直前に呼ぶ。true 以外または例外で音声を省く。
     */
    async ask(content, askOptions = {}) {
      if (disposed || closing) throw new Error("codex-session already disposed.");
      if (askInProgress) throw new Error("codex-session: concurrent ask is not supported.");
      const requestedServiceTier = askOptions?.serviceTier ?? null;
      if (requestedServiceTier !== null && !SERVICE_TIERS.includes(requestedServiceTier)) {
        throw new TypeError(`codex-session: serviceTier must be one of ${SERVICE_TIERS.join(", ")}.`);
      }
      askInProgress = true;
      /** @type {(value?: unknown) => void} */
      let finishAsk = () => {};
      if (memory) askDone = new Promise((resolve) => { finishAsk = resolve; });
      const onTextDelta = typeof askOptions?.onTextDelta === "function" ? askOptions.onTextDelta : null;
      const onTextDone = typeof askOptions?.onTextDone === "function" ? askOptions.onTextDone : null;
      const onTurnStarted = typeof askOptions?.onTurnStarted === "function" ? askOptions.onTurnStarted : null;
      const tempFiles = [];
      let audioDelivery;
      try {
        const screenFrames = [];
        const screenCount = askOptions.visionInput?.onAccepted ? askOptions.visionInput.frameCount : 0;
        const snapshotted = snapshotInput(content, workingDirectory, tempFiles, screenFrames, screenCount);
        const startedAt = performance.now();
        audioDelivery = createCodexAudioDelivery(askOptions ?? {}, supportsDirectAudioForCodexModel(model), workingDirectory);
        // 圧縮の処理中なら終わるまで待つ（上限 compactionWaitMs。超えたら待つのをやめて turn を始める）。
        if (compactionProcess) {
          let waitTimer;
          await Promise.race([
            compactionProcess,
            new Promise((resolve) => { waitTimer = setTimeout(resolve, compactionWaitMs); })
          ]);
          clearTimeout(waitTimer);
          if (disposed) throw new Error("codex-session disposed during compaction wait.");
        }
        askTurnActive = true;
        let reportedStart = false;
        const sendTurn = async (retry) => {
          const ready = await ensureThread({ prefetchServiceTiers: requestedServiceTier !== null });
          const serviceTier = await resolveServiceTier(ready.connection, requestedServiceTier);
          // 圧縮は済んだが（待ちきれずに turn を始めた等で）人格の指示をまだ差し込めていない thread なら、
          // この turn の前に 1 回だけ差し込む。失敗しても ask は続ける（差し込みは保険）。
          if (pendingPersonaThreadId !== null) {
            const pending = pendingPersonaThreadId;
            pendingPersonaThreadId = null;
            if (pending === ready.threadId && threadHasSuccessfulTurn) {
              try {
                await ready.connection.request("thread/inject_items", { threadId: pending, items: [personaInjectItem(systemPrompt)] });
              } catch {
                diagnose("deferred persona injection failed");
              }
            }
          }
          if (disposed) throw new Error("codex-session disposed before turn.");
          const prompt = threadHasSuccessfulTurn ? null : (memory?.firstPrompt(systemPrompt) ?? systemPrompt);
          const restoring = memory?.restoring(ready.threadId);
          const preparedAudio = audioDelivery.stage(supportsDirectAudioForCodexModel(ready.model), ready.ephemeral);
          const vision = askOptions.visionInput;
          const { input: currentInput, included: includeScreen } = prepareVisionInput(snapshotted, vision);
          const input = prompt === null ? [...currentInput] : withSystemPrompt(currentInput, prompt);
          input.push(...preparedAudio);
          if (disposed) throw new Error("codex-session disposed before turn.");
          let terminalResolve;
          let terminalReject;
          const terminal = new Promise((resolve, reject) => { terminalResolve = resolve; terminalReject = reject; });
          // A disconnect or dispose can reject the turn while the start RPC is still pending.
          terminal.catch(() => {});
          const active = {
            generation: ready.generation, threadId: ready.threadId, turnId: null, queued: [], items: new Map(), itemOrder: [],
            deltaText: "", usage: null, tokenUsage: null, ttftMs: null, startedAt, onTextDelta, onTextDone, settled: false,
            rejected: false, produced: false,
            resolve: terminalResolve, reject: terminalReject
          };
          activeAsk = active;
          let startResult;
          try {
            const starting = ready.connection.request("turn/start", {
              threadId: ready.threadId, input, model, effort, cwd: threadCwd, approvalPolicy: "never",
              sandboxPolicy: turnSandboxPolicy(sandbox, exclusiveWorkdir),
              ...(reflectable ? { environments: [] } : {}),
              ...(serviceTier ? { serviceTier } : {})
            });
            try {
              if (!retry) vision?.onDispatch(includeScreen, true);
              else vision?.onMemoryDispatched?.();
            } catch {}
            startResult = await starting;
          } catch (error) {
            active.rejected = error instanceof RpcRejected && active.queued.length === 0;
            failTurn(error instanceof Error ? error : turnError("turn/start failed"));
          }
          if (!active.settled) {
            const startedTurnId = startResult?.turn?.id;
            if (typeof startedTurnId !== "string" || startedTurnId.length === 0) failTurn(protocolError("turn/start response is missing turn.id"));
            else {
              active.turnId = startedTurnId;
              if (!reportedStart) {
                reportedStart = true;
                // A rejected RPC can retry with a stale screen. Only the accepted attempt counts.
                try { vision?.onMemoryAccepted?.(); } catch {}
                if (includeScreen && screenCount > 0 && screenFrames.length === screenCount) {
                  try { vision?.onAccepted?.(screenFrames); } catch {}
                }
                try {
                  onTurnStarted?.({ threadId: ready.threadId, turnId: startedTurnId, serviceTier,
                    ...audioDelivery.report() });
                } catch {}
              }
              for (const message of active.queued.splice(0)) {
                dispatchNotification(ready.generation, message);
                if (active.settled) break;
              }
            }
          }
          let result;
          try {
            result = await terminal;
          } catch (error) {
            if (!restoring || error instanceof TurnInterruptedError) throw error;
            // 受理の成否が曖昧な通信断・出力開始後・音声を送った turn の再送は禁止。
            if (!retry && !closing && active.rejected && !active.produced && !preparedAudio.length) {
              activeAsk = null;
              return sendTurn(true);
            }
            throw turnError("first turn after memory restoration failed");
          }
          if (threadId === ready.threadId) {
            threadHasSuccessfulTurn = true;
            memory?.accepted(ready.threadId, input, prompt);
          }
          if (result.tokenUsage && threadId === ready.threadId) lastContext = { threadId: ready.threadId, tokenUsage: result.tokenUsage };
          return { ...result, elapsedMs: performance.now() - startedAt, serviceTier, ...audioDelivery.report() };
        };
        return await sendTurn(false);
      } catch (error) {
        await resetPromise;
        throw error;
      } finally {
        activeAsk = null;
        askInProgress = false;
        finishAsk();
        askDone = null;
        askTurnActive = false;
        audioDelivery?.cleanup();
        removeTempFiles(tempFiles);
      }
    },

    /**
     * Codex の使用率を読む（`account/rateLimits/read`・reset credit の詳細は省いて速く読む）。App Server が
     * 起動・初期化済みのときだけ読み、まだ起動していなければ null（読むためだけに起こさない）。
     * 返り値は GetAccountRateLimitsResponse そのまま（正規化は呼び出し側）。失敗は throw。
     * @returns {Promise<any | null>}
     */
    async readRateLimits() {
      if (disposed) return null;
      const live = connection;
      if (!live || !live.initialized || live.closed || live.closing) return null;
      return live.request("account/rateLimits/read", { excludeResetCreditDetails: true });
    },

    /**
     * 今の会話（App Server の thread）の識別子。次の ask が新しい thread で始まる（まだ無い・turn の失敗や
     * 接続の作り直しで捨てた）なら null。発火側はこれが前回の ask の後と同じかどうかで「会話の世代」が
     * 変わったかを知る（同じなら前回から増えた分だけ渡す・context-growth-2026-10.md §6）。
     * @returns {string | null}
     */
    conversationKey() {
      if (disposed || !connection || !threadId) return null;
      return threadId;
    },

    /**
     * 直近に成功した ask の文脈の大きさ（今の thread のもの・圧縮の判定用）。無い・古い（thread が替わった・
     * 圧縮が済んだ）なら null。数値だけ。
     * @returns {{ conversationKey: string; lastInputTokens: number | null; lastCachedInputTokens: number | null; totalInputTokens: number | null; modelContextWindow: number | null } | null}
     */
    getContextUsage() {
      return readContextUsage();
    },

    /** 圧縮の処理（compact/start〜人格の差し込み）の最中か。 */
    isCompacting() {
      return compactionProcess !== null;
    },

    /**
     * 今の thread を手動で圧縮する（`thread/compact/start`）。圧縮の turn の完了（turn/completed）を待ち、
     * 済んだら最初の turn と同じ人格の指示を `thread/inject_items` で 1 回だけ差し込み直す（普段の ask には
     * 出さない・この処理の中に閉じる）。ask の最中・会話がまだ無い・圧縮の最中は何もしない。
     * throw しない（結果を返す）。本文は返さない（数値と理由だけ）。
     * @returns {Promise<{ compacted: boolean; reason?: string; message?: string; durationMs?: number; personaInjected?: boolean; personaDeferred?: boolean; before?: any; compactionUsage?: any }>}
     */
    async compact(mode = null) {
      if (disposed || (closing && mode !== finalSave)) return { compacted: false, reason: "disposed" };
      if (askInProgress) return { compacted: false, reason: "busy" };
      if (compactionProcess) return { compacted: false, reason: "in-progress" };
      const live = connection;
      const targetThreadId = threadId;
      if (!live || !targetThreadId || !threadHasSuccessfulTurn) return { compacted: false, reason: "no-conversation" };
      const before = readContextUsage();
      const saving = memory?.begin(targetThreadId, mode === finalSave ? "final" : "checkpoint");
      const startedAt = performance.now();
      /** @type {(value?: unknown) => void} */
      let finishProcess = () => {};
      compactionProcess = new Promise((resolve) => { finishProcess = resolve; });
      /** @type {any} */
      let current = null;
      let timeoutTimer;
      try {
        const turnDone = new Promise((resolve, reject) => {
          current = {
            generation: connectionGeneration, threadId: targetThreadId, turnId: null, settled: false,
            usage: null, sawCompactionItem: false, resolve, reject
          };
          compaction = current;
        });
        turnDone.catch(() => {});
        timeoutTimer = setTimeout(
          () => { if (compaction === current) settleCompaction(new Error("codex-session: compaction timed out.")); },
          compactionTimeoutMs
        );
        try {
          // 応答は空（{}）。完了は turn の通知で知る。応答が完了まで返らない版でも切らないよう上限は圧縮と同じ。
          await live.request("thread/compact/start", { threadId: targetThreadId }, compactionTimeoutMs);
        } catch (error) {
          if (compaction === current) settleCompaction(error instanceof Error ? error : new Error("thread/compact/start failed"));
        }
        await turnDone;
        // 圧縮前の文脈の大きさはもう古い（次の ask の usage で測り直す）。
        if (lastContext && lastContext.threadId === targetThreadId) lastContext = null;
        let personaInjected = false;
        let personaDeferred = false;
        if (!disposed && !closing && connection === live && threadId === targetThreadId) {
          if (askTurnActive) {
            // 待ちきれずに ask の turn が始まっている。差し込みはその次の turn の前に回す。
            pendingPersonaThreadId = targetThreadId;
            personaDeferred = true;
          } else {
            try {
              await live.request("thread/inject_items", { threadId: targetThreadId, items: [personaInjectItem(systemPrompt)] });
              personaInjected = true;
            } catch {
              // 差し込みに失敗したら、次の turn の前にもう一度だけ試す。
              pendingPersonaThreadId = targetThreadId;
              personaDeferred = true;
            }
          }
        }
        if (saving) await memory.capture(saving, current?.turnId);
        return {
          compacted: true,
          durationMs: performance.now() - startedAt,
          personaInjected,
          personaDeferred,
          before,
          compactionUsage: current?.usage ?? null
        };
      } catch (error) {
        if (saving) await memory.capture(saving, null);
        return {
          compacted: false,
          reason: "failed",
          message: memory ? "codex-session: compaction failed" : error instanceof Error ? error.message : String(error),
          durationMs: performance.now() - startedAt,
          before
        };
      } finally {
        clearTimeout(timeoutTimer);
        compactionProcess = null;
        finishProcess();
      }
    },

    threadIds,

    /** @param {import("./codex-reflection.mjs").VenueReflection} reflection */
    closeVenue(reflection) {
      return beginClose(reflection);
    },

    dispose() {
      return beginClose();
    }
  };

  /** Publish the shared promise before a progress callback can request shutdown again.
   * @param {import("./codex-reflection.mjs").VenueReflection} [reflection] */
  function beginClose(reflection) {
    if (disposePromise) return disposePromise;
    closing = true;
    const done = Promise.withResolvers();
    disposePromise = done.promise;
    closeSession(reflection).then(done.resolve, done.reject);
    return disposePromise;
  }

  /** @param {import("./codex-reflection.mjs").VenueReflection} reflection
   * @returns {Promise<import("./codex-reflection.mjs").ReflectionResult>} */
  async function reflect(reflection) {
    if (!reflectable || threadModel !== model) return { status: "skipped", reason: "unsupported" };
    if (askInProgress || compactionProcess) return { status: "failed", reason: "busy" };
    if (!connection || !threadId || !threadHasSuccessfulTurn) return { status: "skipped", reason: "no-conversation" };
    const live = connection;
    const id = threadId;
    if (!live.mcpConfigRead) return { status: "failed", reason: "config" };
    try { reflection.onStage?.("reflection"); } catch {}
    const room = await reflection.prepareRoom();
    if (room.roleId !== options.reflectionRoleId || !path.isAbsolute(room.root)) return { status: "failed", reason: "workspace" };
    if (live !== connection || id !== threadId || live.closed) return { status: "failed", reason: "disconnected" };
    const turn = createReflectionTurn({
      threadId: id, idleMs: options.reflectionIdleMs ?? 300_000, normalizeUsage: normalizeTokenUsage
    });
    reflectionTurn = turn;
    try {
      const result = await turn.wait(live.request("turn/start", {
        threadId: id, model, effort: "medium", cwd: room.root, approvalPolicy: "never",
        input: [{ type: "text", text: reflectionPrompt(options.reflectionPersona ?? systemPrompt) }],
        environments: [{ environmentId: "local", cwd: room.root }],
        sandboxPolicy: turnSandboxPolicy("workspace-write", room.root)
      }));
      if (result.reason === "idle" && turn.turnId) {
        try { await live.request("turn/interrupt", { threadId: id, turnId: turn.turnId }, disposeRpcTimeoutMs); } catch {}
      }
      return result;
    } finally {
      reflectionTurn = null;
    }
  }

  /** @param {import("./codex-reflection.mjs").VenueReflection} [reflection] */
  async function closeSession(reflection) {
    if (reflection) { try { reflection.onStage?.("handoff"); } catch {} }
    if (memory) {
      // 既に始まった応答・圧縮には終了の機会を与え、同じ場の新たな ask は受けない。
      memory.prepareClose(askInProgress);
      let timer;
      const finish = async () => {
        await askDone;
        await compactionProcess;
        if (!disposed) await memory.finalize(() => session.compact(finalSave));
      };
      try {
        await Promise.race([
          finish(),
          new Promise((resolve) => {
            timer = setTimeout(() => {
              memory.timeout();
              resolve(undefined);
            }, options.shortTermMemoryTimeoutMs ?? 60_000);
          })
        ]);
      } catch {
        memory.timeout();
      } finally {
        clearTimeout(timer);
      }
    }
    handoffEnded = true;
    /** @type {import("./codex-reflection.mjs").ReflectionResult | undefined} */
    let reflectionResult;
    if (reflection) {
      try { reflectionResult = await reflect(reflection); }
      catch { reflectionResult = { status: "failed", reason: "workspace" }; }
    }
    disposed = true;
    const live = connection;
    const liveThreadId = threadId;
    const active = activeAsk;
    if (active) rejectActive(new Error("codex-session disposed during turn."));
    await Promise.allSettled(localToolCalls);
    if (live && active?.turnId) {
      try { await live.request("turn/interrupt", { threadId: active.threadId, turnId: active.turnId }, disposeRpcTimeoutMs); } catch {}
    }
    // 圧縮の最中なら畳む（待っている compact() を失敗で返す）。turn が分かっていれば止めてもらう（best effort）。
    const pendingCompaction = compaction && !compaction.settled ? compaction : null;
    if (pendingCompaction) {
      settleCompaction(new Error("codex-session disposed during compaction."));
      if (live && pendingCompaction.turnId) {
        try { await live.request("turn/interrupt", { threadId: pendingCompaction.threadId, turnId: pendingCompaction.turnId }, disposeRpcTimeoutMs); } catch {}
      }
    }
    // 使い捨ての thread は記録が無く、thread/delete は「not persisted」で失敗するので呼ばない。
    if (live && liveThreadId && persistedThreadIds.includes(liveThreadId)) {
      try { await live.request("thread/delete", { threadId: liveThreadId }, disposeRpcTimeoutMs); } catch {
        // 0.144.5 may fail with the observed agent_jobs DB error. Do not mutate its DB.
      }
    }
    connection = null;
    threadId = null;
    threadEphemeral = null;
    let disposeError = null;
    try {
      if (live) await live.close(new Error("codex-session disposed."));
      await resetPromise;
    } catch (error) {
      disposeError = error;
    } finally {
      for (const id of persistedThreadIds) {
        deleteRolloutForThreadId(homeDir, id);
        liveThreadIds.delete(id);
      }
      if (persistedThreadIds.length > 0) removeFromLedger(ledgerPath, persistedThreadIds);
      try { rmSync(workingDirectory, { recursive: true, force: true }); } catch {}
    }
    if (disposeError) throw disposeError;
    return reflectionResult;
  }
  return session;
}
