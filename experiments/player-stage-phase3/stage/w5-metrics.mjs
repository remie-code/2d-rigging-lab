import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

export async function processes(session) {
  const { app, appDir, pid, key, name, kind, stream } = session;
  const electron = await app.evaluate(({ app }) => app.getAppMetrics().map(({ pid, type }) => ({ pid, type })));
  assert(electron.some(item => item.pid === pid && item.type === "Browser"));
  const { stdout } = await promisify(execFile)("pwsh.exe", [
    "-NoProfile", "-NonInteractive", "-File", join(import.meta.dirname, "w5-children.ps1"),
    "-ParentId", String(pid), "-AppDir", appDir, "-Sender", name
  ], { windowsHide: true, timeout: 10000 });
  const children = JSON.parse(stdout);
  const owners = children.filter(item => item.role === (kind === "3d" ? "unity" : "sender"));
  assert.equal(owners.length, 1);
  const owner = owners[0].pid;
  const base = join(session.dir, (kind === "3d" ? "unity." : "twod.") + owner);
  session.files = { senderCsv: base + ".sender.csv", renderCsv: kind === "3d" ? base + ".render.csv" : undefined };
  return [
    ...electron.map(({ type, pid }) => ({ role: key + "-" + type.toLowerCase(), pid })),
    ...children.map(({ role, pid }) => ({ role: key + "-" + role, pid })),
    { role: key + "-receiver", pid: stream.pid }
  ];
}

// Renderer notifications can coalesce. Keep the distinct observed RAF deltas
// and the source counter ranges so the missing samples remain visible.
export async function renderBoundary({ kind, key, control, browser, record, dir }, label) {
  if (kind !== "2d") return;
  const beginMs = performance.now();
  const data = await control.evaluate(async ({ browser, label }) => {
    const { stageView, browserSource } = window.runtimePlayer;
    const diagnostics = browser && (await browserSource.getStatus()).latestRendererDiagnostics;
    const metrics = browser ? diagnostics?.renderMetrics : await stageView.getRenderMetrics();
    const values = {
      renderCount: metrics?.renderCount, compiledRenderFrameCount: metrics?.compiledRenderFrameCount,
      rafDeltaSampleCount: metrics?.rafDeltaSampleCount, browserRafProbeFrameCount: metrics?.browserRafProbeFrameCount,
      receivedAtIso: diagnostics?.receivedAtIso
    };
    if (browser || !metrics) return values;
    if (label === "start") {
      const rows = [];
      let last = metrics;
      const off = stageView.onRenderMetricsChanged(next => {
        if (next && next.renderCount > last.renderCount && next.rafDeltaSampleCount > last.rafDeltaSampleCount &&
            Number.isFinite(next.lastRafDeltaMs)) {
          rows.push([next.renderCount, next.rafDeltaSampleCount, next.lastRafDeltaMs]);
          last = next;
        }
      });
      window.finishW5 = () => { off(); return rows; };
    } else {
      values.rows = window.finishW5();
      delete window.finishW5;
    }
    return values;
  }, { browser, label });
  const endMs = performance.now();
  const { rows, ...summary } = data;
  record("render", { key, label, source: browser ? "browser" : "stage", beginMs, endMs, ...summary, samples: rows?.length });
  assert(Number.isSafeInteger(summary.renderCount), "No render counter for " + key);
  if (rows) writeFileSync(join(dir, "raf.json"), JSON.stringify(rows), { flag: "wx" });
}
