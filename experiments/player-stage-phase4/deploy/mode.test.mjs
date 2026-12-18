import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fingerprint } from "./cutover.mjs";
import { mode3, replace } from "./mode.mjs";

function fixture(change = () => {}) {
  const json = { name: "日本語のテスト", sources: [
    { id: "spout_capture", settings: { spoutsenders: "RiggingLab-Stage-tracking-default", compositemode: 4 } },
    { id: "browser_source", settings: { value: 4 } }
  ] };
  change(json);
  return Buffer.from("\ufeff" + JSON.stringify(json, null, 2).replaceAll("\n", "\r\n") + "\r\n");
}

test("changes one byte, preserving normal sender, BOM, line endings and unrelated settings", () => {
  const original = fixture();
  const patched = mode3(original);
  assert.deepEqual(patched, fixture(json => { json.sources[0].settings.compositemode = 3; }));
  assert.deepEqual(original, fixture());
  assert.throws(() => mode3(patched));
});

test("refuses unknown sender, multiple definitions, ambiguous key, invalid UTF-8 and wrong mode", () => {
  for (const change of [
    json => { json.sources[0].settings.spoutsenders = "other"; },
    json => json.sources.push(json.sources[0]), json => { json.groups = [json.sources[0]]; },
    json => { json.sources[1].settings.compositemode = 4; },
    json => { json.sources[0].settings.compositemode = "4"; }
  ]) assert.throws(() => mode3(fixture(change)));
  assert.throws(() => mode3(Buffer.concat([fixture(), Buffer.from([255])])));
});

test("rehearses Windows replace and restore, and preserves existing backups and drift", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "mode-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [path, source, held] = ["場面.json", "input", "held"].map(name => join(root, name));
  writeFileSync(path, fixture());
  writeFileSync(source, mode3(fixture()));
  const before = fingerprint(path), after = fingerprint(source);
  replace(path, source, held, before, after, false);
  assert.deepEqual(readFileSync(held), fixture());
  writeFileSync(source, "conflict");
  assert.throws(() => replace(path, held, source, after, before, false));
  assert.equal(readFileSync(source, "utf8"), "conflict");
  const retired = join(root, "retired");
  replace(path, held, retired, after, before, false);
  assert.deepEqual(readFileSync(path), fixture());
  writeFileSync(path, "external edit");
  assert.throws(() => replace(path, retired, held, before, after, false));
  assert.equal(readFileSync(path, "utf8"), "external edit");
});
