// W4. Rehearse against a private copy first. The rehearsal ID and its digest
// are required for later operations. This tool never starts or closes OBS.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fingerprint } from "./cutover.mjs";
import { patchScene } from "./prepare.mjs";
import { selection } from "../verify/saved.mjs";

const player = resolve(import.meta.dirname, "../../../apps/runtime-player");
const deploy = join(player, "local/Phase4/deploy");
const w3 = join(deploy, "d97da791-6503-4628-80c2-6e25400ebde0");
const baseline = "112a6c243c49d01d91904ddfc790221fc081174697683d8751511d1ca7aaf9d6";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const decode = bytes => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const exclusive = (path, bytes) => writeFileSync(path, bytes, { flag: "wx", flush: true });
function check(ok) {
  if (!ok) throw new Error("Unexpected OBS state");
}

export function mode3(bytes) {
  const text = decode(bytes);
  const json = JSON.parse(text);
  const sources = json.sources.filter(item => item.id === "spout_capture");
  check(sources.length === 1 && !(json.groups ?? []).some(item => item.id === "spout_capture"));
  const settings = sources[0].settings;
  check(settings.spoutsenders === "RiggingLab-Stage-tracking-default" && settings.compositemode === 4);
  const matches = [...text.matchAll(/"compositemode"\s*:\s*4(?=\s*[,}])/g)];
  check(matches.length === 1 && text.split('"compositemode"').length === 2);
  const index = matches[0].index + matches[0][0].length - 1;
  const offset = bytes.length - Buffer.byteLength(text.slice(index));
  check(bytes[offset] === 0x34);
  const next = Buffer.from(bytes);
  next[offset] = 0x33;
  settings.compositemode = 3;
  check(isDeepStrictEqual(JSON.parse(decode(next)), json));
  return next;
}

const idle = `
  $ErrorActionPreference = 'Stop'
  $filter = "ProcessId=$PID OR ProcessId=4 OR Name='obs.exe' OR Name='obs32.exe' OR Name='obs64.exe'"
  $processes = @(Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ProcessId)
  $local = @(Get-Process)
  if ($processes.Count -ne 2 -or $PID -notin $processes.ProcessId -or 4 -notin $processes.ProcessId -or
      $PID -notin $local.Id -or ($local | Where-Object ProcessName -in 'obs','obs32','obs64')) {
    throw 'OBS busy or unknown'
  }
`;
function pwsh(script, input) {
  execFileSync("pwsh.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    input, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], timeout: 30000
  });
}

// Repeat hashes and the OBS process check inside the replacing process, right
// before ReplaceFile. Keep the replaced file even if later checks fail.
export function replace(path, source, held, before, after, live = true) {
  check(fingerprint(path) === before && fingerprint(source) === after && fingerprint(held) === null);
  const script = `
    $ErrorActionPreference = 'Stop'
    $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $p = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
    if ((Get-FileHash -LiteralPath $p.path -Algorithm SHA256).Hash -ne $p.before -or
        (Get-FileHash -LiteralPath $p.source -Algorithm SHA256).Hash -ne $p.after -or
        (Test-Path -LiteralPath $p.held)) { throw 'Conflict' }
    ${live ? idle : ""}
    [IO.File]::Replace($p.source, $p.path, $p.held, $false)
  `;
  pwsh(script, Buffer.from(JSON.stringify({ path, source, held, before, after })).toString("base64"));
  check(fingerprint(path) === after && fingerprint(held) === before);
}

function read(path) {
  const hash = fingerprint(path);
  const bytes = readFileSync(path);
  check(sha(bytes) === hash);
  return bytes;
}

// Reconstruct the W3 scenes digest even when examining an already-patched
// file. This also checks the names and all bytes of the two untouched siblings.
function inspect(mode) {
  check(fingerprint(join(w3, "installed.json")) === "65532df87e4ce1017ab5442298166028bcc5fbed22512133cd788debdf561850");
  const obs = join(process.env.APPDATA, "obs-studio");
  const ini = ["user.ini", "global.ini"].map(name => read(join(obs, name)));
  const selected = selection(...ini.map(decode));
  const old = read(join(w3, "held/obs"));
  const original = patchScene(selected, selected.file, old, old);
  const next = mode3(original);
  const dir = join(obs, "basic/scenes");
  const path = join(dir, selected.file);
  const entries = readdirSync(dir).sort().map(name => {
    const bytes = name === selected.file ? original : read(join(dir, name));
    return [name, bytes.length, sha(bytes)];
  });
  check(sha(JSON.stringify(entries)) === baseline && read(path).equals(mode === 4 ? original : next));
  return { path, original, next, proof: { baseline, ini: ini.map(sha), before: sha(original), after: sha(next) } };
}

function run([action, id, digest, ...extra]) {
  if (action === "--rehearse") {
    check(id === undefined);
    const { path, original, next, proof } = inspect(4);
    id = randomUUID();
    execFileSync("git", ["check-ignore", "--quiet", "--", "local/Phase4/deploy/" + id], { cwd: player });
    const root = join(deploy, id);
    check(realpathSync.native(deploy) === deploy && lstatSync(deploy).dev === lstatSync(path).dev);
    mkdirSync(root);
    const copy = join(root, "copy"), candidate = join(root, "candidate"), held = join(root, "original");
    exclusive(copy, original);
    exclusive(candidate, next);
    replace(copy, candidate, held, proof.before, proof.after, false);
    replace(copy, held, candidate, proof.after, proof.before, false);
    check(isDeepStrictEqual(inspect(4).proof, proof));
    exclusive(join(root, "proof.json"), JSON.stringify(proof));
    return { id, digest: fingerprint(join(root, "proof.json")), bytesChanged: 1, restored: true };
  }
  check(["--preflight", "--apply", "--verify", "--restore"].includes(action) && !extra.length &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) && /^[a-f0-9]{64}$/.test(digest));
  const root = join(deploy, id);
  const saved = read(join(root, "proof.json"));
  check(sha(saved) === digest);
  const initial = action === "--apply" || action === "--preflight";
  const { path, proof } = inspect(initial ? 4 : 3);
  check(isDeepStrictEqual(proof, JSON.parse(saved)) && fingerprint(join(root, "copy")) === proof.before);
  const held = join(root, "held");
  if (initial) {
    check(fingerprint(join(root, "candidate")) === proof.after && fingerprint(held) === null);
    pwsh(idle);
    if (action === "--preflight") return { id, ready: true, obs: 0 };
    replace(path, join(root, "candidate"), held, proof.before, proof.after, true);
    check(isDeepStrictEqual(inspect(3).proof, proof));
  } else {
    check(fingerprint(held) === proof.before);
    if (action === "--restore") {
      replace(path, held, join(root, "retired"), proof.after, proof.before, true);
      check(isDeepStrictEqual(inspect(4).proof, proof));
    }
  }
  return { id, mode: action === "--restore" ? 4 : 3, verified: true };
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(run(process.argv.slice(2))));
  } catch {
    console.error("Mode check failed. Check OBS activity and retained files before proceeding.");
    process.exitCode = 1;
  }
}
