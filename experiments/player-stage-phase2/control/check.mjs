// From the repository root, after a development build of apps/runtime-player:
// node experiments/player-stage-phase2/control/check.mjs --run
// Append --fail-input-check to reject the first physiology status request per role.
// Omit --run to prepare only. All captures, credentials and data stay under local/.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const root = import.meta.dirname;
const player = resolve(root, "../../../apps/runtime-player");
const requirePlayer = createRequire(join(player, "package.json"));
const { _electron, expect } = createRequire(resolve(root, "../../../apps/editor/package.json"))("@playwright/test");
const local = join(root, "local");
await mkdir(local, { recursive: true });
const dir = await mkdtemp(join(local, "check-"));
console.log(dir);

// Bundle the same small, transparent export as the Stage migration tests.
await requirePlayer("vite").build({
  root, configFile: false, logLevel: "warn",
  build: {
    ssr: true, target: "es2023", outDir: dir, emptyOutDir: false,
    lib: { entry: join(player, "src/main/stage/selection/stage-export.test-support.ts"), formats: ["cjs"] },
    rollupOptions: { output: { entryFileNames: "fixture.cjs" } }
  },
  ssr: { noExternal: true }
});
const { writeStageExport } = requirePlayer(join(dir, "fixture.cjs"));
const empty = join(dir, "empty");
const fixture = join(dir, "synthetic");
await mkdir(empty);
await writeStageExport(fixture);
if (process.argv[2] !== "--run") process.exit(0);

const out = join(dir, "out");
await cp(join(player, "out"), out, { recursive: true });
await writeFile(join(dir, "package.json"), JSON.stringify({ type: "module" }));
const launcher = join(dir, "launcher.mjs");
const failInputCheck = process.argv.includes("--fail-input-check");
// Suppress desktop windows and native dialogs, as in capture-speech-motion.
// Verify Electron's initial userData path before importing any player code.
await writeFile(launcher, [
  'import { app, BrowserWindow, dialog, ipcMain } from "electron";',
  'import { resolve } from "node:path";',
  'if (resolve(app.getPath("userData")) !== process.env.CHECK_PROFILE) app.exit(1);',
  'else {',
  '  BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive = () => {};',
  '  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });',
  '  dialog.showErrorBox = (_, text) => { console.error(text); app.exit(1); };',
  ...(failInputCheck ? [
    '  const handle = ipcMain.handle.bind(ipcMain);',
    '  globalThis.inputCheckAttempts = 0;',
    '  ipcMain.handle = (channel, handler) => {',
    '    if (channel !== "runtime-player:physiology:get-status") return handle(channel, handler);',
    '    return handle(channel, async (...args) => {',
    '      if (++globalThis.inputCheckAttempts === 1) throw new Error("Isolated input check failure");',
    '      return handler(...args);',
    '    });',
    '  };'
  ] : []),
  '  await import("./out/main/main.js");',
  '}'
].join("\n"));
const assets = join(out, "renderer/assets");
const controlScript = (await readdir(assets)).find(file => /^control-.*\.js$/.test(file));
const sha256 = async path => createHash("sha256").update(await readFile(path)).digest("hex");
const report = {
  failInputCheck,
  mainSha256: await sha256(join(out, "main/main.js")),
  controlScript, controlSha256: await sha256(join(assets, controlScript)),
  roles: []
};
const sizes = [[1040, 760], [820, 620]];
const byButton = (where, name) => where.getByRole("button", { name, exact: true });
const byPanel = (page, name) => page.getByRole("heading", { name, exact: true }).locator("..");

async function exercise(role) {
  const profile = "visual-" + randomUUID();
  const userData = join(dir, role);
  const result = { role, profile, captures: [], errors: [] };
  report.roles.push(result);
  await mkdir(userData);
  const env = { ...process.env, CHECK_PROFILE: userData };
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath: requirePlayer("electron"), cwd: dir, env,
    args: [launcher, "--user-data-dir=" + userData, "--profile=" + profile, "--role=" + role,
      "--disable-gpu", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows"],
    timeout: 20000
  });
  let page;
  try {
    await expect.poll(() => {
      page = app.windows().find(p => p.url().endsWith("/control/index.html"));
      return !!page;
    }, { timeout: 15000 }).toBe(true);
    page.setDefaultTimeout(8000);
    const window = await app.browserWindow(page);
    const slot = await app.evaluate(({ app }) => app.getPath("userData"));
    assert.equal(slot, join(userData, "slots", profile));
    const characters = byPanel(page, "Character & Model");
    const outputs = byPanel(page, "Outputs");
    const details = byPanel(page, "Browser Source Output");
    const nav = page.locator("nav");
    const browserUrl = details.locator("dd").first();
    const register = byButton(characters, "Choose Export & Register");
    const show = byButton(characters, "Show on Stage");
    const stop = byButton(outputs, "Stop Browser Source");
    const start = byButton(outputs, "Start Browser Source");
    const copy = byButton(details, "Copy URL");

    async function capture(name, [width, height], anchor) {
      await window.evaluate((win, size) => win.setSize(...size), [width, height]);
      await expect.poll(() => window.evaluate(win => win.getSize())).toEqual([width, height]);
      await page.evaluate(() => document.fonts.ready);
      if (anchor) await anchor.evaluate(node => node.scrollIntoView({ block: "start" }));
      else await page.evaluate(() => scrollTo(0, 0));
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      const layout = await page.evaluate(() => {
        const doc = document.documentElement;
        const nav = document.querySelector("nav");
        const clipped = Array.from(document.querySelectorAll("header, h1, section, dd, button, button span, [aria-live]"))
          .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
          .map(node => [node.tagName, node.scrollWidth - node.clientWidth, node.innerText.slice(0, 25)]);
        return {
          viewport: [innerWidth, innerHeight], overflow: doc.scrollWidth - doc.clientWidth,
          scrollY, maxScroll: doc.scrollHeight - innerHeight,
          navOverflow: nav.scrollWidth - nav.clientWidth, navScroll: nav.scrollLeft, clipped
        };
      });
      const file = [role, width, name].join("-") + ".png";
      result.captures.push({ file, ...layout });
      // Hidden Electron windows need an explicit compositor capture. CDP's
      // screenshot request can otherwise wait forever for the next repaint.
      const png = await window.evaluate(async win => {
        const image = await win.capturePage(undefined, { stayHidden: true });
        return image.toPNG().toString("base64");
      });
      assert(png, "Empty capture from the hidden Control window");
      await writeFile(join(dir, file), Buffer.from(png, "base64"));
      console.log(file, layout.overflow, layout.clipped);
    }
    async function both(name, anchor) {
      for (const size of sizes) await capture(name, size, anchor);
    }
    async function choose(directory) {
      await app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
      }, directory);
    }
    await expect(page.locator("header")).toContainText(role === "trackingHost" ? "Tracking Host" : "Autonomous Host");
    const rolePanel = byPanel(page, role === "trackingHost" ? "Input Source" : "Physiology");
    const header = page.locator("header");
    if (failInputCheck) {
      const retry = byButton(page, "Retry Input Check");
      await expect(retry).toBeEnabled();
      await expect(header).toContainText("Input unknown");
      await expect(byButton(header, "Look Forward")).toHaveCount(0);
      await expect(rolePanel).toHaveCount(0);
      await expect(byButton(header, "Open Export")).toBeEnabled();
      await expect(byPanel(page, "Model")).toBeVisible();
      await expect(outputs).toContainText("Running");
      await both("input-failure");
      await byButton(characters, "Refresh Shared List").click();
      await characters.getByRole("textbox", { name: "Character name" }).fill("Test Character");
      await characters.getByRole("textbox", { name: "2D model name" }).fill("Studio Outfit");
      await expect(register).toBeEnabled();
      await stop.click();
      await expect(outputs.getByRole("region", { name: "Browser Source" })).toContainText("Stopped");
      await both("input-failure-controls", characters);
      await start.click();
      await expect(outputs).toContainText("Running");
      await byButton(nav, "Stage").click();
      await expect(copy).toBeEnabled();
      await expect(retry).toBeEnabled();
      await byButton(nav, "Overview").click();
      result.attemptsBeforeRetry = await app.evaluate(() => globalThis.inputCheckAttempts);
      assert.equal(result.attemptsBeforeRetry, 1);
      await retry.click();
      await expect(rolePanel).toBeVisible();
      await expect(retry).toHaveCount(0);
      await expect(header).not.toContainText("Input unknown");
      result.attemptsAfterRetry = await app.evaluate(() => globalThis.inputCheckAttempts);
      assert.equal(result.attemptsAfterRetry, 2);
    }
    await expect(rolePanel).toBeVisible();
    await expect(header).not.toContainText("Checking");
    await expect(byButton(header, "Look Forward")).toHaveCount(role === "trackingHost" ? 1 : 0);
    await expect(register).toBeDisabled();
    await expect(stop).toBeEnabled();
    await expect(outputs).toContainText("Running");
    await expect(outputs).toContainText("RiggingLab-Stage-" + profile);
    await expect(byButton(outputs, "Start Spout2")).toBeEnabled();
    await both("overview");
    await both("panels", characters);
    await both("role", rolePanel);
    await byButton(characters, "Refresh Shared List").click();
    await characters.getByRole("textbox", { name: "Character name" }).fill("Test Character");
    await characters.getByRole("textbox", { name: "2D model name" }).fill("Studio Outfit");
    await choose(empty);
    await register.click();
    await expect(characters).toContainText("Choose a valid Runtime Export");
    await both("invalid", characters);
    await choose(fixture);
    await byButton(characters, "Retry Registration").click();
    await expect(characters).toContainText("This export is in the shared list");
    await expect(characters).toContainText("None");
    await both("registered", characters);
    await show.click();
    await expect(characters).toContainText("Test Character / Studio Outfit");
    await expect(show).toBeEnabled();
    await both("selected", characters);
    await byButton(nav, "Live Controller").click();
    await expect(byPanel(page, "Motion Safety")).toBeVisible();
    if (role === "autonomousHost") {
      await expect(byButton(page, "Look Forward")).toHaveCount(0);
      await expect(byPanel(page, "Motion Safety")).toContainText("Driven by Physiology");
    } else {
      await expect(byPanel(page, "Recenter")).toBeVisible();
    }
    await both("live", byPanel(page, "Motion Safety"));
    if (role === "autonomousHost") {
      for (const name of ["Input", "Mapping"]) {
        await byButton(nav, name).click();
        await expect(byPanel(page, name)).toContainText("No tracking input on this host");
        await both(name.toLowerCase());
      }
    }
    await byButton(nav, "Stage").click();
    await expect(copy).toBeEnabled();
    const url = new URL(await browserUrl.innerText());
    assert.equal(url.hostname, "127.0.0.1");
    assert(!["17308", "17309", ""].includes(url.port));
    result.browserPort = Number(url.port);
    await both("url", details);
    await both("copy", copy);
    await byButton(nav, "Overview").click();
    await stop.click();
    await expect(start).toBeEnabled();
    await expect(outputs.getByRole("region", { name: "Browser Source" })).toContainText("Stopped");
    await both("stopped", outputs);
    await byButton(nav, "Stage").click();
    await expect(copy).toBeDisabled();
    await expect(browserUrl).not.toContainText("http:");
    const overview = byButton(details, "Open Overview");
    await expect(overview).toBeEnabled();
    await both("offline", details);
    await both("disabled", copy);
    await overview.click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await start.click();
    await expect(stop).toBeEnabled();
    await expect(outputs).toContainText("Running");
    await expect(outputs.getByRole("region", { name: "Spout2" })).toContainText("Stopped");
    await both("resumed", outputs);
    await byButton(nav, "Stage").click();
    await expect(copy).toBeEnabled();
    assert((await browserUrl.innerText()) === url.href, "The isolated URL changed after restart");
    await byButton(nav, "Overview").click();
    await expect(characters).toContainText("Test Character / Studio Outfit");
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight))).toBeLessThan(2);
    result.completed = true;
  } catch (error) {
    if (page) await page.screenshot({ path: join(dir, role + "-error.png"), timeout: 3000 }).catch(() => {});
    result.errors.push(error.message);
    console.error(role, error.message);
  } finally {
    try {
      if (page) result.errors.push(...(await page.pageErrors()).map(error => error.message));
    } finally {
      await app.close();
    }
  }
}

try {
  const roles = process.argv.includes("--tracking-only") ? ["trackingHost"] : ["trackingHost", "autonomousHost"];
  for (const role of roles) await exercise(role);
} finally {
  await writeFile(join(dir, "report.json"), JSON.stringify(report, null, 2));
}
for (const result of report.roles) {
  assert(result.completed && result.errors.length === 0, "See report.json for " + result.role);
  assert(result.captures.every(capture => capture.overflow === 0 && !capture.clipped.length), "See layout in report.json");
}
