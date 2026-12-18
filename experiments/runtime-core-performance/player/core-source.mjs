import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { sha256 } from "../bench/measure.mjs";

export const base = "4e78939dab6509ab11e4104246ab7171b1980848";
const root = resolve(import.meta.dirname, "../../..");
const core = "packages/runtime-core/";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const read = path => readFileSync(join(root, path), "utf8");

function inventory() {
  const changes = git("diff", "--no-renames", "--name-status", "-z", base, "--", core).split("\0");
  const untracked = git("ls-files", "--others", "--exclude-standard", "-z", "--", core);
  // Ignored compiled .js siblings in src/ would shadow the matching .ts in Vite.
  const ignored = git("ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", core + "src/");
  const files = [];
  for (let i = 0; i < changes.length - 1; i += 2) {
    files.push({ status: changes[i], path: changes[i + 1] });
  }
  for (const path of (untracked + ignored).split("\0").filter(Boolean)) files.push({ status: "?", path });
  return { head: git("rev-parse", "HEAD").trim(), files };
}

export function prepareCore(baseline, snapshot = inventory(), current = read,
  original = path => git("show", base + ":" + path)) {
  const sources = new Map();
  const excludedTests = [];
  for (const { path, status } of snapshot.files) {
    if (path.endsWith(".test.ts")) {
      excludedTests.push({ path, status });
      continue;
    }
    if (status !== "M" || !path.startsWith(core + "src/") || !path.endsWith(".ts")) {
      throw new Error("Unsupported Core change: " + status + " " + path);
    }
    const candidate = current(path);
    const code = baseline ? original(path) : candidate;
    sources.set(path, {
      code, evidence: {
        path, candidateSha256: sha256(candidate), selectedSha256: sha256(code),
        loadedBy: [], renderedBy: []
      }
    });
  }

  function sourcePath(id) {
    if (!isAbsolute(id)) return null;
    const path = relative(root, id.split("?")[0]).split(sep).join("/");
    if (path.includes("/@private-2d-rigging-lab/runtime-core/") ||
        (path.startsWith(core + "src/") && (!path.endsWith(".ts") || path.endsWith(".test.ts")))) {
      throw new Error("Unexpected Core resolution: " + id);
    }
    return path;
  }
  const verified = new Set();
  function plugin(entry) {
    const loaded = new Set();
    return {
      name: "stage-core-source", enforce: "pre",
      load(id) {
        const item = sources.get(sourcePath(id));
        if (!item) return null;
        loaded.add(id);
        if (!item.evidence.loadedBy.includes(entry)) item.evidence.loadedBy.push(entry);
        return item.code;
      },
      generateBundle(_, bundle) {
        let coreEntry = false;
        for (const id of this.getModuleIds()) {
          const path = sourcePath(id);
          if (path === core + "src/index.ts") coreEntry = true;
          if (sources.has(path) && !loaded.has(id)) throw new Error("Core hook bypassed: " + id);
        }
        if (entry === "preload" && !coreEntry) throw new Error("Missing Core entry in preload");
        for (const chunk of Object.values(bundle)) {
          for (const [id, module] of Object.entries(chunk.modules ?? {})) {
            const item = sources.get(sourcePath(id));
            if (item && module.renderedLength > 0 && !item.evidence.renderedBy.includes(entry)) {
              item.evidence.renderedBy.push(entry);
            }
          }
        }
        verified.add(entry);
      }
    };
  }

  function finish(after = inventory()) {
    if (!verified.has("main") || !verified.has("preload")) throw new Error("Missing Core hook verification");
    if (JSON.stringify(snapshot) !== JSON.stringify(after) ||
        [...sources.values()].some(({ evidence }) => sha256(current(evidence.path)) !== evidence.candidateSha256)) {
      throw new Error("Core changed during build");
    }
    return {
      mode: baseline ? "baseline" : "candidate", base, head: snapshot.head, excludedTests,
      changes: [...sources.values()].map(item => item.evidence)
    };
  }
  return { plugin, finish };
}
