import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function stageRole(role = "trackingHost") {
  assert(role === "trackingHost" || role === "autonomousHost", "Invalid Stage test role");
  return role;
}

export async function checkStageInput(role, api) {
  if (stageRole(role) === "autonomousHost") {
    assert.equal((await api("channel.getStatus")).available, true);
  } else {
    assert.equal((await api("input.getStatus")).connectionState, "idle");
  }
}

export function assertPrivateExecutable(path, hash) {
  const bytes = readFileSync(path);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), hash);
  for (const key of ["SpoutSenderNames", "ActiveSenderName"]) assert(!bytes.includes(key + "\0"));
  for (const key of ["RiggingLabPhase2SenderList", "RiggingLabPhase2Active"]) assert(bytes.includes(key + "\0"));
}

export function checkLaunch(config, cwd, argv) {
  const { dir, slotName } = config;
  assert.equal(dir, cwd);
  assert.match(slotName, /^test-[a-f0-9-]{36}$/);
  assert.equal(config.name, "RiggingLab-Stage-" + slotName);
  assert.equal(config.profile, join(dir, "profile"));
  assert.equal(config.appData, join(dir, "appData"));
  assert.equal(config.model, join(dir, "model"));
  assert.equal(config.slot, join(dir, "profile/slots", slotName));
  assert.equal(config.helper, join(dir, "native/spout2/out/production/spout2-sender.exe"));
  for (const [flag, value] of [["--profile", slotName], ["--role", stageRole(config.role)], ["--user-data-dir", config.profile]]) {
    assert.deepEqual(argv.filter(arg => arg === flag || arg.startsWith(flag + "=")), [flag + "=" + value]);
  }
}

export function checkBrowserUrl(url) {
  const parsed = new URL(url);
  assert.equal(parsed.protocol, "http:");
  assert.equal(parsed.hostname, "127.0.0.1");
  assert(parsed.port && parsed.searchParams.get("token"));
  assert.equal(parsed.pathname, "/stage");
  return parsed;
}

export function checkSender(config, path, args) {
  assert.equal(path, config.helper);
  assert.deepEqual(args, ["send", config.name, "1080", "1920"]);
  assertPrivateExecutable(path, config.hashes.helper);
}
