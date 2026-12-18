import { execFile } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual as same, promisify } from "node:util";
import { button } from "../../player-stage-phase3/stage/w4-dual-common.mjs";
import { until } from "../../player-stage-phase3/stage/w3-player.mjs";
import { soleOwner } from "../../player-stage-phase4/verify/input/feed.mjs";
import { bounded } from "../../player-stage-phase4/verify/observe/common.mjs";
import { check } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { validateNetwork } from "../runtime/guard.mjs";
import { expected } from "./auto-guard.mjs";

export function validateStatus({ input, prefs }, state, port) {
  check(input.receivePort === port && !input.iphoneHost && !input.remote && input.packetCount === 0 &&
    input.source === "ifacialmocap" && input.transport === "udp" &&
    input.diagnostics.handshake?.result === "not-attempted" && !input.diagnostics.handshake.attempted &&
    !input.diagnostics.handshake.target && prefs.saveState === "saved" && same(prefs.preferences, expected(port)));
  if (state === "error") check(/EADDRINUSE|EACCES/.test(input.errorMessage));
  else check(!input.errorMessage);
  check(input.connectionState === state);
}

async function udpTable() {
  const { stdout } = await promisify(execFile)(join(process.env.SystemRoot, "System32/netstat.exe"),
    ["-ano", "-p", "UDP"], { windowsHide: true, timeout: 5000 });
  return stdout;
}

export function unused(table, port) {
  return !table.split(/\r?\n/).some(line => {
    const [proto, local] = line.trim().split(/\s+/);
    return proto === "UDP" && local?.endsWith(":" + port);
  });
}

export async function withConflict(ctx, action) {
  validateNetwork(ctx);
  const port = ctx.receivePort;
  check(unused(await udpTable(), port));
  const socket = createSocket("udp4");
  let clean = true;
  socket.on("error", () => { clean = false; });
  socket.on("message", () => { clean = false; });
  try {
    socket.bind({ address: "0.0.0.0", port, exclusive: true });
    await once(socket, "listening");
    check(soleOwner(await udpTable(), port, process.pid));
    await action();
    check(clean && soleOwner(await udpTable(), port, process.pid));
  } finally {
    await new Promise(resolve => socket.close(resolve));
  }
  check(unused(await udpTable(), port));
}

export async function scenario(steps, restart) {
  await steps.listening();
  if (restart) return { restartedListening: true };
  await steps.stop();
  await steps.checkIdle();
  await steps.watch();
  for (let i = 0; i < 2; i++) {
    await steps.openSettings();
    await steps.checkIdle();
    await steps.closeSettings();
    await steps.checkIdle();
  }
  await steps.noRestart();
  await steps.conflict(async () => {
    await steps.start();
    await steps.error();
  });
  await steps.retry();
  await steps.listening();
  return { automatic: true, manualStop: true, settingsCycles: 2, stayedIdle: true, conflict: true, retried: true };
}

export function actions(ctx, io, session, report) {
  const { control, pid } = session;
  const port = ctx.receivePort;
  const row = control.getByTestId("player-connection");
  const state = async (page, kind) => {
    const info = await bounded(() => page.evaluate(async () => ({
      input: await window.runtimePlayer.input.getStatus(),
      prefs: await window.runtimePlayer.inputPreferences.getStatus()
    })));
    validateStatus(info, kind, port);
  };
  return {
    async listening() {
      report("listening");
      await row.getByText("受信待ち", { exact: true }).waitFor();
      await button(row, "停止").waitFor();
      await state(control, "listening");
      check(soleOwner(await udpTable(), port, pid));
    },
    async stop() {
      report("manual-stop");
      await button(row, "停止").click();
    },
    async checkIdle() {
      await button(row, "開始").waitFor();
      await state(control, "idle");
      check(unused(await udpTable(), port));
    },
    async watch() {
      await bounded(() => control.evaluate(() => {
        let stayedIdle = true;
        const off = window.runtimePlayer.input.onStatusChanged(status => {
          if (status.connectionState !== "idle" || status.packetCount) stayedIdle = false;
        });
        window.finishIdleWatch = () => { off(); delete window.finishIdleWatch; return stayedIdle; };
      }));
    },
    async openSettings() {
      report("settings");
      const page = await io.settings(session);
      await button(page.getByTestId("settings-nav"), "トラッキング").click();
      const toggle = page.getByRole("switch", { name: "起動時に自動接続", exact: true });
      await until(async () => await toggle.getAttribute("aria-checked") === "true", "Automatic receive");
      await page.getByTestId("tracking-receive").waitFor();
      await state(page, "idle");
    },
    closeSettings: () => io.closeSettings(session),
    async noRestart() {
      await wait(1000);
      await state(control, "idle");
      check(await bounded(() => control.evaluate(() => window.finishIdleWatch())));
    },
    conflict: async action => { report("conflict"); await withConflict(ctx, action); },
    start: () => button(row, "開始").click(),
    async error() {
      await button(row, "再試行").waitFor();
      await state(control, "error");
    },
    retry: async () => { report("retry"); await button(row, "再試行").click(); }
  };
}
