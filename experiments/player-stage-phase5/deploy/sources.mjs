// Run without arguments before a build. Record only if the post-build digest
// matches that first scan. Verify the ledger against current production sources.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pinned } from "./inspection.mjs";

const repo = resolve(import.meta.dirname, "../../..");
const player = "apps/runtime-player";
const roots = [player, ...["contracts", "package-format", "render-core", "render-webgl2", "runtime-core"]
  .map(name => "packages/" + name)];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function checked(path, dir = false) {
  const stat = lstatSync(path);
  assert.equal(realpathSync.native(path), path);
  assert.ok(dir ? stat.isDirectory() : stat.isFile() && stat.nlink === 1);
  return path;
}

function sources() {
  const names = ["pnpm-lock.yaml", player + "/electron.vite.config.ts", player + "/build/icon.ico",
    ...roots.map(name => name + "/package.json")];
  function visit(relative) {
    for (const item of readdirSync(checked(join(repo, relative), true), { withFileTypes: true })) {
      const name = relative + "/" + item.name;
      if (item.isDirectory()) visit(name);
      else if (!/\.test(?:-support)?\./.test(item.name)) names.push(name);
    }
  }
  for (const root of roots) visit(root + "/src");
  const hash = createHash("sha256");
  const files = {};
  for (const name of names.sort()) {
    files[name] = sha(readFileSync(checked(join(repo, name))));
    hash.update(name + "\0").update(Buffer.from(files[name], "hex"));
  }
  return { source: hash.digest("hex"), files };
}

const [action, inspection, manifest, digest, ...rest] = process.argv.slice(2);
const { source, files } = sources();
const summary = { source, files: Object.keys(files).length };
if (action) {
  assert.ok(!rest.length && ["--record", "--verify"].includes(action));
  assert.match(inspection, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  const root = checked(join(repo, player, "local/Phase5/deploy", inspection), true);
  const { candidateName, productionManifestSha256 } = pinned(join(root, "inspection/manifest.json"), manifest);
  const data = { inspection, manifest, candidateName, productionManifestSha256, source, files };
  const path = join(root, "source-inputs.json");
  const bytes = Buffer.from(JSON.stringify(data, null, 2) + "\n");
  if (action === "--record") {
    assert.equal(source, digest);
    writeFileSync(path, bytes, { flag: "wx" });
  }
  const ledger = action === "--record" ? sha(bytes) : digest;
  assert.deepEqual(pinned(path, ledger), data);
  summary.ledger = ledger;
}
console.log(JSON.stringify(summary));
