import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDiaryIndex, resolveRuriPaths } from "./diary-index.mjs";

const ref = { experienceId: "a".repeat(64), fragmentId: "b".repeat(64), revision: "c".repeat(64) };

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), "soul-diary-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, "memories", "test-role");
  await mkdir(join(dir, ".git"), { recursive: true });
  const path = "2026-12-23.md";
  const text = "朝になった。空が明るい。\n\n鳥が鳴いた。\n\n雲が動く。風が吹く。出かけよう。";
  const object = createHash("sha1").update("blob " + Buffer.byteLength(text) + "\0" + text).digest("hex");
  await writeFile(join(dir, path), text);
  const state = { head: "1".repeat(40), events: [] };
  return {
    state, place: { roleId: "test-role", dir, ready: Promise.resolve() },
    deps: {
      cacheDir: join(base, "cache"),
      configPath: join(base, "local.json"),
      readHead: async () => ({ ok: true, head: state.head }),
      listFiles: async () => ({ ok: true, files: [
        { mode: "100644", path, object }, { mode: "120000", path: "link.md" },
        { mode: "100644", path: "_map.md" }, { mode: "100644", path: "log.txt" }
      ] }),
      onStatus: event => state.events.push(event)
    }
  };
}

test("Ruri configuration precedence is per field, with local paths and no shell arguments", async t => {
  const { deps, place } = await fixture(t);
  const { configPath } = deps;
  const env = {};
  const defaults = await resolveRuriPaths({ env, configPath });
  assert.equal(defaults.python, "python");
  assert.ok(defaults.modelDir.endsWith(join("vendor", "ruri-v3-310m")));
  const local = { python: join(place.dir, "local python.exe"), modelDir: join(place.dir, "model") };
  await writeFile(configPath, "\ufeff" + JSON.stringify(local));
  assert.deepEqual(await resolveRuriPaths({ env, configPath }), local);
  env.SOUL_RURI_PYTHON = "from-env";
  assert.deepEqual(await resolveRuriPaths({ env, configPath }), { ...local, python: "from-env" });
  const modelDir = join(place.dir, "env-model");
  env.SOUL_RURI_MODEL = modelDir;
  assert.deepEqual(await resolveRuriPaths({ env, configPath, python: "override" }),
    { python: "override", modelDir });
  for (const bad of ["{", "null", "[]", '{"python":"relative"}', '{"modelDir":"//remote/share"}',
    '{"args":["private"]}', '{"cacheDir":"private"}']) {
    await writeFile(configPath, bad);
    await assert.rejects(resolveRuriPaths({ env: {}, configPath }), error => !error.message.includes("private"));
  }
});

test("unreadable settings fail without exposing paths, and can be corrected before a retry", async t => {
  const { deps, place, state } = await fixture(t);
  let starts = 0;
  const index = createDiaryIndex({ ...deps, startWorker: (_, stop) => {
    starts++;
    return { stop, request: async () => ({ ok: true, device: "cpu" }) };
  } });
  t.after(() => index.close());
  await writeFile(deps.configPath, "{private");
  if (!process.env.SOUL_RURI_PYTHON || !process.env.SOUL_RURI_MODEL) {
    assert.equal((await index.refresh(place)).reason, "model-unavailable");
    assert.equal(starts, 0);
  }
  await writeFile(deps.configPath, "{}");
  assert.equal((await index.refresh(place)).ok, true);
  assert.equal(starts, 1);
  assert.equal(await index.needsRefresh(place), false);
  state.head = "3".repeat(40);
  assert.equal(await index.needsRefresh(place), true);
  assert.ok(!JSON.stringify(state.events).includes("private"));
});

test("ready, pinned tree, stale HEAD, failure, recovery, role isolation and close", async t => {
  const { state, deps, place } = await fixture(t);
  let initialized = 0, input, ready = false;
  place.ready = Promise.resolve().then(() => { ready = true; });
  const index = createDiaryIndex({
    ...deps,
    startWorker: (_, stop) => ({
      stop,
      async request(message) {
        if (message.op === "init") initialized++;
        if (message.op === "refresh") {
          assert.equal(ready, true);
          input = message.files;
          if (state.fail) return { ok: false, reason: "index-failed" };
          if (state.race) state.head = "3".repeat(40);
        }
        return { ok: true, current: true, device: "cpu" };
      }
    })
  });
  assert.equal((await index.refresh(place)).ok, true);
  assert.deepEqual(input.map(f => f.path), ["2026-12-23.md"]);
  assert.equal(await index.isCurrent(place, ref), true);
  assert.equal(await index.isCurrent({ ...place, roleId: "other" }, ref), false);
  assert.equal(await index.isCurrent(place, { ...ref, revision: "bad" }), false);
  state.head = "2".repeat(40);
  assert.equal(await index.isCurrent(place, ref), false);
  state.race = true;
  assert.equal((await index.refresh(place)).reason, "stale-source");
  assert.equal(await index.isCurrent(place, ref), false);
  state.race = false;
  state.fail = true;
  assert.equal((await index.refresh(place)).reason, "index-failed");
  assert.equal(await index.isCurrent(place, ref), false);
  state.fail = false;
  assert.equal((await index.refresh(place)).ok, true);
  assert.equal(initialized, 1);
  assert.equal(await index.isCurrent(place, ref), true);
  assert.equal((await index.refresh(null)).reason, "memory-unavailable");
  assert.equal(await index.isCurrent(place, ref), false);
  index.close();
  assert.equal((await index.refresh(place)).ok, false);
  assert.ok(state.events.some(e => e.state === "degraded" && e.reason === "gpu-unavailable"));
  assert.ok(!JSON.stringify(state.events).includes(place.dir));
});

test("an unavailable Python executable never blocks the caller or exposes its path", async t => {
  const { state, deps, place } = await fixture(t);
  const index = createDiaryIndex({ ...deps, python: join(place.dir, "missing.exe") });
  t.after(() => index.close());
  assert.equal((await index.refresh(place)).reason, "worker-unavailable");
  assert.equal(await index.isCurrent(place, ref), false);
  assert.ok(!JSON.stringify(state.events).includes("missing.exe"));
});

test("ranking is scoped, the checked passage is separate, a failed ranking invalidates the index", async t => {
  const { state, deps, place } = await fixture(t);
  const scope = { venue: "discord", roleId: place.roleId, generation: 3 };
  const utterances = ["a", "b"].map((text, seq) => ({
    ...scope, text, seq, speaker: "you", speakerId: "speaker-1", appendedAtMs: 1000
  }));
  const request = { ...scope, utterances };
  const candidate = { ...ref, sentenceStart: 7, z: 3.5, similarity: .5 };
  const passage = { date: "2026-01-01", source: "private", excerpt: "hello" };
  const messages = [];
  const index = createDiaryIndex({
    ...deps, startWorker: (_, stop) => ({
      stop,
      async request(message) {
        messages.push(message);
        if (message.op === "match") return state.fail ? { ok: false, reason: "index-failed" }
          : { ok: true, device: "cpu", candidates: [candidate] };
        if (message.op === "current") return { ok: true, current: true, passage };
        return { ok: true, device: "cpu" };
      }
    })
  });
  t.after(() => index.close());
  assert.equal((await index.match(place, request)).ok, false);
  await index.refresh(place);
  assert.equal((await index.match(place, { ...request, generation: 4 })).ok, false);
  assert.equal((await index.match(place, { ...request, roleId: "other" })).ok, false);
  assert.deepEqual((await index.match(place, request)).candidates, [candidate]);
  assert.deepEqual(messages.filter(r => r.op === "match"), [{ op: "match", scope, texts: ["a", "b"] }]);
  assert.deepEqual(await index.readPassage(place, candidate), passage);
  assert.deepEqual(messages.at(-1), { op: "current", passage: true, reference: ref });
  state.head = "2".repeat(40);
  assert.equal(await index.readPassage(place, ref), false);
  assert.equal((await index.match(place, request)).ok, false);
  await index.refresh(place);
  state.fail = true;
  assert.equal((await index.match(place, request)).ok, false);
  assert.equal(await index.readPassage(place, ref), false);
  assert.ok(!JSON.stringify(state.events).includes("private"));
});

test("local Ruri worker, synthetic document, warm reuse and dirty deletion", {
  skip: process.env.SOUL_RURI_TEST !== "1"
}, async t => {
  const { state, deps, place } = await fixture(t);
  // Use the machine-local model configuration with the fixture's private cache.
  const index = createDiaryIndex({ ...deps, configPath: undefined });
  t.after(() => index.close());
  const first = await index.refresh(place);
  assert.equal(first.ok, true, first.reason);
  assert.equal(first.encoded, 6);
  assert.equal(first.fragments, 1);
  const next = await index.refresh(place);
  assert.equal(next.encoded, 0);
  assert.equal(next.reused, 6);
  await rm(join(place.dir, "2026-12-23.md"));
  assert.equal((await index.refresh(place)).reason, "stale-source");
  assert.equal(state.events.filter(e => e.kind === "worker" && e.state === "preparing").length, 1);
  t.diagnostic("device=" + first.device + " encoded=" + first.encoded + " reused=" + next.reused);
});
