// Regenerate the private W0 renderer inputs offline from a local r844 workspace.
const { mkdirSync, writeFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { join, resolve } = require("node:path");
const { serialize } = require("node:v8");
const root = resolve(__dirname, "../../../..");
const { buildSync } = createRequire(require.resolve(join(root, "apps/runtime-player/node_modules/vite")))("esbuild");

async function prepare(workspace, destination) {
  if (!workspace || !destination) throw Error("Usage: node prepare.cjs <workspace> <new renderer directory>");
  const output = resolve(destination);
  mkdirSync(output);
  const scene = join(output, "scene.cjs");
  buildSync({
    stdin: {
      contents: [
        'export { loadAuthoringPackageDirectory } from "./package-directory-io.ts";',
        'export { evaluatePerceptionSnapshot } from "./perception/evaluation-adapter.ts";',
        'export { createPerceptionRenderScene } from "./perception/render-scene-adapter.ts";'
      ].join("\n"),
      resolveDir: join(root, "apps/authoring-host/src")
    },
    outfile: scene, bundle: true, platform: "node", format: "cjs"
  });
  const { loadAuthoringPackageDirectory, evaluatePerceptionSnapshot, createPerceptionRenderScene } = require(scene);
  const { session } = await loadAuthoringPackageDirectory(resolve(workspace));
  if (session.packageRevision !== 844) throw Error("Expected r844");
  const { graph, snapshot } = evaluatePerceptionSnapshot(session);
  const template = createPerceptionRenderScene({ session, graph, snapshot });
  writeFileSync(join(output, "model.bin"), serialize({ graph, template }));
  buildSync({
    entryPoints: [join(__dirname, "view.js")], outfile: join(output, "bundle.js"),
    bundle: true, platform: "browser", format: "cjs", external: ["electron"],
    define: { "process.env.NODE_ENV": '"production"' }
  });
  writeFileSync(join(output, "page.html"),
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>Local motion comparison</title>`);
}

prepare(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
