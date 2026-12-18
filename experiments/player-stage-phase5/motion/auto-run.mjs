// Isolated Windows candidate only. No filesystem, socket or process activity on import.
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual as same, promisify } from "node:util";
import { until } from "../../player-stage-phase3/stage/w3-player.mjs";
import { button } from "../../player-stage-phase3/stage/w4-dual-common.mjs";
import { readers } from "../../player-stage-phase4/migration/audit.mjs";
import { remieDirectory, verifyRemie } from "../../player-stage-phase4/migration/remie.mjs";
import { bounded } from "../../player-stage-phase4/verify/observe/common.mjs";
import { confirmExit } from "../../player-stage-phase4/verify/observe/partner.mjs";
import { approvedSource, check, json, readPlan, regular, restored } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { summaryLine } from "../../player-stage-phase4/verify/runtime/run.mjs";
import { verifiedApp } from "../deploy/inspection.mjs";
import { adapter, idle, identity } from "../runtime/adapter.mjs";
import { createRun, network, prepare, probe, root } from "../runtime/guard.mjs";
import { checkAuto, prepareAuto, request, verifyAfter } from "./auto-guard.mjs";
import { actions, scenario } from "./auto-input.mjs";

const role = "trackingHost";
let phase = "arguments";
function report(step) {
  check(/^[a-zA-Z0-9-]{1,40}$/.test(step));
  phase = step;
}

async function ownership(ctx, session) {
  const { pid, slot, seen } = session;
  const { stdout, stderr } = await promisify(execFile)("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", regular(join(import.meta.dirname, "../runtime/ownership.ps1")),
    "-AppDir", ctx.appDir, "-PlayerId", String(pid), "-Role", role, "-SlotPath", join(ctx.data, "slots", slot)
  ], { windowsHide: true, timeout: 15000, maxBuffer: 4096 });
  const ids = JSON.parse(stdout);
  check(!stderr.trim() && ids[0] === pid && new Set(ids).size === ids.length &&
    ids.every(id => Number.isInteger(id) && id > 0));
  for (const id of ids) seen.add(id);
  await idle(["-AppDir", ctx.appDir, "-RunnerId", String(process.pid), "-Tracking", String(pid), "-Autonomous", "0"]);
}

async function player(ctx, trial, restart, record) {
  const { _electron } = createRequire(new URL("../../../apps/editor/package.json", import.meta.url))("@playwright/test");
  const io = adapter({ ...ctx, dir: trial.dir, restart, baseline: false }, record, report);
  const slot = ctx.slots[role];
  const home = regular(join(ctx.data, "slots", slot), true);
  const lock = join(home, "slot.lock");
  check(!existsSync(lock));
  checkAuto(ctx, trial, restart);
  report("launch");
  const app = await _electron.launch(trial.options);
  const child = app.process();
  const ended = () => child.exitCode !== null || child.signalCode !== null;
  const seen = new Set();
  let session;
  try {
    report("identity");
    const initial = await bounded(() => app.evaluate(({ app }) => ({
      pid: process.pid, parent: process.ppid, slot: app.getPath("userData"), packaged: app.isPackaged, archive: app.getAppPath()
    })));
    identity(initial, child.pid, home, json(lock), role, ctx.appDir);
    seen.add(initial.pid);
    const controls = () => app.windows().filter(page => !page.isClosed() && page.url().endsWith("/control/index.html"));
    const control = await until(() => controls()[0], "Control");
    check(controls().length === 1);
    control.setDefaultTimeout(10000);
    session = { role, control, app, slot, pid: initial.pid, seen };
    report("ownership");
    await ownership(ctx, session);
    report("display");
    const { model, framing } = ctx.plan.trackingHost;
    check(same(await io.view(control, model), framing[model.modelId]));
    await io.outputs(session);
    const summary = await scenario(actions(ctx, io, session, report), restart);
    await io.closeSettings(session);
    check(!control.isClosed() && !(await bounded(() => control.pageErrors())).length);
    await ownership(ctx, session);
    record(restart ? "restart" : "initial", { ...summary, noDevice: true, packets: 0, ownerVerified: true });
    report("quit");
  } finally {
    try {
      if (session && !session.control.isClosed()) {
        await button(session.control, "終了").click();
        await until(ended, "graceful exit", 20000);
      }
    } finally {
      try {
        if (!ended()) await bounded(() => app.close(), 40000);
      } finally {
        await until(ended, "Player exit");
        await confirmExit(seen);
        check(child.exitCode === 0 && !existsSync(lock));
      }
    }
  }
}

async function main(args) {
  const command = request(args);
  check(process.platform === "win32" && process.arch === "x64" && !process.env.DEBUG && !process.env.PWDEBUG);
  report("preflight");
  await idle();
  const source = approvedSource(command.pinned);
  const plan = readPlan(source);
  for (const { directoryPath } of [plan.three, plan.trackingHost.model, plan.autonomousHost.model]) {
    check(/^[A-Za-z]:\\/.test(directoryPath));
    regular(directoryPath, true);
  }
  const api = await readers();
  check(plan.three.directoryPath === remieDirectory &&
    (await verifyRemie(api, remieDirectory, true)).packageId === plan.three.packageId);
  const appDir = await verifiedApp(command);
  check(regular(appDir, true) === join(dirname(root), "deploy", command.inspection, "inspection/win-unpacked"));
  const run = createRun();
  const ctx = prepareAuto({ ...prepare(run, source, network(command.excluded)), appDir, plan });
  restored(ctx, true, api);
  const log = join(run, "automatic.jsonl");
  writeFileSync(log, "", { flag: "wx" });
  console.log("Isolated automatic receive", basename(run));
  const record = (event, summary) => appendFileSync(regular(log), summaryLine(event, summary) + "\n");
  for (const [i, trial] of ctx.trials.entries()) {
    const restart = i === 1;
    report(restart ? "restart" : "first");
    process.env.TEMP = process.env.TMP = regular(trial.dir, true);
    await idle();
    await probe(ctx);
    check(await verifiedApp(command) === appDir);
    approvedSource(command.pinned);
    if (restart) verifyAfter(ctx, api);
    else restored(ctx, true, api);
    try { await player(ctx, trial, restart, record); }
    finally {
      try { await idle(); }
      finally { await probe(ctx); }
    }
    report("persistence");
    checkAuto(ctx, trial, restart);
    record("restored", { restart, endpointsReleased: true, unlocked: true, ...verifyAfter(ctx, api) });
    approvedSource(command.pinned);
  }
  check(await verifiedApp(command) === appDir);
  await verifyRemie(api, remieDirectory, true);
  record("complete", { sourceIntact: true, packageIntact: true, restarts: 1 });
  console.log("Automatic receive complete");
}

if (import.meta.main) {
  try { await main(process.argv.slice(2)); }
  catch {
    console.error("Automatic receive check failed at " + phase + ". Use a new isolated run.");
    process.exitCode = 1;
  }
}
