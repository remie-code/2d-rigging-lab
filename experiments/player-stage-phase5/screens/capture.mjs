import { mkdir, mkdtemp, realpath, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { windows, reference, sample, relative } from "./reference.mjs";
import { assess, report } from "./compare.mjs";

const editor = createRequire(new URL("../../../apps/editor/package.json", import.meta.url));
const player = fileURLToPath(new URL("../../../apps/runtime-player/", import.meta.url));
const origin = "https://fixture.invalid";

// No file: loads, loopback server, persistent browser profile or Electron preload.
// W2 supplies the matching control or settings document and bundled assets from memory.
export async function fixturePage(browser, { files, install, setup, size, scale, context }) {
  const isolated = await browser.newContext({
    viewport: { width: size[0], height: size[1] }, deviceScaleFactor: scale,
    offline: true, serviceWorkers: "block", acceptDownloads: false
  });
  try {
    const page = await isolated.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.name));
    await isolated.routeWebSocket("**/*", socket => { errors.push("WebSocket"); return socket.close(); });
    await isolated.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      const asset = files.get(url.pathname);
      if (request.method() !== "GET" || url.origin !== origin || url.search || !asset) {
        errors.push("unexpected request");
        return route.abort();
      }
      return route.fulfill({ ...asset, headers: {
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
          "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; base-uri 'none'"
      } });
    });
    // One init script ensures settings fixtures extend the basic bridge before React mounts.
    if (setup) await page.addInitScript({
      content: `(${install})(${JSON.stringify(context)});\n(${setup})(${JSON.stringify(context)});`
    });
    else await page.addInitScript(install, context);
    await page.goto(origin + "/" + context.surface + "/index.html");
    return { page, errors };
  } catch (error) {
    await isolated.close();
    throw error;
  }
}

async function readLayout(page, selectors) {
  return page.evaluate(async selectors => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, img => img.decode()));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const rects = {}, styles = {}, issues = [];
    const root = document.documentElement;
    if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) issues.push("document-scroll");
    const box = node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    };
    for (const [key, selector] of Object.entries(selectors)) {
      const matches = document.querySelectorAll(selector);
      if (matches.length !== 1) {
        issues.push("missing-or-duplicate " + key);
        continue;
      }
      const node = matches[0];
      const style = getComputedStyle(node);
      const [x, y, w, h] = rects[key] = box(node);
      let background = style.backgroundColor;
      for (let parent = node.parentElement; parent && background === "rgba(0, 0, 0, 0)"; parent = parent.parentElement)
        background = getComputedStyle(parent).backgroundColor;
      styles[key] = { background, color: style.color, font: style.fontSize };
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
          w <= 0 || h <= 0) issues.push("hidden " + key);
      if (x < 0 || y < 0 || x + w > innerWidth || y + h > innerHeight) issues.push("viewport " + key);
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        const [px, py, pw, ph] = box(parent);
        const css = getComputedStyle(parent);
        if ((css.overflowX !== "visible" && (x < px || x + w > px + pw)) ||
            (css.overflowY !== "visible" && (y < py || y + h > py + ph))) {
          issues.push("ancestor-clips " + key);
          break;
        }
      }
      if (document.activeElement === node) styles[key].focused = true;
    }
    return { rects, styles, issues, viewport: [innerWidth, innerHeight], scale: devicePixelRatio };
  }, selectors);
}

export async function outputDirectory(prefix) {
  if (!["build", "synthetic", "renderer"].includes(prefix)) throw new Error("Unknown output");
  const base = await realpath(player);
  let dir = base;
  for (const part of ["local", "Phase5", "screens"]) {
    dir = join(dir, part);
    await mkdir(dir, { recursive: true });
    if (await realpath(dir) !== dir) throw new Error("Output redirection");
  }
  return mkdtemp(join(dir, prefix + "-"));
}

// Show native screenshot pixels side by side, with no UI drawn by the test.
async function pair(reader, out, rows) {
  const [left, right] = rows;
  if (left.id !== "host" || right.id !== "cohost" || left.scale !== right.scale)
    throw new Error("Expected two matching window scales");
  const gap = Math.round(16 * left.scale);
  const images = await Promise.all([left, right].map(async row =>
    (await readFile(join(out, row.file))).toString("base64")));
  await reader.setViewportSize({
    width: left.pixels[0] + right.pixels[0] + 3 * gap, height: Math.max(left.pixels[1], right.pixels[1]) + 2 * gap
  });
  await reader.setContent(`<style>body{background:#0e1014;display:flex;align-items:flex-start;gap:${gap}px;margin:${gap}px}</style>` +
    images.map(data => `<img src="data:image/png;base64,${data}">`).join(""));
  await reader.evaluate(() => Promise.all([...document.images].map(img => img.decode())));
  await writeFile(join(out, "main.png"), await reader.screenshot(), { flag: "wx" });
}

// capture is serial, with a fresh context and bridge for each case.
export async function run(cases, { synthetic = false, sharePair = false } = {}) {
  if (!cases.length) throw new Error("No cases");
  const out = await outputDirectory(synthetic ? "synthetic" : "renderer");
  const cache = join(homedir(), "AppData/Local/ms-playwright");
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH = cache;
  const browser = await editor("@playwright/test").chromium.launch({
    headless: true, args: ["--disable-background-networking", "--disable-gpu", "--disable-webgl"]
  });
  const rows = [];
  try {
    const reader = await browser.newPage({ offline: true });
    const refs = new Map();
    for (const { id, state, scale = 1, files, install, setup, prepare, verify, selectors, size = windows[id].size,
      commonOnly = false, partner = windows[id].partner } of cases) {
      const spec = windows[id];
      if (!refs.has(id)) refs.set(id, await reference(reader, spec));
      const ref = structuredClone(refs.get(id));
      ref.partner = partner;
      if (commonOnly && ref.image !== "main") {
        delete ref.rects.action;
        delete ref.points.action;
        delete ref.colors.action;
        ref.label = "W2 共通部分のみ";
      }
      const context = { surface: spec.image === "main" ? "control" : "settings",
        capabilities: { tracking: !partner, channel: partner } };
      const { page, errors } = await fixturePage(browser, { files, install, setup, size, scale, context });
      try {
        await prepare(page);
        const identity = await page.evaluate(() => window.runtimePlayer.windows.getContext());
        if (identity.surface !== context.surface || identity.capabilities.tracking !== context.capabilities.tracking ||
            identity.capabilities.channel !== context.capabilities.channel) throw new Error("Wrong surface or role");
        const layout = await readLayout(page, selectors);
        const png = await page.screenshot({ animations: "disabled", caret: "hide", scale: "device" });
        const file = `${rows.length + 1}.png`;
        await writeFile(join(out, file), png, { flag: "wx" });
        const points = {};
        for (const [key, [x, y]] of Object.entries(spec.points)) {
          const region = layout.rects[key];
          if (!region) continue;
          const [u, v] = relative([x, y, 0, 0], spec.rects[key]);
          const px = Math.round((region[0] + region[2] * u) * layout.scale);
          const py = Math.round((region[1] + region[3] * v) * layout.scale);
          if (px >= 4 && py >= 4 && px + 4 < size[0] * scale && py + 4 < size[1] * scale)
            points[key] = [px, py];
        }
        const raster = await sample(reader, png, points);
        const operations = await verify?.(page);
        const row = { id, state, file, ref, ...layout, ...raster, points, operations };
        row.issues.push(...errors);
        assess(row, rows, size, scale);
        rows.push(row);
      } finally {
        await page.context().close();
      }
    }
    if (sharePair) await pair(reader, out, rows);
  } finally {
    await browser.close();
  }
  const save = (name, text) => writeFile(resolve(out, name), text, { flag: "wx" });
  await save("measurements.json", JSON.stringify({ synthetic, rows }, null, 2) + "\n");
  await save("index.html", report(rows, synthetic));
  return { out, rows };
}
