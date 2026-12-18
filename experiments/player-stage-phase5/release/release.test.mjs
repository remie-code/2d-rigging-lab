import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { outputDirectory } from "../screens/capture.mjs";
import { fingerprint } from "../../player-stage-phase4/deploy/cutover.mjs";
import { survey } from "../deploy/inspection.mjs";
import { prepare, execute } from "./release.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const app = "win-unpacked";
const idle = () => "idle";

async function fixture() {
  // Use exclusively fresh, ignored test output. No live root or command.
  const root = await outputDirectory("synthetic");
  const roots = Object.fromEntries([app, "data", "scenes", "pin"].map(key => [key, join(root, key)]));
  const put = (path, value) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, value, { flag: "wx" });
  };
  put(join(roots.data, "slots/test/input.json"), "settings");
  put(join(roots.scenes, "example.json"), "scene");
  put(join(roots.pin, "Runtime Player.lnk"), "pin");
  put(join(roots.pin, "unrelated.lnk"), "unrelated");
  put(join(roots[app], "Runtime Player.exe"), "previous");
  put(join(roots[app], "resources/app.asar"), "previous ASAR");
  mkdirSync(join(roots[app], "empty"));
  const candidate = join(root, "candidate-test01");
  const source = join(candidate, app);
  put(join(source, "Runtime Player.exe"), "next");
  put(join(source, "resources/app.asar"), "next ASAR");
  put(join(source, "resources/spout2/sender"), "sender");
  put(join(source, "resources/stage3d/player"), "3d");
  const manifest = JSON.stringify({
    registry: "production", files: survey(source), bundles: { "main/main.js": sha("main") },
    spout2: { sender: sha("sender") }, stage3d: { player: sha("3d") },
    sha256: { main: sha("main"), exe: sha("next"), asar: sha("next ASAR") }
  });
  put(join(candidate, "manifest.json"), manifest);
  return { run: join(root, "run"), roots, candidate, query: idle,
    pins: { name: "candidate-test01", manifest: sha(manifest) } };
}

test("separate restore, rehearsal, install and rollback preserve both releases and all protected data", async () => {
  const f = await fixture();
  const { roots, run } = f;
  const before = Object.fromEntries(Object.entries(roots).map(([k, path]) => [k, fingerprint(path)]));
  const next = fingerprint(join(f.candidate, app));
  const digest = await prepare(f);
  for (const dir of ["snapshot/backup", "snapshot/restore", "rehearsal"])
    assert.equal(fingerprint(join(run, dir, app)), before[app]);
  assert.equal(fingerprint(roots[app]), before[app]);
  assert.equal(fingerprint(join(run, "next")), next);
  assert.equal(existsSync(join(run, "snapshot/backup/pin/unrelated.lnk")), false);
  await assert.rejects(prepare(f));
  await assert.rejects(execute(f, "--apply", "0".repeat(64)));
  await execute(f, "--apply", digest);
  await execute(f, "--verify", digest);
  assert.equal(fingerprint(roots[app]), next);
  assert.equal(fingerprint(join(run, "held")), before[app]);
  for (const key of ["data", "pin", "scenes"]) assert.equal(fingerprint(roots[key]), before[key]);
  await assert.rejects(execute(f, "--apply", digest));
  await execute(f, "--restore", digest);
  await execute(f, "--restore", digest);
  assert.equal(fingerprint(join(run, "retired")), next);
  for (const [key, path] of Object.entries(roots)) assert.equal(fingerprint(path), before[key]);
});

for (const step of ["hold", "install"]) test("automatic recovery after " + step, async () => {
  const f = await fixture();
  const old = fingerprint(f.roots[app]);
  const digest = await prepare(f);
  await assert.rejects(execute(f, "--apply", digest, name => {
    if (name === step) throw new Error("injected");
  }), /injected/);
  assert.equal(fingerprint(f.roots[app]), old);
  assert.ok(existsSync(join(f.run, "restored.json")));
  await assert.rejects(execute(f, "--apply", digest));
});

test("interrupted hold is recoverable without relying on a journal entry", async () => {
  const f = await fixture();
  const digest = await prepare(f);
  const old = fingerprint(f.roots[app]);
  renameSync(f.roots[app], join(f.run, "held"));
  await execute(f, "--restore", digest);
  assert.equal(fingerprint(f.roots[app]), old);
});

test("never promote a changed staged tree after hold, recover only the original", async () => {
  const f = await fixture();
  const digest = await prepare(f);
  const old = fingerprint(f.roots[app]);
  const stale = join(f.run, "next/resources/app.asar");
  const steps = [];
  await assert.rejects(execute(f, "--apply", digest, step => {
    steps.push(step);
    if (step === "hold") writeFileSync(stale, "substituted");
  }), /Source changed/);
  assert.deepEqual(steps, ["hold"]);
  assert.equal(fingerprint(f.roots[app]), old);
  assert.equal(readFileSync(stale, "utf8"), "substituted");
  assert.equal(existsSync(join(f.run, "held")), false);
  assert.equal(existsSync(join(f.run, "install.json")), false);
  assert.ok(existsSync(join(f.run, "restored.json")));
});

for (const step of ["hold", "retire"]) test("reject a changed original immediately after " + step, async () => {
  const f = await fixture();
  const digest = await prepare(f);
  const held = join(f.run, "held/resources/app.asar");
  if (step === "retire") await execute(f, "--apply", digest);
  await assert.rejects(execute(f, step === "hold" ? "--apply" : "--restore", digest, name => {
    if (name === step) writeFileSync(held, "external");
  }));
  assert.equal(existsSync(f.roots[app]), false);
  assert.equal(readFileSync(held, "utf8"), "external");
  assert.equal(fingerprint(join(f.run, step === "hold" ? "next" : "retired")), fingerprint(join(f.candidate, app)));
});

test("activity, live locks and an unknown owner prevent preparation", async () => {
  for (const reason of ["busy", "unknown", "pin-mismatch"]) {
    const f = await fixture();
    await assert.rejects(prepare({ ...f, query: () => reason }));
    assert.equal(existsSync(f.run), false);
  }
  for (const pid of [process.pid, null]) {
    const f = await fixture();
    writeFileSync(join(f.roots.data, "slots/test/slot.lock"), JSON.stringify({ pid }), { flag: "wx" });
    await assert.rejects(prepare(f));
    assert.equal(existsSync(join(f.run, "ready.json")), false);
  }
});

for (const target of ["data", "pin", "scenes", "candidate", "manifest", "next", "snapshot", "live", "busy"]) {
  test("refuse changed " + target + " before any live move", async () => {
    const f = await fixture();
    const digest = await prepare(f);
    const paths = { data: join(f.roots.data, "slots/test/input.json"), pin: join(f.roots.pin, "Runtime Player.lnk"),
      scenes: join(f.roots.scenes, "example.json"), candidate: join(f.candidate, app, "Runtime Player.exe"),
      manifest: join(f.candidate, "manifest.json"), next: join(f.run, "next/resources/app.asar"),
      snapshot: join(f.run, "snapshot/restore/scenes/example.json"), live: join(f.roots[app], "Runtime Player.exe") };
    if (target === "busy") f.query = () => "busy";
    else writeFileSync(paths[target], "changed");
    const before = fingerprint(f.roots[app]);
    await assert.rejects(execute(f, "--apply", digest));
    assert.equal(fingerprint(f.roots[app]), before);
    assert.equal(existsSync(join(f.run, "held")), false);
  });
}

test("do not overwrite external changes during recovery", async () => {
  const f = await fixture();
  const digest = await prepare(f);
  const path = join(f.roots.data, "slots/test/input.json");
  await execute(f, "--apply", digest);
  writeFileSync(path, "edited after launch");
  await assert.rejects(execute(f, "--restore", digest));
  await assert.rejects(execute(f, "--recover-gap", digest));
  assert.equal(readFileSync(path, "utf8"), "edited after launch");
  assert.equal(fingerprint(f.roots[app]), fingerprint(join(f.candidate, app)));
  assert.ok(existsSync(join(f.run, "held")));
});

test("recover an interrupted retire before the second rename", async () => {
  const f = await fixture();
  const digest = await prepare(f);
  const old = fingerprint(f.roots[app]);
  await execute(f, "--apply", digest);
  await assert.rejects(execute(f, "--restore", digest, () => { throw new Error("interrupted"); }), /interrupted/);
  assert.equal(existsSync(f.roots[app]), false);
  await execute(f, "--restore", digest);
  assert.equal(fingerprint(f.roots[app]), old);
  assert.equal(fingerprint(join(f.run, "retired")), fingerprint(join(f.candidate, app)));
});

test("a guarded gap recovery leaves later settings intact and rejects busy, changed pin or occupied destination", async () => {
  const f = await fixture();
  const digest = await prepare(f);
  const old = fingerprint(f.roots[app]);
  const data = join(f.roots.data, "slots/test/input.json");
  const pin = join(f.roots.pin, "Runtime Player.lnk");
  await assert.rejects(execute(f, "--apply", digest, step => {
    if (step === "hold") writeFileSync(data, "latest");
  }));
  assert.equal(existsSync(f.roots[app]), false);
  await assert.rejects(execute(f, "--restore", digest));
  await assert.rejects(execute({ ...f, query: () => "busy" }, "--recover-gap", digest));
  writeFileSync(pin, "conflict");
  await assert.rejects(execute(f, "--recover-gap", digest));
  writeFileSync(pin, "pin");
  await execute(f, "--recover-gap", digest);
  assert.equal(fingerprint(f.roots[app]), old);
  assert.equal(readFileSync(data, "utf8"), "latest");
  await assert.rejects(execute(f, "--recover-gap", digest));
});
