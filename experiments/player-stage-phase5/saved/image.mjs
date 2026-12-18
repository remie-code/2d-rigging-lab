import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { check, regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";

try {
  check(process.platform === "win32" && process.argv.length === 2);
  const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
  const electron = createRequire(join(player, "package.json"))("electron");
  const root = join(regular(join(player, "local/Phase5"), true), "saved");
  mkdirSync(root, { recursive: true });
  const dir = regular(mkdtempSync(join(regular(root, true), "image-")), true);
  const profile = join(dir, "profile");
  mkdirSync(profile);
  const env = { APPDATA: dir, LOCALAPPDATA: dir, USERPROFILE: dir, TEMP: dir, TMP: dir };
  for (const name of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "PROCESSOR_ARCHITECTURE"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const child = spawnSync(electron, ["--user-data-dir=" + profile, "--disable-background-networking",
    "--disable-gpu", "--no-first-run", join(import.meta.dirname, "image-probe.cjs")],
    { cwd: dir, env, windowsHide: true, timeout: 20000, encoding: "utf8" });
  if (child.status !== 0) {
    const stage = child.stderr?.match(/Image check failed at (isolation|imports|png|save|retain|clear)/)?.[1];
    console.error("Isolated image test failed (" + (stage ?? "launch") + ")", child.error?.code ?? child.status);
    process.exitCode = 1;
  } else {
    check(readFileSync(regular(join(dir, "passed")), "utf8") === "6");
    console.log(JSON.stringify({ ok: true, checks: 6 }));
  }
} catch {
  console.error("Isolated image test not completed.");
  process.exitCode = 1;
}
