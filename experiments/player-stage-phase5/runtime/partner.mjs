import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { connectChannel } from "../../../apps/soul/agent/src/channel/channel-client.mjs";
import { decodePng, validateSize } from "../../player-stage-phase3/frame/receiver/check.mjs";
import { imageDifference } from "../../player-stage-phase3/frame/w3/evidence.mjs";
import { bounded, coverage, ensure, guard } from "../../player-stage-phase4/verify/observe/common.mjs";
import { collectProcesses, confirmExit, verifyPeer, observeSocket, progress, progressAfterExit, confirmChannel,
  neutralBounds, verifyView } from "../../player-stage-phase4/verify/observe/partner.mjs";
import { until } from "../../player-stage-phase3/stage/w3-player.mjs";
import { scope } from "./guard.mjs";

const require = createRequire(new URL("../../../apps/editor/package.json", import.meta.url));

export function masked({ web, channel }) {
  return web.browserSourceUrl === null && web.latestRendererDiagnostics === null &&
    web.latestClientDiagnostic === null && web.runtimeExport.summary === null && channel.endpointUrl === null &&
    channel.autoOpen === true && !channel.busy && !channel.temporaryPort && !channel.error && !channel.settingsError;
}

// The last poll with a connected Browser is a lower bound on the disconnect
// time. The first disconnected poll is its upper bound. Don't infer a precise
// disconnect time from when the Chromium process happened to exit.
export async function previewResume(local, paused, now = () => performance.now(), wait = delay) {
  const start = now();
  let lastConnected = start, firstDisconnected;
  while (now() - start < 10000) {
    const before = now();
    const { web, metrics } = await local();
    const after = now();
    ensure(metrics && after - start < 10000, "Missing preview diagnostics");
    if (web.connectedClientCount === 1) {
      ensure(firstDisconnected === undefined, "Browser reconnected");
      lastConnected = before;
    } else {
      ensure(web.connectedClientCount === 0, "Unexpected Browser client");
      firstDisconnected ??= after;
    }
    if (metrics.liveFrameMessageCount !== paused.liveFrameMessageCount) {
      ensure(firstDisconnected !== undefined && after - lastConnected >= 2000 &&
        metrics.liveFrameMessageCount > paused.liveFrameMessageCount, "Early or invalid preview resume");
      if (metrics.renderCount > paused.renderCount) {
        return { sinceDisconnectedPollMs: after - firstDisconnected, sinceConnectedPollMs: after - lastConnected };
      }
    }
    await wait(75);
  }
  throw Error("No preview progress");
}

export function openPartner({ session, browser, channel, dir, expectedView, neutral, report,
  baseline, replay, settings, closeSettings, listeners }) {
  const { slot, control } = session;
  return guard("partner startup", async () => {
    report("partner-scope");
    const { name, restart } = scope(slot, dir);
    report("neutral-bounds");
    const bounds = neutralBounds(neutral);
    const expected = { name, browser, channel };
    const local = () => bounded(() => control.evaluate(async () => {
      const api = window.runtimePlayer;
      return { web: await api.browserSource.getStatus(), channel: await api.channel.getStatus(),
        metrics: await api.stageView.getRenderMetrics() };
    }));
    const state = async () => {
      const page = await settings(session);
      return bounded(() => page.evaluate(async () => {
        const api = window.runtimePlayer;
        const physiology = await api.physiology.getStatus();
        return { outputs: await api.outputs.getStatus(), web: await api.browserSource.getStatus(),
          base: await api.stageView.getViewTransform(),
          presence: physiology.sections.find(row => row.section === "stagePresence"),
          control: await api.channel.getStatus() };
      }));
    };
    report("partner-state");
    const first = await until(async () => {
      const snapshot = await state();
      return !snapshot.control.busy && snapshot;
    }, "Channel startup");
    ensure(first.outputs.senderName === name && first.control.available &&
      (baseline ? first.control.connection.kind === "closed" :
        first.control.connection.kind === "open" && masked(await local())), "Unexpected Channel startup");
    report("partner-environment");
    ensure(tmpdir() === dir && !process.env.DEBUG && !process.env.PWDEBUG, "Invalid browser environment");
    let chromium, cdp, client, paused, resume, opened = false, errors = 0, navigations = 0, accepted = 0;
    const seen = new Set();
    async function shutdown() {
      const wasLive = !!chromium?.isConnected() && paused !== undefined;
      const complete = !cdp || await collectProcesses(cdp, seen).then(() => true, () => false);
      const results = await Promise.allSettled([
        wasLive && previewResume(local, paused),
        // Allow Playwright's own 30 s graceful close / process-tree kill to finish.
        bounded(() => chromium?.close(), 40000), bounded(() => client?.close())
      ]);
      if (opened) {
        const closed = await bounded(() => control.evaluate(async () =>
          (await window.runtimePlayer.channel.closeChannel()).result === "ok"));
        ensure(closed, "Channel close failed");
      }
      await confirmExit(seen);
      ensure(complete && results.every(r => r.status === "fulfilled") && !chromium?.isConnected(), "Client shutdown failed");
      const final = await state();
      ensure(final.web.connectedClientCount === 0 && final.control.connection.kind === "closed",
        "Clients still connected");
      resume = results[0].value;
      await closeSettings(session);
    }
    try {
      report("channel-open");
      opened = true;
      if (baseline) ensure(await bounded(() => control.evaluate(async () =>
        (await window.runtimePlayer.channel.openChannel()).result === "ok")), "Channel open failed");
      report("channel-endpoint");
      const initial = await state();
      verifyPeer(initial, expected, false);
      report("partner-base");
      verifyView(initial, expectedView, bounds, report);
      const { web } = initial;
      const { pixelWidth: width, pixelHeight: height } = initial.outputs.frame;
      const size = { width, height };
      validateSize(size);
      ensure(width === 1080 && height === 1920, "Unexpected Browser size");
      await listeners();
      report("channel-connect");
      client = await connectChannel(initial.control.endpointUrl, {
        onTrace(event) { if (event === "channel.close" || event === "channel.socket.error") errors++; }
      });
      report("chromium-launch");
      chromium = await require("@playwright/test").chromium.launch({
        channel: "chromium", headless: true, timeout: 20000,
        args: ["--enable-webgl", "--use-angle=d3d11", "--disable-background-networking"]
      });
      report("chromium-cdp");
      cdp = await bounded(() => chromium.newBrowserCDPSession());
      report("chromium-context");
      const context = await bounded(() => chromium.newContext({
        viewport: size, deviceScaleFactor: 1, serviceWorkers: "block"
      }));
      context.setDefaultTimeout(10000);
      context.on("weberror", () => errors++);
      const origin = new URL(web.browserSourceUrl).origin;
      report("chromium-route");
      await bounded(() => context.route("**/*", route => new URL(route.request().url()).origin === origin ?
        route.continue() : route.abort()));
      await bounded(() => context.addInitScript(observeSocket));
      report("chromium-page");
      const page = await bounded(() => context.newPage());
      page.on("framenavigated", frame => { if (frame === page.mainFrame()) navigations++; });
      report("chromium-navigate");
      ensure((await page.goto(web.browserSourceUrl, { timeout: 20000 }))?.ok(), "Navigation failed");
      report("chromium-live");
      const deadline = performance.now() + 30000;
      while (!(await state()).web.latestRendererDiagnostics?.renderMetrics?.liveFrameMessageCount) {
        ensure(performance.now() < deadline, "No live diagnostics");
        await delay(200);
      }
      report("chromium-processes");
      await collectProcesses(cdp, seen);
      async function sample(stage = () => {}) {
        stage("partner-connected");
        const current = await state();
        verifyPeer(current, expected, true);
        stage("partner-history");
        confirmChannel(current.control, accepted);
        stage("partner-export");
        ensure(same(current.web.runtimeExport, web.runtimeExport) &&
          same(current.outputs.frame, initial.outputs.frame), "Partner model or framing changed");
        stage("partner-framing");
        ensure(same(current.presence, initial.presence), "Stage Presence settings changed");
        verifyView(current, expectedView, bounds, stage);
        stage("partner-render");
        const d = current.web.latestRendererDiagnostics;
        const m = d?.renderMetrics;
        ensure(d?.runtimeExportLoaded && d.renderStatus === "rendering" && d.webgl2Available === "available" &&
          m?.canvasWidth === width && m.canvasHeight === height && m.devicePixelRatio === 1,
        "Rendering unavailable");
        const socket = await socketStats(stage);
        ensure(socket.frames > 0 && socket.renders >= m.renderCount, "Missing live frames");
        return { time: Date.parse(d.receivedAtIso), frames: socket.frames, client: d.clientId,
          renders: m.renderCount, live: m.liveFrameMessageCount, largestGapMs: socket.largestGapMs,
          maxRenderReportGapMs: socket.largestRenderReportGapMs };
      }
      async function socketStats(stage = () => {}) {
        stage("partner-canvas");
        const socket = await bounded(() => page.evaluate(() => {
          const canvas = document.querySelector(".browser-source-stage-canvas");
          const gl = canvas?.getContext("webgl2");
          const debug = gl?.getExtension("WEBGL_debug_renderer_info");
          const renderer = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
          const active = renderer && /D3D11|Direct3D11/i.test(renderer) && !/SwiftShader|WARP|Microsoft Basic/i.test(renderer) &&
            !gl.isContextLost() && getComputedStyle(canvas).visibility === "visible" &&
            canvas.parentElement.dataset.browserSourceStageRenderStatus === "rendering";
          const stats = window.receiverStats;
          return { ...stats, active, largestGapMs: Math.max(stats.largestGapMs, performance.now() - stats.last),
            largestRenderReportGapMs: Math.max(stats.largestRenderReportGapMs, performance.now() - stats.lastAdvance) };
        }));
        ensure(page.url() === web.browserSourceUrl && navigations === 1 && !errors && socket.active,
          "Browser interruption");
        stage("partner-socket");
        ensure(socket.opens === 1 && !socket.closes && !socket.errors && !socket.cleared, "Socket interruption");
        return socket;
      }
      let previous = await sample(report), closing;
      await closeSettings(session);
      await delay(1200);
      paused = (await local()).metrics;
      ensure(Number.isSafeInteger(paused?.liveFrameMessageCount) && Number.isSafeInteger(paused?.renderCount),
        "Missing local metrics");
      // This probe works with both windows minimized and no settings renderer alive.
      async function continuity() {
        const { web: status, channel: connection, metrics } = await local();
        ensure((baseline || masked({ web: status, channel: connection })) &&
          status.connectedClientCount === 1 && connection.connection.kind === "connected" &&
          metrics?.liveFrameMessageCount === paused.liveFrameMessageCount, "Preview or Channel state changed");
        confirmChannel(connection, accepted);
        const { frames, renders, largestGapMs } = await socketStats();
        return { frames, renders, largestGapMs };
      }
      await continuity();
      report("partner-ready");
      const pixels = async () => decodePng(await page.screenshot({ type: "png", omitBackground: true }), size);
      async function check(label) {
        ensure(label === (restart ? "restart" : ["initial", "three", "returned"][accepted]), "Invalid sequence");
        await continuity();
        const now = await sample();
        const interval = progress(previous, now);
        previous = now;
        const before = await pixels();
        coverage(before, size);
        const reply = await client.sendSet({ slotId: "head-horizontal", value: 0.4, ttlMs: 800 });
        ensure(reply.result === "accepted" && !reply.error, "Channel command rejected");
        accepted++;
        await delay(400);
        const after = await pixels();
        const difference = imageDifference(before, after);
        ensure(difference > 0 && (await sample()).client === now.client, "Stationary Browser or reconnect");
        await closeSettings(session);
        return { ...size, ...interval, maxSocketGapMs: now.largestGapMs,
          maxRenderReportGapMs: now.maxRenderReportGapMs, difference,
          pixels: coverage(after, size), accepted, replyMs: reply.rttMs };
      }
      async function close() {
        let summary;
        try {
          ensure(accepted === (replay ? 0 : restart ? 1 : 3), "Incomplete observation");
          await continuity();
          await listeners();
          const { end, interval } = await progressAfterExit(sample, previous);
          summary = { accepted, afterHostExit: interval, maxSocketGapMs: end.largestGapMs,
            maxRenderReportGapMs: end.maxRenderReportGapMs, released: true };
        } finally { await shutdown(); }
        return { ...summary, chromiumExited: seen.size, resume };
      }
      return {
        continuity, check: label => guard("partner progress", () => check(label)),
        close: () => closing ??= guard("partner shutdown or continuity", close)
      };
    } catch {
      await shutdown();
      throw Error("Partner startup failed");
    }
  });
}
