// Explicit local probe. No Cockpit, diary writer, transcript persistence or delivery.
import { setTimeout as wait } from "node:timers/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MEMORY_DIR, memoryDirForRole, readMemoryHead } from "../memory/memory-store.mjs";
import { createDiaryIndex } from "./diary-index.mjs";
import { createLongTermMatcher } from "./matcher.mjs";
import { DEFAULT_LONG_TERM_INTUITION_THRESHOLD } from "./settings.mjs";

function distribution(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const median = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
  return [median, sorted[Math.ceil(.95 * n) - 1], sorted[n - 1]].map(ms => Number(ms.toFixed(2)));
}

async function probe(place, pass, cacheDir, threshold) {
  const started = performance.now();
  let workerMs;
  const index = createDiaryIndex({ cacheDir, onStatus(event) {
    if (event.kind === "worker" && event.device) workerMs = event.durationMs;
  } });
  try {
    const result = await index.refresh(place);
    if (!result.ok) throw new Error("index unavailable");
    const { device, phase, experiences, fragments, encoded, reused, removed } = result;
    console.log(JSON.stringify({ pass, device, phase, experiences, fragments, encoded, reused,
      removed, workerMs, readyMs: Math.round(performance.now() - started) }));
    if (await index.needsRefresh(place)) throw new Error("source changed");
    if (pass === 1) return;
    if (encoded !== 0 || phase !== "update") throw new Error("index not reused");

    const scope = { venue: "stream", generation: 1, roleId: place.roleId };
    let now = 0;
    const matcher = createLongTermMatcher({ ...scope, place, index, threshold, now: () => now });
    const totals = { encodeMs: [], dtwMs: [], totalMs: [] };
    const reasons = {};
    let fresh = 0, shared = 0;
    try {
      // Synthetic 5-second cadence with a shorter wall-clock pause to reduce load.
      for (let seq = 0; seq < 47; seq++) {
        now = 5000 * seq;
        const speaker = ["you", "soul", "viewer"][seq % 3];
        const text = ["紙を折ろう。", "どんな形がいいかな。", "船にしよう。"][seq % 3];
        const event = await matcher.observe({ ...scope, appendedAtMs: now, seq, speaker, text: text + (seq + 1) });
        if (!["insufficient-input", "accepted", "below-threshold", "self-loop",
          "habituation", "interval", "zero-variance"].includes(event.reason)) throw new Error("lookup failed");
        reasons[event.reason] = (reasons[event.reason] || 0) + 1;
        if (seq >= 7) {
          if (event.count !== 8) throw new Error("unexpected window");
          for (const key of Object.keys(totals)) totals[key].push(event.times[key]);
          fresh += event.encoded;
          shared += event.reused;
        }
        await wait(200);
      }
    } finally {
      matcher.close();
    }
    if (fresh !== 47 || shared !== 273 || reasons["insufficient-input"] !== 7 ||
        totals.totalMs.length !== 40) throw new Error("unexpected sequence");
    const medianP95MaxMs = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, distribution(v)]));
    console.log(JSON.stringify({ threshold, fresh, shared, reasons, medianP95MaxMs }));
  } finally {
    index.close();
  }
}

async function main() {
  const roleId = process.argv[2];
  const options = process.argv.slice(3);
  if (options.some(o => !["--isolated", "--threshold=0.70"].includes(o))) throw new Error("invalid option");
  const threshold = options.includes("--threshold=0.70") ? .70 : DEFAULT_LONG_TERM_INTUITION_THRESHOLD;
  const dir = memoryDirForRole(DEFAULT_MEMORY_DIR, roleId);
  // Read an already prepared place. Never initialize the role's Git repository.
  const place = { roleId, dir, ready: Promise.resolve() };
  const before = await readMemoryHead(place);
  if (!before.ok || !before.head) throw new Error("existing diary required");
  const cacheDir = options.includes("--isolated") ? await mkdtemp(join(tmpdir(), "soul-probe-")) : undefined;
  try {
    await probe(place, 1, cacheDir, threshold);
    await wait(1500);
    await probe(place, 2, cacheDir, threshold);
  } finally {
    if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  }
  const after = await readMemoryHead(place);
  if (!after.ok || after.head !== before.head) throw new Error("source changed");
  console.log("HEAD unchanged");
}

main().catch(() => {
  console.error("Local index probe failed. Check the prepared role, local model and source version.");
  process.exitCode = 1;
});
