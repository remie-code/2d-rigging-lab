// Validate the runtime layout without the developer's settings, build tools,
// live credentials or a running Cockpit. This only launches isolated fixtures.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

assert.equal(process.platform, "win32");
const source = fileURLToPath(new URL("../../", import.meta.url));
const temp = join(source, "../../../tmp");
mkdirSync(temp, { recursive: true });
const isolated = mkdtempSync(join(temp, "wgc-package-"));
const agent = join(isolated, "apps/soul/agent");
const helper = "native/wgc/dist/soul-wgc.exe";
const integration = "src/cockpit/cockpit-server-discord-i.test.mjs";
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");

function copy(path) {
  cpSync(join(source, path), join(agent, path), { recursive: true });
}

try {
  const home = join(isolated, "test-user");
  mkdirSync(home);
  const { SystemRoot, SystemDrive } = process.env;
  const env = {
    SystemRoot, SystemDrive, WINDIR: SystemRoot,
    Path: [dirname(process.execPath), join(SystemRoot, "System32/WindowsPowerShell/v1.0"),
      join(SystemRoot, "System32"), SystemRoot].join(";"),
    TEMP: home, TMP: home, USERPROFILE: home, HOME: home, APPDATA: home, LOCALAPPDATA: home
  };
  const run = (...args) => execFileSync(process.execPath, args, { cwd: isolated, env, stdio: "inherit" });
  for (const path of [helper, "scripts/preflight-eyes.mjs", "scripts/wgc/fixture.mjs", "scripts/wgc/fixture.ps1",
    "src/eyes/window-capture.mjs", "src/eyes/window-capture-session.mjs", "src/eyes/window-target.mjs",
    "src/eyes/window-title.mjs", "src/eyes/powershell-exec.mjs", "src/eyes/wgc-capture.mjs",
    "src/eyes/window-list.mjs"]) copy(path);
  const sha256 = digest(join(agent, helper));
  assert.equal(sha256, digest(join(source, helper)));
  console.log("staged WGC SHA256", sha256);
  run("apps/soul/agent/scripts/preflight-eyes.mjs");

  // Add the server modules and their static SDK import for the second check.
  // The test supplies fake model, speech and Discord connections.
  cpSync(join(source, "src"), join(agent, "src"), {
    recursive: true,
    filter: path => lstatSync(path).isDirectory() || (path.endsWith(".mjs") && !path.endsWith(".test.mjs")) ||
      path.endsWith("cockpit.html")
  });
  for (const path of [integration, "scripts/cockpit.mjs", "node_modules/@anthropic-ai/claude-agent-sdk"]) copy(path);
  const help = execFileSync(process.execPath, ["apps/soul/agent/scripts/cockpit.mjs", "--help"],
    { cwd: isolated, env, encoding: "utf8", timeout: 10000 });
  assert.match(help, /^usage: node scripts\/cockpit\.mjs /);
  console.log("PASS isolated Cockpit --help");
  env.SOUL_WGC_FIXTURE = "1";
  run("--test", "--test-name-pattern=WGC 実機", join(agent, integration));
} finally {
  rmSync(isolated, { recursive: true, force: true, maxRetries: 3 });
}
