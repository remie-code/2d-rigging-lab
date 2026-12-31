import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SESSION_USAGE_DIR } from "../src/mind/session-usage-log.mjs";

// triggerSeq は同じ場の中だけで照合する。
export function summarize(rows) {
  const turns = rows.filter(r => r.type === "scribe-turn");
  const bySeq = new Map(turns.map(t => [t.triggerSeq, t]));
  const pending = turns.filter(t => Number.isFinite(t.leadMs));
  const matches = pending.filter(t => t.matched === true);
  const short = turns.filter(t => t.chars <= 10);
  const known = short.filter(t => Number.isFinite(t.localSilenceMs) && Number.isFinite(t.lastProbability));
  const replies = [];
  for (const r of rows) {
    if (r.type !== "latency" || !r.spoken || r.causeType !== "speak-now" ||
        r.sttEngine !== "elevenlabs" || !r.brain?.startsWith("codex") ||
        !Number.isInteger(r.triggerSeq) || !Number.isFinite(r.judgeMs) || !Number.isFinite(r.llmFirstMs)) continue;
    const t = bySeq.get(r.triggerSeq);
    if (!t) continue;
    const lead = t.matched ? t.leadMs ?? 0 : 0;
    const decision = Math.min(lead, r.judgeMs);
    const both = Math.min(lead, r.judgeMs + r.llmFirstMs);
    replies.push({ decision, both, extra: both - decision });
  }
  return {
    count: turns.length, covered: turns.filter(t => t.eagerCount > 0).length,
    eager: turns.reduce((n,t) => n + t.eagerCount, 0),
    resumed: turns.reduce((n,t) => n + t.resumedCount, 0),
    pending: pending.length, leads: matches.map(t => t.leadMs).sort((a,b) => a-b),
    short: short.length, known: known.length,
    delayed: known.filter(t => t.localSilenceMs >= 1500 && t.lastProbability < 0.9).length,
    replies
  };
}

function print(s) {
  const ratio = (n,d) => d ? n + "/" + d + " (" + (100*n/d).toFixed(1) + "%)" : "対象なし";
  const quantile = p => s.leads.length ? s.leads[Math.ceil(p*s.leads.length)-1] + " ms" : "不明";
  console.log("先読みあり / 確定発話", ratio(s.covered,s.count));
  console.log("発話再開 / 全候補", ratio(s.resumed,s.eager));
  console.log("確定文と完全一致 / 取消なしの最終候補", ratio(s.leads.length,s.pending));
  console.log("一致時の先行時間  中央値", quantile(.5), " 90%点", quantile(.9));
  console.log("短文（10文字以内）の無音待ち候補", ratio(s.delayed,s.known), " 判定不能", s.short-s.known, "件");
  const n = s.replies.length;
  console.log("照合できたCodex音声応答", n, "件");
  if (!n) return;
  const mean = key => Math.round(s.replies.reduce((sum,r) => sum+r[key],0)/n) + " ms";
  console.log("平均短縮の試算（楽観値・不一致や候補なしは0） Decisionのみ", mean("decision"),
    " Codexまで", mean("both"), " 差", mean("extra"));
  console.log("Codexまで進めるとさらに200ms以上短縮し得る応答", ratio(s.replies.filter(r => r.extra >= 200).length,n));
}

if (import.meta.main) {
  const dir = DEFAULT_SESSION_USAGE_DIR;
  const files = process.argv[2] ? [process.argv[2]] : !existsSync(dir) ? [] :
    readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort().reverse().map(f => join(dir,f));
  let found = false;
  for (const file of files) {
    const rows = [];
    for (const line of readFileSync(file,"utf8").split("\n")) {
      try { const r = JSON.parse(line); if (r?.type === "scribe-turn" || r?.type === "latency") rows.push(r); }
      catch { /* 追記中の行 */ }
    }
    const s = summarize(rows);
    if (!s.count) continue;
    console.log(file);
    print(s);
    found = true;
    break;
  }
  if (!found) console.log("まだ計測記録がありません。Scribe v3 Live で会話してから再実行してください。");
}
