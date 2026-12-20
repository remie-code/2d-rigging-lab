import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));

// No credentials, child processes or filesystem writes. Listing windows, taking
// an image or launching Codex would require an additional process.
test("the image spike requires an explicit, non-blank title before any capture", () => {
  for (const args of [[], ["  "]]) {
    const stdout = execFileSync(process.execPath, [
      "--permission", "--allow-fs-read=" + root, "scripts/spike-codex-terra.mjs", "image", ...args
    ], { cwd: root, env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
      windowsHide: true, timeout: 5000, encoding: "utf8" });
    assert.deepEqual(JSON.parse(stdout.split("===SUMMARY_JSON===")[1]), {
      phase: "image", status: "未実施", reason: "撮影する窓のタイトルを指定してください"
    });
    assert.doesNotMatch(stdout, /検出ウインドウ|キャプチャ対象/);
  }
});
