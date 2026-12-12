// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  earsStatusView,
  healthStatusView,
  mergeHealth,
  voiceOutputLabel,
  BRAIN_LABELS,
  brainLabel,
  brainCredentialHealthLabel,
  STT_ENGINE_LABELS,
  whisperHealthVisible,
  sttStatusView,
  TTS_ENGINE_LABELS,
  ttsStatusView,
  micInputLabel
} from "./health.mjs";

test("earsStatusView: listening/starting/stopped の文言 + ランプクラス（cockpit.html:267-270 同値）", () => {
  assert.deepEqual(earsStatusView("listening"), {
    listening: true,
    text: "Listening",
    dotClassName: "dot on"
  });
  assert.deepEqual(earsStatusView("starting"), {
    listening: false,
    text: "Starting",
    dotClassName: "dot off"
  });
  assert.deepEqual(earsStatusView("stopped"), {
    listening: false,
    text: "Stopped",
    dotClassName: "dot off"
  });
  // 未知値・欠落は Stopped へ劣化（原実装の三項の else と同値）。
  assert.deepEqual(earsStatusView(undefined), {
    listening: false,
    text: "Stopped",
    dotClassName: "dot off"
  });
});

test("healthStatusView: up/unknown はそのまま・down は reason を em-dash 併記（cockpit.html:360-366 同値）", () => {
  assert.deepEqual(healthStatusView({ status: "up", reason: null }), {
    text: "up",
    className: "hstat up",
    title: ""
  });
  assert.deepEqual(healthStatusView({ status: "unknown", reason: null }), {
    text: "unknown",
    className: "hstat unknown",
    title: ""
  });
  assert.deepEqual(healthStatusView({ status: "down", reason: "spawn ENOENT" }), {
    text: "down — spawn ENOENT",
    className: "hstat down",
    title: "spawn ENOENT"
  });
  // down でも reason 欠落なら素の "down"（原実装 `h.status === "down" && h.reason` の短絡）。
  assert.deepEqual(healthStatusView({ status: "down", reason: null }), {
    text: "down",
    className: "hstat down",
    title: ""
  });
});

test("healthStatusView: falsy は null = 表示を更新しない（原実装 `if (!h) return;`）", () => {
  assert.equal(healthStatusView(null), null);
  assert.equal(healthStatusView(undefined), null);
});

test("mergeHealth: 欠落側は前値を保持（applyState :271-274 の「更新しない」を state 遷移で同値化）", () => {
  const prev = {
    whisper: { status: "up", reason: null },
    ffmpeg: { status: "down", reason: "gone" }
  };
  // s.health ごと欠落 → 全部保持（:271 `if (s.health)`）。
  assert.equal(mergeHealth(prev, null), prev);
  assert.equal(mergeHealth(prev, undefined), prev);
  // 片側だけ更新・欠落側は前値のまま（applyHealth `if (!h) return;`）。
  const next = mergeHealth(prev, { whisper: { status: "down", reason: "died" } });
  assert.deepEqual(next, {
    whisper: { status: "down", reason: "died" },
    ffmpeg: { status: "down", reason: "gone" }
  });
  // 両方更新。
  const both = mergeHealth(prev, {
    whisper: { status: "up", reason: null },
    ffmpeg: { status: "up", reason: null }
  });
  assert.deepEqual(both, {
    whisper: { status: "up", reason: null },
    ffmpeg: { status: "up", reason: null }
  });
});

test("voiceOutputLabel: name があれば name・なければ default（applyAudioDevice :344 同値）", () => {
  assert.equal(voiceOutputLabel({ name: "ヘッドホン (MV7+)" }), "ヘッドホン (MV7+)");
  assert.equal(voiceOutputLabel({ name: "" }), "default"); // 空文字も falsy = default（原実装同値）。
  assert.equal(voiceOutputLabel(null), "default");
  assert.equal(voiceOutputLabel(undefined), "default");
});

// ── 多頭化 Domain C: 設定引き出し「頭脳」区画の表示導出（brain-swap-wave-plan.md §3）──────────

test("BRAIN_LABELS: Claude 2 頭 + Codex 7 頭の 9 項目（BRAINS[*].label 相当・GPT-5.5 は削除済み）", () => {
  assert.deepEqual(Object.keys(BRAIN_LABELS), ["claude", "claude-opus-55", "codex", "codex-56-sol", "codex-astra", "codex-61-sol", "codex-62-astra", "codex-62-sol", "codex-63-astra"]);
  assert.equal(BRAIN_LABELS.claude, "Claude (Opus 4.8)");
  assert.equal(BRAIN_LABELS["claude-opus-55"], "Claude (Opus 5.5)");
  assert.equal(BRAIN_LABELS.codex, "Codex (GPT-5.6 Terra)");
  assert.equal(BRAIN_LABELS["codex-56-sol"], "Codex (GPT-5.6 Sol)");
  assert.equal(BRAIN_LABELS["codex-astra"], "GPT-6 Astra");
  assert.equal(BRAIN_LABELS["codex-61-sol"], "GPT-6.1 Sol");
});

test("brainLabel: 既知 id は表示ラベル・未知 id/未指定は unknown", () => {
  assert.equal(brainLabel({ brain: "claude" }), "Claude (Opus 4.8)");
  assert.equal(brainLabel({ brain: "codex" }), "Codex (GPT-5.6 Terra)");
  assert.equal(brainLabel({ brain: "claude-opus-55" }), "Claude (Opus 5.5)");
  assert.equal(brainLabel({ brain: "codex-61-sol" }), "GPT-6.1 Sol");
  assert.equal(brainLabel({ brain: "codex-55" }), "unknown"); // 削除済み（2026-10-16）。
  assert.equal(brainLabel({ brain: "codex-56-sol" }), "Codex (GPT-5.6 Sol)");
  assert.equal(brainLabel({ brain: "codex-astra" }), "GPT-6 Astra");
  assert.equal(brainLabel({ brain: "gpt" }), "unknown"); // 未知 id。
  assert.equal(brainLabel({ brain: null }), "unknown");
  assert.equal(brainLabel(null), "unknown");
  assert.equal(brainLabel(undefined), "unknown");
});

test("brainCredentialHealthLabel: 健康/未検出/未指定の3分岐（credentialHealth は boolean の文言化のみ）", () => {
  assert.equal(brainCredentialHealthLabel({ credentialHealth: true }), "ログイン確認済み");
  assert.equal(brainCredentialHealthLabel({ credentialHealth: false }), "未検出（codex login してや）");
  // 未指定（brainStatus 未注入・credentialHealth 欠落）は unknown。
  assert.equal(brainCredentialHealthLabel(null), "unknown");
  assert.equal(brainCredentialHealthLabel(undefined), "unknown");
  assert.equal(brainCredentialHealthLabel({}), "unknown");
  assert.equal(brainCredentialHealthLabel({ credentialHealth: /** @type {any} */ ("true") }), "unknown"); // 非 boolean は unknown。
});

// ── 操縦席の文字起こし選択（cockpit-stt-selection.md §4.2・§8）──

test("sttStatusView: `ElevenLabs up` / `whisper up` / reconnecting は黄色クラス / down は reason 併記", () => {
  assert.deepEqual(STT_ENGINE_LABELS, { whisper: "whisper", elevenlabs: "ElevenLabs", parakeet: "Parakeet", zipformer: "Zipformer", haas: "Haas-ja" });
  assert.equal(sttStatusView({ engine: "zipformer", status: "up", reason: null })?.text, "Zipformer up");
  // whisper の死活の項目は whisper のときだけ出す（stt が無い・engine が無いときは既定の whisper とみなす）。
  assert.equal(whisperHealthVisible({ engine: "zipformer" }), false);
  assert.equal(whisperHealthVisible({ engine: "parakeet" }), false);
  assert.equal(whisperHealthVisible({ engine: "elevenlabs" }), false);
  assert.equal(whisperHealthVisible({ engine: "whisper" }), true);
  assert.equal(whisperHealthVisible({ engine: null }), true);
  assert.equal(whisperHealthVisible(null), true);
  assert.equal(sttStatusView({ engine: "parakeet", status: "down", reason: "x" })?.text, "Parakeet down — x");
  assert.deepEqual(sttStatusView({ engine: "elevenlabs", status: "up", reason: null }), {
    text: "ElevenLabs up",
    className: "hstat up",
    title: ""
  });
  assert.equal(sttStatusView({ engine: "whisper", status: "up", reason: null })?.text, "whisper up");
  assert.deepEqual(sttStatusView({ engine: "elevenlabs", status: "reconnecting", reason: "closed code=1006" }), {
    text: "ElevenLabs reconnecting",
    className: "hstat reconnecting",
    title: "closed code=1006"
  });
  assert.equal(
    sttStatusView({ engine: "elevenlabs", status: "down", reason: "ElevenLabs のキーが見つからない" })?.text,
    "ElevenLabs down — ElevenLabs のキーが見つからない"
  );
  assert.equal(sttStatusView({ engine: "elevenlabs", status: "unknown", reason: null })?.className, "hstat unknown");
  assert.equal(sttStatusView(null), null);
  assert.equal(sttStatusView({ engine: "bogus", status: null })?.text, "unknown unknown");
});

test("ttsStatusView: `ElevenLabs up` / `AivisSpeech up` / reconnecting は黄色クラス / down は reason 併記 / unknown は出さない", () => {
  assert.deepEqual(TTS_ENGINE_LABELS, { aivis: "AivisSpeech", elevenlabs: "ElevenLabs" });
  assert.deepEqual(ttsStatusView({ engine: "elevenlabs", status: "up", reason: null }), {
    text: "ElevenLabs up",
    className: "hstat up",
    title: ""
  });
  assert.equal(ttsStatusView({ engine: "aivis", status: "up", reason: null })?.text, "AivisSpeech up");
  assert.equal(ttsStatusView({ engine: "elevenlabs", status: "reconnecting", reason: null })?.className, "hstat reconnecting");
  assert.equal(
    ttsStatusView({ engine: "elevenlabs", status: "down", reason: "ElevenLabs のキーが見つからない" })?.text,
    "ElevenLabs down — ElevenLabs のキーが見つからない"
  );
  assert.equal(ttsStatusView({ engine: "aivis", status: "unknown", reason: null }), null, "engine を用意する前は出さない");
  assert.equal(ttsStatusView(null), null);
  assert.equal(ttsStatusView({ engine: "bogus", status: "up" })?.text, "unknown up");
});

test("micInputLabel: 耳が listening の間だけマイク名（未指定は default）・それ以外は null", () => {
  assert.equal(micInputLabel("listening", "マイク (2- Shure MV7+)"), "マイク (2- Shure MV7+)");
  assert.equal(micInputLabel("listening", null), "default");
  assert.equal(micInputLabel("starting", "Mic"), null);
  assert.equal(micInputLabel("stopped", "Mic"), null);
  assert.equal(micInputLabel(undefined, "Mic"), null);
});
