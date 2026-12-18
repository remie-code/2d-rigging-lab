import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkBrowserUrl, checkLaunch, checkSender, checkStageInput } from "./stage-guards.mjs";
import { frameSummary } from "./stage-probe.mjs";

test("accept only a private working copy, matching slot, role, userData and helper", () => {
  const dir = tmpdir();
  const slotName = "test-" + randomUUID();
  const profile = join(dir, "profile");
  const config = { dir, slotName, profile, slot: join(profile, "slots", slotName), name: "RiggingLab-Stage-" + slotName,
    appData: join(dir, "appData"), model: join(dir, "model"),
    helper: join(dir, "native/spout2/out/production/spout2-sender.exe") };
  const argv = ["--role=trackingHost", "--profile=" + slotName, "--user-data-dir=" + profile];
  checkLaunch(config, dir, argv);
  checkLaunch({ ...config, role: "trackingHost" }, dir, argv);
  const autonomous = { ...config, role: "autonomousHost" };
  const autoArgs = ["--role=autonomousHost", ...argv.slice(1)];
  checkLaunch(autonomous, dir, autoArgs);
  assert.throws(() => checkLaunch(config, dir, autoArgs));
  assert.throws(() => checkLaunch(autonomous, dir, argv));
  assert.throws(() => checkLaunch(autonomous, dir, [...autoArgs, "--role=trackingHost"]));
  assert.throws(() => checkLaunch({ ...config, role: "other" }, dir, ["--role=other", ...argv.slice(1)]));
  for (const args of [argv.slice(1), [...argv, "--profile=main"], [...argv, "--user-data-dir", dir]]) {
    assert.throws(() => checkLaunch(config, dir, args));
  }
  for (const key of Object.keys(config)) {
    assert.throws(() => checkLaunch({ ...config, [key]: "invalid" }, dir, argv));
  }
});

test("the default role requires idle input and autonomous role only queries the channel", async () => {
  const calls = [];
  const api = async method => {
    calls.push(method);
    return { available: true, connectionState: "idle" };
  };
  await checkStageInput(undefined, api);
  await checkStageInput("trackingHost", api);
  await checkStageInput("autonomousHost", api);
  await assert.rejects(checkStageInput("other", api));
  assert.deepEqual(calls, ["input.getStatus", "input.getStatus", "channel.getStatus"]);
  await assert.rejects(checkStageInput("trackingHost", async () => ({ connectionState: "listening" })));
  await assert.rejects(checkStageInput("autonomousHost", async () => ({ available: false })));
});

test("prevent normal Spout registration, unexpected executable, name or size", t => {
  const dir = mkdtempSync(join(tmpdir(), "stage-guard-"));
  const helper = join(dir, "mock.bin");
  const name = "RiggingLab-Stage-test-" + randomUUID();
  const args = ["send", name, "1080", "1920"];
  const privateNames = "RiggingLabPhase2SenderList\0RiggingLabPhase2Active\0";
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  const config = { helper, name, hashes: { helper: hash(privateNames) } };
  writeFileSync(helper, privateNames);
  t.after(() => { unlinkSync(helper); rmdirSync(dir); });
  checkSender(config, helper, args);
  assert.throws(() => checkSender(config, helper + "x", args));
  assert.throws(() => checkSender(config, helper, ["send", name + "x", "1080", "1920"]));
  assert.throws(() => checkSender(config, helper, [...args, "1"]));
  const unsafe = privateNames + "ActiveSenderName\0";
  writeFileSync(helper, unsafe);
  assert.throws(() => checkSender(config, helper, args));
  config.hashes.helper = hash(unsafe);
  assert.throws(() => checkSender(config, helper, args));
});

test("only use the authenticated loopback stage endpoint", () => {
  const ok = "http://127.0.0.1:1234/stage?token=private";
  assert.equal(checkBrowserUrl(ok).href, ok);
  for (const url of [ok.replace("127.0.0.1", "example.com"), ok.split("?")[0], ok.replace("stage", "other")]) {
    assert.throws(() => checkBrowserUrl(url));
  }
});

test("receiver summary distinguishes transparent frames, edges and horizontal movement", () => {
  const image = Buffer.alloc(1080 * 1920 * 4);
  image[7] = 128;
  image[11] = 255;
  const result = frameSummary(image);
  assert.equal(result.partial, 1);
  assert.equal(result.opaque, 1);
  assert.equal(result.transparent, 1080 * 1920 - 2);
  assert.equal(result.centerX, 2);
  image[11] = 0;
  image[111] = 255;
  assert.equal(frameSummary(image).centerX, 27);
});
