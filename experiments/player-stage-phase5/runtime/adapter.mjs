import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { isDeepStrictEqual as same, promisify } from "node:util";
import { button, displayed } from "../../player-stage-phase3/stage/w4-dual-common.mjs";
import { until } from "../../player-stage-phase3/stage/w3-player.mjs";
import { bounded } from "../../player-stage-phase4/verify/observe/common.mjs";
import { confirmExit } from "../../player-stage-phase4/verify/observe/partner.mjs";
import { check, json, regular, roles } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { inputReady, outputReady, ownerPid } from "../../player-stage-phase4/verify/runtime/scenario.mjs";
import { launchOptions, scope, preferences } from "./guard.mjs";
import { openHost } from "./host.mjs";
import { openPartner } from "./partner.mjs";
import { receiver } from "./monitor.mjs";

async function powershell(script, args) {
  const { stdout, stderr } = await promisify(execFile)("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", resolve(import.meta.dirname, script), ...args
  ], { windowsHide: true, timeout: 15000, maxBuffer: 4096 }).catch(error => {
    const code = error.stderr?.trim();
    if (/^ownership-(slot|root|args|unreadable|console|foreign|unitylog|ports)$/.test(code)) console.error(code);
    throw error;
  });
  check(!stderr.trim());
  return JSON.parse(stdout);
}

export async function idle(args = []) {
  check(await powershell("../../player-stage-phase4/verify/runtime/idle.ps1", args) === true);
}

export async function senderIdle(slot) {
  check(await powershell("sender-idle.ps1", ["-Slot", slot]) === true);
}

export function identity(initial, childPid, slot, owner, role, appDir) {
  check(roles.includes(role) && initial.slot === slot && initial.packaged &&
    initial.archive === join(appDir, "resources/app.asar") && owner.pid === initial.pid && owner.role === role &&
    (initial.pid === childPid || initial.parent === childPid));
}

export function stageSize({ width, height }) {
  check([width, height].every(value => Number.isSafeInteger(value) && value > 0));
  return { width, height };
}

export function mappingCounts(initial, slot, mapping) {
  const { mappedSlotCount, enabledSlotCount, missingSlotCount, slots, profileStatus, runtimeExport } = mapping;
  const docs = [...initial].filter(([key]) => key.startsWith("slots/" + slot + "/model-mapping-profiles/"))
    .map(([, bytes]) => JSON.parse(bytes)).filter(({ exportIdentity: ref }) =>
      ref.packageRevision === 2242 && ref.packageId === runtimeExport.packageId);
  check(docs.length === 1 && docs[0].slots.length === 16 && profileStatus.kind === "restored" &&
    mappedSlotCount === 18 && enabledSlotCount === 18 && missingSlotCount === 0 &&
    slots.length === 18 && new Set(slots.map(s => s.slotId)).size === 18);
  const saved = new Map(docs[0].slots.map(s => [s.slotId, s]));
  const auto = slots.filter(s => !saved.has(s.slotId)).map(s => s.slotId).sort();
  check(same(auto, ["body-y", "eye-smile"]));
  const warnings = profileStatus.warningMessages.length + slots.reduce((n, s) => n + s.warningMessages.length, 0);
  check(!warnings && slots.every(s => {
    const prior = saved.get(s.slotId);
    return s.target && s.enabled && s.status === "mapped" && (!prior || prior.target.parameterId === s.target.parameterId &&
      prior.enabled === s.enabled && prior.invert === s.invert && prior.strength === s.strength);
  }));
  return { enabledSlotCount, mappedSlotCount, missingSlotCount, warnings, stale: false, saved: saved.size, auto: auto.length };
}

export function savedSizes({ slots, data }) {
  return Object.fromEntries(roles.map(role => [role, stageSize(json(join(data, "slots", slots[role],
    "window-state/runtime-player.json")).windows.stage.bounds)]));
}

export function adapter(ctx, record, report) {
  const { data, slots, endpoints: [, browser, channel], appDir, dir, plan, baseline, replay, mode } = ctx;
  const { _electron } = createRequire(new URL("../../../apps/editor/package.json", import.meta.url))("@playwright/test");
  const live = {};
  const checkOwnership = () => idle(["-AppDir", appDir, "-RunnerId", String(process.pid),
    "-Tracking", String(live.trackingHost ?? 0), "-Autonomous", String(live.autonomousHost ?? 0)]);
  const view = (control, model) => bounded(() => displayed(control, model), 70000);
  const pages = (app, surface) => app.windows().filter(page => !page.isClosed() &&
    page.url().endsWith("/" + surface + "/index.html"));
  async function geometry({ app, slot }) {
    const stage = await until(() => pages(app, "stage")[0], "Stage window");
    check(pages(app, "stage").length === 1);
    const win = await bounded(() => app.browserWindow(stage));
    const actual = stageSize(await bounded(() => win.evaluate(w => w.getBounds())));
    const file = "slots/" + slot + "/window-state/runtime-player.json";
    const original = stageSize(JSON.parse(ctx.initial.get(file)).windows.stage.bounds);
    return { original, actual, matches: same(original, actual) };
  }

  async function processIds(session, listeners = false) {
    const { pid, slot, role } = session;
    check(live[role] === pid && slots[role] === slot);
    const ids = await powershell("ownership.ps1", [
      "-AppDir", appDir, "-PlayerId", String(pid), "-Role", role, "-SlotPath", join(data, "slots", slot),
      ...(listeners ? ["-BrowserPort", String(browser.preferredPort), "-ChannelPort", String(channel.preferredPort)] : [])
    ]);
    check(ids[0] === pid && new Set(ids).size === ids.length && ids.every(id => Number.isInteger(id) && id > 0));
    for (const id of ids) session.seen.add(id);
    return ids;
  }

  async function settings({ app, control }) {
    if (baseline) return control;
    if (!pages(app, "settings").length) await button(control, "設定").click();
    const page = await until(() => pages(app, "settings")[0], "Settings window");
    page.setDefaultTimeout(10000);
    await page.getByTestId("settings-nav").waitFor();
    check(pages(app, "settings").length === 1);
    return page;
  }

  async function closeSettings({ app }) {
    if (baseline) return;
    const pagesNow = pages(app, "settings");
    check(pagesNow.length <= 1);
    if (pagesNow.length) {
      const page = pagesNow[0];
      check(!(await bounded(() => page.pageErrors())).length);
      await button(page, "設定を閉じる").click();
      await until(() => page.isClosed(), "Settings close");
    }
  }

  const nativeWindow = session => bounded(() => session.app.browserWindow(session.control));
  async function assertMinimized(session, expected) {
    const win = await nativeWindow(session);
    await until(async () => await bounded(() => win.evaluate(w => w.isMinimized())) === expected, "Minimize state");
    check(pages(session.app, "control").length === 1 && !pages(session.app, "settings").length);
  }

  async function minimize(session, enabled) {
    await closeSettings(session);
    const win = await nativeWindow(session);
    if (await bounded(() => win.evaluate(w => w.isMinimized())) !== enabled) {
      if (enabled && !baseline) await button(session.control, "最小化").click();
      else await bounded(() => win.evaluate((w, on) => { if (on) w.minimize(); else w.restore(); }, enabled));
    }
    await assertMinimized(session, enabled);
  }

  async function outputs(session) {
    const port = session.role === "trackingHost" ? null : browser.preferredPort;
    const page = port === null ? session.control : await settings(session);
    await until(async () => {
      const state = await bounded(() => page.evaluate(async () => ({
        outputs: await window.runtimePlayer.outputs.getStatus(),
        browser: await window.runtimePlayer.browserSource.getStatus()
      })));
      return outputReady(state, session.slot, port);
    }, "restored outputs", 30000);
    if (port !== null) await closeSettings(session);
  }

  async function player(role, action) {
    report("launch-" + role);
    await checkOwnership();
    check(roles.includes(role) && !live[role]);
    const slot = regular(join(data, "slots", slots[role]), true);
    const lock = join(slot, "slot.lock");
    check(!existsSync(lock));
    const app = await _electron.launch(launchOptions(ctx, role));
    const child = app.process();
    const ended = () => child.exitCode !== null || child.signalCode !== null;
    let session;
    try {
      const initial = await bounded(() => app.evaluate(({ app }) => ({
        pid: process.pid, parent: process.ppid, slot: app.getPath("userData"), packaged: app.isPackaged, archive: app.getAppPath()
      })));
      report("identity-" + role);
      identity(initial, child.pid, slot, json(lock), role, appDir);
      const control = await until(() => pages(app, "control")[0], "Control");
      control.setDefaultTimeout(10000);
      live[role] = initial.pid;
      session = { role, control, app, slot: slots[role], pid: initial.pid, seen: new Set([initial.pid]) };
      report("ownership-" + role);
      await processIds(session);
      report("base-" + role);
      const current = plan[role].model;
      check(same(await view(control, current), plan[role].framing[current.modelId]));
      if (!baseline && role === "trackingHost") {
        const prefs = await bounded(() => control.evaluate(() => window.runtimePlayer.inputPreferences.getStatus()));
        check(prefs.saveState === "saved" && same(prefs.preferences, preferences(ctx.receivePort)));
      }
      report("outputs-" + role);
      await outputs(session);
      record("ready", { role, stage: await geometry(session) });
      await action(session);
      await closeSettings(session);
      check(!control.isClosed() && !(await bounded(() => control.pageErrors())).length);
      await processIds(session);
    } finally {
      try {
        if (session && !session.control.isClosed()) {
          const win = await nativeWindow(session);
          if (!baseline && !await bounded(() => win.evaluate(w => w.isMinimized()))) {
            await button(session.control, "終了").click();
          } else await bounded(() => win.evaluate(w => { setImmediate(() => w.close()); }));
          await until(ended, "graceful quit", 20000);
        }
      } finally {
        if (!ended()) await bounded(() => app.close(), 40000);
      }
      await until(ended, "Player exit");
      if (session) await confirmExit(session.seen);
      check(child.exitCode === 0 && !existsSync(lock));
      delete live[role];
      record("exit", { role, unlocked: true });
    }
  }

  async function children(session) {
    const { pid, slot } = session;
    const ids = await processIds(session);
    const result = await powershell("../../player-stage-phase3/stage/w5-children.ps1", [
      "-ParentId", String(pid), "-AppDir", appDir, "-Sender", "RiggingLab-Stage-" + slot
    ]);
    check(result.every(child => ids.includes(child.pid)));
    return result;
  }

  async function validate(host, partner, kind) {
    report("verify-" + kind);
    for (const session of [host, partner]) {
      const { model, framing } = plan[session.role];
      const current = session === host && kind === "3d" ? plan.three : model;
      check(same(await view(session.control, current), framing[current.modelId]));
      await outputs(session);
    }
    const page = await settings(host);
    const info = await bounded(() => page.evaluate(async () => ({
      input: await window.runtimePlayer.input.getStatus(), profile: await window.runtimePlayer.inputProfile.getStatus(),
      mapping: await window.runtimePlayer.modelMapping.getStatus()
    })));
    check(inputReady(info, plan.profile, kind));
    if (kind === "2d") host.mapping = mappingCounts(ctx.initial, host.slot, info.mapping);
    await closeSettings(host);
    check(!(await children(partner)).length);
    const pid = ownerPid(await children(host), kind);
    if (kind === "3d") regular(join(data, "slots", host.slot, "stage3d.log"));
    return pid;
  }

  return {
    player, validate, record, outputs, children, processIds, view, scope, receiver, settings, closeSettings,
    minimize, assertMinimized, geometry,
    async openHost() {
      report("receiver");
      if (ctx.standard) {
        await checkOwnership();
        await senderIdle(slots.trackingHost);
      }
      return openHost({ dir, slot: slots.trackingHost, observe: mode === "--obs" });
    },
    openPartner(session) {
      const { framing, model } = plan.autonomousHost;
      return openPartner({ session, browser, channel, dir, expectedView: framing[model.modelId],
        neutral: ctx.neutral, report, replay, baseline, settings, closeSettings,
        listeners: () => processIds(session, true) });
    },
    async switchModel(session, kind, mark) {
      check(session.role === "trackingHost" && ["3d", "2d"].includes(kind));
      report("switch-" + kind);
      await checkOwnership();
      await processIds(session);
      await closeSettings(session);
      const { control } = session;
      const model = kind === "3d" ? plan.three : plan.trackingHost.model;
      if (baseline) await control.getByRole("combobox", { name: "Model", exact: true }).selectOption(model.modelId);
      const action = baseline ? button(control, "Show on Stage") :
        button(control.getByRole("group", { name: "姿の種類", exact: true }), kind.toUpperCase());
      await action.click({ trial: true });
      await mark?.();
      await action.click();
    }
  };
}
