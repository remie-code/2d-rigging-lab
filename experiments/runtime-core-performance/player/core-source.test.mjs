import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { sha256 } from "../bench/measure.mjs";
import { base, prepareCore } from "./core-source.mjs";

const path = "packages/runtime-core/src/rig-control-transform.ts";
const unused = "packages/runtime-core/src/unused.ts";
const excluded = "packages/runtime-core/src/example.test.ts";
const id = file => resolve(import.meta.dirname, "../../..", file).replaceAll("\\", "/");
const index = id("packages/runtime-core/src/index.ts");
const snapshot = {
  head: "test", files: [
    { status: "M", path }, { status: "M", path: unused }, { status: "?", path: excluded }
  ]
};
const generate = (plugin, ids, modules = {}) =>
  plugin.generateBundle.call({ getModuleIds: () => ids }, {}, { chunk: { modules } });

test("same hook supplies candidate or pinned source, and identifies unused modules and tests", () => {
  for (const baseline of [true, false]) {
    const shown = [];
    const source = prepareCore(baseline, snapshot, file => "current " + file, file => {
      shown.push(file);
      return "original " + file;
    });
    const main = source.plugin("main"), preload = source.plugin("preload");
    const code = (baseline ? "original " : "current ") + path;
    assert.deepEqual(shown, baseline ? [path, unused] : []);
    assert.equal(main.load(index), null);
    generate(main, []);
    assert.equal(preload.load(id(path)), code);
    generate(preload, [index, id(path)], { [id(path)]: { renderedLength: 20 } });
    const result = source.finish(snapshot);
    assert.equal(result.base, base);
    assert.equal(result.mode, baseline ? "baseline" : "candidate");
    assert.deepEqual(result.excludedTests, [{ status: "?", path: excluded }]);
    assert.deepEqual(result.changes[0], {
      path, candidateSha256: sha256("current " + path), selectedSha256: sha256(code),
      loadedBy: ["preload"], renderedBy: ["preload"]
    });
    assert.deepEqual(result.changes[1].loadedBy, []);
    assert.deepEqual(result.changes[1].renderedBy, []);
  }
});

test("reject unsupported changes, missing hook coverage, and edits during a build", () => {
  for (const status of ["?", "A", "D", "R", "T"]) {
    assert.throws(() => prepareCore(true, { files: [{ status, path }] }), /Unsupported Core change/);
  }
  assert.throws(() => prepareCore(true, {
    files: [{ status: "M", path: "packages/runtime-core/package.json" }]
  }), /Unsupported Core change/);
  let candidate = "new";
  const source = prepareCore(true, snapshot, () => candidate, () => "old");
  const preload = source.plugin("preload");
  assert.throws(() => preload.load(id(excluded)), /Unexpected Core resolution/);
  assert.throws(() => preload.load(id(path.replace(".ts", ".js"))), /Unexpected Core resolution/);
  assert.throws(() => generate(preload, []), /Missing Core entry/);
  assert.throws(() => generate(preload, [index, id(path)]), /hook bypassed/);
  assert.throws(() => source.finish(snapshot), /Missing Core hook verification/);
  generate(source.plugin("main"), []);
  preload.load(id(path));
  generate(preload, [index, id(path)]);
  assert.throws(() => source.finish({ ...snapshot, files: [] }), /Core changed/);
  candidate = "changed";
  assert.throws(() => source.finish(snapshot), /Core changed/);
});
