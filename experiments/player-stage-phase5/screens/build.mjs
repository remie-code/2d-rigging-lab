import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { outputDirectory } from "./capture.mjs";

const player = new URL("../../../apps/runtime-player/package.json", import.meta.url);
const cli = join(dirname(createRequire(player).resolve("electron-vite/package.json")), "bin/electron-vite.js");

// Run the normal build with a freshly-created, isolated output directory.
// Only control/settings and local bundled assets are exposed to Chromium.
export async function buildPlayer() {
  const dir = await outputDirectory("build");
  console.log("Isolated build", dir);
  execFileSync(process.execPath, [cli, "build", "--outDir", dir], {
    cwd: dirname(fileURLToPath(player)), windowsHide: true, stdio: "inherit"
  });
  const files = new Map();
  const root = join(dir, "renderer");
  for (const surface of ["control", "settings"]) {
    files.set("/" + surface + "/index.html", {
      body: await readFile(join(root, surface, "index.html")), contentType: "text/html; charset=utf-8"
    });
  }
  const types = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2",
    ".svg": "image/svg+xml", ".png": "image/png" };
  for (const item of await readdir(join(root, "assets"), { withFileTypes: true })) {
    const contentType = types[extname(item.name)];
    if (item.isFile() && contentType) {
      files.set("/assets/" + item.name, { body: await readFile(join(root, "assets", item.name)), contentType });
    }
  }
  return { dir, files };
}
