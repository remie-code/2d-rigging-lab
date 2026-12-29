import assert from "node:assert/strict";
import test from "node:test";
import { longTermIntuitionDiagnostic as diagnostic } from "./diagnostics.mjs";

function check(event) {
  const input = { atMs: 1000, ...event };
  const output = diagnostic(input);
  assert.deepEqual(output, input);
  assert.notEqual(output, input);
}

test("Ruri の起動、GPU 稼働、CPU 代替、故障、停止を見分ける", () => {
  check({ kind: "worker", state: "preparing" });
  check({ kind: "worker", state: "ready", device: "cuda", durationMs: 14000.5 });
  check({ kind: "worker", state: "degraded", device: "cpu", reason: "gpu-unavailable" });
  for (const reason of ["worker-unavailable", "worker-timeout", "model-unavailable", "invalid-input"]) {
    check({ kind: "worker", state: "failed", reason });
  }
  check({ kind: "worker", state: "stopped" });
  check({ kind: "status", state: "stopped", reason: "memory-unavailable", venue: "discord", generation: 0 });
  check({ kind: "settings", enabled: false, eligible: false, threshold: 0.6, venue: "stream", reason: "disabled" });
});

test("索引の初期化・差分・再構築と原本の失効を区別し、件数と所要時間を残す", () => {
  check({ kind: "index", state: "preparing", phase: "initial" });
  check({ kind: "index", state: "ready", phase: "update", experiences: 10, fragments: 20, encoded: 2,
    reused: 8, updated: 1, removed: 0, durationMs: 42 });
  check({ kind: "index", state: "ready", phase: "rebuild", reason: "index-rebuilt" });
  for (const reason of ["memory-unavailable", "index-failed", "stale-source", "invalid-input"]) {
    check({ kind: "index", state: "failed", reason });
  }
});

test("会話の未成立と、照合後の無発生・発生・保留・受領・破棄は異なる段階", () => {
  const timing = { observedAtMs: 983, matchedAtMs: 999 };
  check({ kind: "observation", seq: 0, count: 1, observedAtMs: 0, reason: "insufficient-input" });
  check({ kind: "candidate", seq: 1, ...timing, rank: 1, similarity: -0.2, score: 0 });
  for (const reason of ["no-candidates", "below-threshold", "habituation", "interval", "duplicate", "self-loop"]) {
    check({ kind: "skipped", ...timing, threshold: 0.6, score: 0.4, reason });
  }
  check({ kind: "occurred", ...timing, seq: 2, occurrenceId: 1, threshold: 0.6, score: 0.68 });
  check({ kind: "pending", occurrenceId: 1, reason: "busy" });
  for (const mode of ["merged", "standalone"]) check({ kind: "received", occurrenceId: 1, fireId: 2, mode });
  check({ kind: "discarded", occurrenceId: 2, reason: "expired" });
});

test("通常検索でも依頼・開始・結果・前置き予約・結果受領と発声有無を独立に観測できる", () => {
  for (const phase of ["requested", "queued", "started", "found", "not-found", "failed", "deferred", "received"]) {
    check({ kind: "recall", requestId: 1, fireId: 3, phase });
  }
  check({ kind: "recall", phase: "found", silent: true, requestId: 1 });
  for (const phase of ["spoken", "silent", "muted", "interrupted", "failed", "empty-reply"]) {
    check({ kind: "speech", fireId: 4, phase });
  }
});

test("本文やパス、自由な文字列 ID、例外、入れ子、他段階の項目を外に出さない", () => {
  const secret = "private";
  const input = {
    kind: "recall", atMs: 5, phase: "started", venue: "discord", generation: 1, fireId: 0,
    roleId: secret, speakerId: secret, speaker: secret, displayName: secret, request: secret, reply: secret,
    result: { text: secret }, excerpt: secret, source: secret, reason: secret, error: new Error(secret),
    occurrenceId: secret, requestId: { toJSON: () => secret }, durationMs: Infinity, seq: -4, silent: secret,
    count: 4, device: "cuda", toJSON: () => secret,
    get failed() { throw new Error(secret); }
  };
  assert.deepEqual(diagnostic(input),
    { kind: "recall", atMs: 5, phase: "started", venue: "discord", generation: 1, fireId: 0 });
  assert.deepEqual(diagnostic({ kind: "worker", atMs: 0, device: secret, state: secret, reason: secret }),
    { kind: "worker", atMs: 0 });
  const inherited = Object.assign(Object.create({ reason: "index-failed" }), { kind: "index", atMs: 0 });
  assert.deepEqual(diagnostic(inherited), { kind: "index", atMs: 0 });
});

test("未知の種類や不正な時刻を棄却し、数値を暗黙変換しない", () => {
  for (const kind of ["unknown", "__proto__", "constructor", ["recall"], null, undefined]) {
    assert.equal(diagnostic({ kind, atMs: 0 }), null);
  }
  for (const atMs of ["1", NaN, -1, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, undefined]) {
    assert.equal(diagnostic({ kind: "status", atMs }), null);
  }
  for (const input of [null, [], "text", 1]) assert.equal(diagnostic(input), null);
  assert.deepEqual(diagnostic({ kind: "occurred", atMs: 1, score: NaN, threshold: 2, count: "3", durationMs: -1 }),
    { kind: "occurred", atMs: 1 });
});
