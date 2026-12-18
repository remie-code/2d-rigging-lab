// Dedicated lifecycle check. No model, connection, automatic input or output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildPlayer } from "./build.mjs";

const { _electron } = createRequire(new URL("../../../apps/editor/package.json", import.meta.url))("@playwright/test");
const executablePath = createRequire(new URL("../../../apps/runtime-player/package.json", import.meta.url))("electron");
const matrix = process.env.PHASE5_SCREEN_MATRIX === "1";

async function until(check, message) {
  const end = Date.now() + 15000;
  do {
    const value = await check();
    if (value) return value;
    await delay(75);
  } while (Date.now() < end);
  throw Error(message);
}

async function save(path, data) {
  await writeFile(path, JSON.stringify(data), { flag: "wx" });
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), data);
}

async function setup(dir, role, previous, forceScale) {
  const profile = previous?.profile ?? "test-" + randomUUID();
  const data = join(dir, "data");
  const slot = join(data, "slots", profile);
  const receivePort = previous?.receivePort ?? randomInt(52000, 65536);
  if (!previous) {
    await mkdir(join(slot, "outputs"), { recursive: true });
    await mkdir(join(slot, "channel"));
  }
  const verify = async (name, value) => {
    const file = join(slot, name);
    if (previous) assert.deepEqual(JSON.parse(await readFile(file, "utf8")), value);
    else await save(file, value);
  };
  const off = { version: 1, enabled: false };
  for (const relative of ["outputs/browser.json", "outputs/spout2.json", "channel/auto-open.json"])
    await verify(relative, off);
  await verify("input-preferences.json", {
    version: 1, autoReceive: false, motionMirror: true, receivePort, iphoneHost: ""
  });
  const env = { APPDATA: slot, LOCALAPPDATA: slot, TEMP: slot, TMP: slot };
  for (const key of ["SystemRoot", "WINDIR", "PATH", "PATHEXT", "COMSPEC", "ProgramFiles", "ProgramFiles(x86)",
    "ProgramData", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "USERPROFILE", "USERNAME", "USERDOMAIN"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const app = await _electron.launch({
    executablePath, cwd: dir, env, timeout: 25000,
    args: [dir, "--user-data-dir=" + data, "--profile=" + profile, "--role=" + role,
      ...forceScale ? ["--force-device-scale-factor=" + forceScale] : [],
      "--remote-debugging-address=127.0.0.1", "--disable-background-networking", "--disable-gpu", "--disable-webgl"]
  });
  return { app, slot, lock: join(slot, "slot.lock"), role, child: app.process(), profile, receivePort,
    forceScale, restart: Boolean(previous) };
}

async function stopped(page, host) {
  await page.waitForFunction(async host => {
    const api = window.runtimePlayer;
    const output = await api.outputs.getStatus();
    const selection = await api.characters.read();
    return [output.spout2, output.browser].every(item => !item.enabled && item.state === "stopped" &&
        !item.settingsError && !item.error) && !selection.status.displayedModelId &&
      (host ? (await api.inputPreferences.getStatus()).preferences.autoReceive === false &&
          (await api.input.getStatus()).connectionState === "idle"
        : (await api.channel.getStatus()).autoOpen === false && (await api.channel.getStatus()).connection.kind === "closed");
  }, host, { timeout: 5000 });
}

const pages = (app, surface) => app.windows().filter(page => !page.isClosed() &&
  page.url().endsWith("/" + surface + "/index.html"));
const click = (page, label) => page.getByRole("button", { name: label, exact: true }).click({ timeout: 6000 });

async function measure(session, page, surface, compact = false) {
  const geometry = await (await session.app.browserWindow(page)).evaluate(win => {
    const size = ({ width, height }) => [width, height];
    const { x, y } = win.getBounds();
    return { position: [x, y], bounds: size(win.getBounds()), content: size(win.getContentBounds()) };
  });
  const layout = await page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.documentElement;
    return { viewport: [innerWidth, innerHeight], scroll: [root.scrollWidth, root.scrollHeight],
      scale: devicePixelRatio };
  });
  const expected = surface === "control" ? [440, session.role === "trackingHost" ? 332 : 256] :
    compact ? [820, 560] : [1000, 656];
  const result = { surface, role: session.role, restart: session.restart, forceScale: session.forceScale ?? null,
    ...geometry, ...layout, expected };
  console.log(JSON.stringify(result));
  session.metrics.push(result);
}

async function checkWindows(session) {
  const { app, slot, lock, child, role } = session;
  const host = role === "trackingHost";
  const control = await until(() => pages(app, "control")[0], "Control missing");
  session.control = control;
  const identity = await app.evaluate(({ app }) => ({
    slot: app.getPath("userData"), pid: process.pid, parent: process.ppid
  }));
  // On Windows Playwright can return its shell rather than the Electron PID.
  assert.equal(identity.slot, slot);
  assert.ok(identity.pid === child.pid || identity.parent === child.pid);
  session.pid = identity.pid;
  const owner = JSON.parse(await readFile(lock, "utf8"));
  assert.equal(owner.pid, identity.pid);
  assert.equal(owner.role, role);
  await stopped(control, host);
  session.metrics = [];
  await control.getByTestId("player-stage").waitFor({ timeout: 5000 });
  await measure(session, control, "control");
  const controlWindow = await app.browserWindow(control);
  assert.equal(await controlWindow.evaluate(win => win.isMinimized()), false);
  assert.equal(pages(app, "settings").length, 0);
  const state = async () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(win => ({
    id: win.id, minimized: win.isMinimized(), settings: win.webContents.getURL().endsWith("/settings/index.html")
  })));
  await click(control, "設定");
  const settings = await until(() => pages(app, "settings")[0], "Settings did not open");
  await settings.getByTestId("settings-nav").waitFor({ timeout: 7000 });
  await measure(session, settings, "settings");
  const nav = settings.getByTestId("settings-nav");
  const names = ["キャラクター", ...host ? ["トラッキング"] : [], "動きの調整", "構図・配信枠", "外部連携", "診断"];
  assert.deepEqual(await nav.getByRole("button").allInnerTexts(), names);
  for (const name of names) {
    await click(nav, name);
    await settings.getByTestId("settings-body").getByRole("heading", { name, exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await nav.locator("[aria-current=page]").innerText(), name);
  }
  await stopped(control, host);
  session.metrics.at(-1).pages = names;
  if (matrix && !session.restart) {
    const win = await app.browserWindow(settings);
    await win.evaluate(win => win.setContentSize(820, 560));
    await settings.waitForFunction(() => innerWidth < 900, undefined, { timeout: 5000 });
    await measure(session, settings, "settings", true);
    const dimensions = [];
    for (const name of names) {
      await click(nav, name);
      await settings.getByTestId("settings-body").getByRole("heading", { name, exact: true }).waitFor({ timeout: 5000 });
      dimensions.push(await settings.evaluate(name => {
        const region = document.querySelector(".settings-scroll");
        const side = document.querySelector(".settings-sidebar");
        return { name, nav: side.getBoundingClientRect().width, overflow: region.scrollWidth - region.clientWidth,
          root: document.documentElement.scrollHeight - innerHeight };
      }, name));
    }
    session.metrics.at(-1).compactPages = dimensions;
    await stopped(control, host);
  }
  const first = (await state()).find(win => win.settings).id;
  await click(settings, "最小化");
  await until(async () => (await state()).some(win => win.id === first && win.minimized), "Settings not minimized");
  await click(control, "設定");
  await until(async () => (await state()).some(win => win.id === first && !win.minimized), "Settings not restored");
  assert.equal(pages(app, "settings").length, 1);
  assert.equal((await settings.pageErrors()).length, 0);
  await click(settings, "設定を閉じる");
  await until(() => settings.isClosed(), "Settings still alive");
  assert.equal(pages(app, "stage").length, 1);
  await stopped(control, host);
  await click(control, "最小化");
  await until(() => controlWindow.evaluate(win => win.isMinimized()), "Control not minimized");
  assert.equal(pages(app, "stage").length, 1);
  await controlWindow.evaluate(win => { win.restore(); });
  await until(async () => !await controlWindow.evaluate(win => win.isMinimized()), "Control not restored");
  await click(control, "設定");
  const reopened = await until(() => pages(app, "settings")[0], "Settings missing after reopen");
  await reopened.getByTestId("settings-nav").waitFor({ timeout: 7000 });
  assert.notEqual((await state()).find(win => win.settings).id, first);
  for (const page of [control, reopened]) assert.equal((await page.pageErrors()).length, 0);
  console.log(role, "isolated, outputs off, settings reuse/reopen, minimize/restore verified");
}

async function quit({ app, child, lock, role, control, pid }) {
  await click(control, "終了");
  await until(() => child.exitCode !== null || child.signalCode !== null, "Player did not exit");
  assert.equal(child.exitCode, 0);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  assert.equal(existsSync(lock), false);
  await until(() => app.windows().length === 0, "Window still present");
  console.log(role, "exit 0, lock released");
}

test("isolated Electron windows, roles coexist, no connections", async () => {
  const { dir } = await buildPlayer();
  await save(join(dir, "package.json"), { name: "isolated-player", version: "0.0.0", type: "module", main: "main/main.js" });
  const sessions = [];
  try {
    for (const role of ["trackingHost", "autonomousHost"]) {
      const session = await setup(dir, role);
      sessions.push(session);
      await checkWindows(session);
    }
    await quit(sessions[0]);
    assert.equal(sessions[1].child.exitCode, null);
    await stopped(sessions[1].control, false);
    await quit(sessions[1]);
    for (const previous of sessions.slice()) {
      const session = await setup(dir, previous.role, previous);
      sessions.push(session);
      await checkWindows(session);
      await quit(session);
    }
    if (matrix) for (const scale of [1.25, 1.5]) for (const role of ["trackingHost", "autonomousHost"]) {
      const session = await setup(dir, role, undefined, scale);
      sessions.push(session);
      await checkWindows(session);
      await quit(session);
    }
    const metrics = sessions.flatMap(session => session.metrics);
    await save(join(dir, "window-metrics.json"), metrics);
    for (const row of metrics) {
      if (row.forceScale) assert.equal(row.scale, row.forceScale);
      for (const page of row.compactPages ?? []) {
        assert.equal(page.nav, 208);
        assert.equal(page.overflow, 0, page.name);
        assert.equal(page.root, 0, page.name);
      }
      // The Windows frame is native. Forced scales can enlarge the initial
      // settings content by up to 4 DIP. Keep the compact and control sizes exact.
      if (row.forceScale && row.surface === "settings" && !row.compactPages) {
        assert.deepEqual(row.content, row.viewport);
        assert.ok(row.viewport.every((n, i) => n >= row.expected[i] && n <= row.expected[i] + 4));
      } else assert.deepEqual(row.viewport, row.expected);
      assert.deepEqual(row.scroll, row.viewport);
      if (row.restart && row.surface === "control") {
        const initial = metrics.find(r => r.role === row.role && r.surface === row.surface);
        assert.deepEqual(row.position, initial.position);
      }
    }
  } finally {
    for (const { app, child } of sessions) {
      if (child.exitCode === null && child.signalCode === null) await app.close();
    }
  }
});
