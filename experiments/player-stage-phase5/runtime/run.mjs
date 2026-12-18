// Node 24, Windows x64. No applications or endpoints on import.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readers } from "../../player-stage-phase4/migration/audit.mjs";
import { remieDirectory, verifyRemie } from "../../player-stage-phase4/migration/remie.mjs";
import { approvedSource, check, neutralClips, pinCalibration, readPlan, regular, restored,
  verifiedApp as verifiedBaseline } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { summaryLine } from "../../player-stage-phase4/verify/runtime/run.mjs";
import { adapter, idle, savedSizes, senderIdle } from "./adapter.mjs";
import { senderProbe } from "./sender-probe.mjs";
import { checkIsolation, createRun, inputs, network, prepare, probe, root } from "./guard.mjs";
import { replayRound, round } from "./scenario.mjs";

let phase = "arguments";
const report = step => {
  check(/^[a-zA-Z0-9-]{1,40}$/.test(step));
  phase = step;
};

async function appPath({ baseline, inspection, manifest, pinned }) {
  if (baseline) return verifiedBaseline(pinned);
  const { verifiedApp } = await import("../deploy/inspection.mjs");
  const app = await verifiedApp({ inspection, manifest });
  check(app === join(dirname(root), "deploy", inspection, "inspection/win-unpacked"));
  return regular(app, true);
}

async function main(args) {
  const request = inputs(args);
  const { baseline, replay, mode, pinned, excluded } = request;
  check(process.platform === "win32" && process.arch === "x64" && !process.env.DEBUG && !process.env.PWDEBUG);
  report("preflight");
  await idle();
  const source = approvedSource(pinned);
  const plan = readPlan(source);
  for (const { directoryPath } of [plan.three, plan.trackingHost.model, plan.autonomousHost.model]) {
    check(/^[A-Za-z]:\\/.test(directoryPath));
    regular(directoryPath, true);
  }
  const api = await readers();
  check(plan.three.directoryPath === remieDirectory &&
    (await verifyRemie(api, remieDirectory, true)).packageId === plan.three.packageId);
  const appDir = await appPath(request);
  const { verifySaved } = baseline ? {} : await import("../saved/verify.mjs");
  const { runReplay } = replay ? await import("../motion/replay.mjs") : {};
  if (mode === "--obs") regular(join(import.meta.dirname, "../obs/observe.py"));
  const run = createRun();
  const senderTest = request.standard && senderProbe(request, appDir, run);
  const ctx = { ...prepare(run, source, network(excluded)), neutral: neutralClips(source),
    plan, appDir: senderTest ? senderTest.app : appDir, mode, replay, baseline, standard: request.standard };
  console.log("Isolated run", basename(run));
  const log = join(run, "observation.jsonl");
  writeFileSync(log, "", { flag: "wx" });
  const record = (event, summary) => {
    appendFileSync(regular(log), summaryLine(event, summary) + "\n");
    console.log(event);
  };
  const verify = async restart => {
    checkIsolation(ctx);
    if (baseline) {
      restored(ctx, false, api);
      return { checked: ctx.initial.size };
    }
    else {
      const { data, slots, initial } = ctx;
      const result = await verifySaved({ data, slots, initial, plan, restart });
      check(result.ok && result.checked === initial.size);
      return result;
    }
  };
  for (const restart of request.firstOnly ? [false] : [false, true]) {
    report(restart ? "restart" : "first");
    const dir = join(run, phase);
    mkdirSync(dir);
    process.env.TEMP = process.env.TMP = regular(dir, true);
    if (!restart) restored(ctx, true, api);
    else {
      check(await appPath(request) === appDir);
      await verify(false);
    }
    const trial = { ...ctx, dir, restart };
    const io = adapter(trial, record, report);
    await idle();
    await probe(ctx);
    if (senderTest) {
      report("standard-preflight");
      senderTest.verify();
      await senderIdle(ctx.slots.trackingHost);
    }
    try {
      if (replay) await replayRound(io, runReplay, trial);
      else await round(io, restart, mode === "--minimized");
    } finally {
      try { await idle(); }
      finally { if (senderTest) await senderIdle(ctx.slots.trackingHost); }
      await probe(ctx);
    }
    report("persistence");
    if (replay && !restart) await pinCalibration(ctx, plan.profile, api);
    const saved = await verify(restart);
    approvedSource(pinned);
    record("restored", { restart, endpointsReleased: true, saved, stage: savedSizes(ctx) });
  }
  check(await appPath(request) === appDir);
  if (senderTest) senderTest.verify();
  await verifyRemie(api, remieDirectory, true);
  record("complete", { sourceIntact: true, packageIntact: true, replay, baseline,
    ...(request.firstOnly ? { firstOnly: true } : {}),
    ...(senderTest ? { standardSenders: true, mappingsReleased: true } : {}),
    minimized: mode === "--minimized", obs: mode === "--obs" });
}

if (import.meta.main) {
  try { await main(process.argv.slice(2)); }
  catch {
    console.error("Isolated verification failed at " + phase + ". No normal process will be stopped.");
    process.exitCode = 1;
  }
}
