// @ts-check
import { html, useEffect, useState } from "../vendor/htm.preact.standalone.mjs";

/** @param {{ settings?: { frameCount: number; intervalMs: number } | null; fetchImpl?: typeof fetch; report?: (operation: string, failure?: unknown) => void; experience?: string }} props */
export function VisionHistorySettings({ settings, report, experience = "discord-panel", fetchImpl = globalThis.fetch }) {
  const savedCount = settings?.frameCount ?? 3;
  const savedInterval = settings?.intervalMs ?? 500;
  const [frameCount, setFrameCount] = useState(String(savedCount));
  const [intervalMs, setIntervalMs] = useState(String(savedInterval));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("保存済み");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (status === "未保存") return;
    setStatus("保存済み");
    setFrameCount(String(savedCount));
    setIntervalMs(String(savedInterval));
  }, [savedCount, savedInterval]);

  const id = experience + "-frame-count";
  const validCount = Number.isInteger(+frameCount) && +frameCount >= 1 && +frameCount <= 6;
  const validInterval = Number.isInteger(+intervalMs) && +intervalMs >= 250 && +intervalMs <= 5000;
  return html`<form class="vision-history-settings" onSubmit=${async (event) => {
    event.preventDefault();
    if (saving || !settings || !validCount || !validInterval) return;
    setSaving(true);
    setFailed(false);
    setStatus("");
    try {
      const response = await fetchImpl("/api/vision-history", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ frameCount: Number(frameCount), intervalMs: Number(intervalMs) })
      });
      if (!response.ok) throw Object.assign(new Error(), { status: response.status });
      const { visionHistory } = await response.json();
      setFrameCount(String(visionHistory.frameCount));
      setIntervalMs(String(visionHistory.intervalMs));
      setStatus("保存済み");
    } catch (error) {
      setStatus("未保存");
      setFailed(true);
      report?.("visionHistory", error);
    } finally {
      setSaving(false);
    }
  }}>
    <div class="drawer-row">
      <label for=${id}>発話時に渡す画像</label>
      <label><input id=${id} aria-label="渡す枚数" type="number" min="1" max="6" step="1" required value=${frameCount}
        aria-invalid=${!validCount} disabled=${saving || !settings}
        onInput=${(event) => { setFrameCount(event.target.value); setStatus("未保存"); }} />枚</label>
      <label>取得間隔 <input type="number" min="250" max="5000" step="1" required value=${intervalMs}
        aria-invalid=${!validInterval} disabled=${saving || !settings}
        onInput=${(event) => { setIntervalMs(event.target.value); setStatus("未保存"); }} />ms</label>
      <button type="submit" disabled=${!settings || !validCount || !validInterval} aria-disabled=${saving || !settings || !validCount || !validInterval}>保存</button>
      <span role="status">${!settings ? "設定を確認中" : !validCount ? "1〜6 枚" : !validInterval ? "250〜5000 ms" : saving ? "保存中" : failed && !report ? "未保存（画面履歴を保存できませんでした）" : status}</span>
    </div>
  </form>`;
}
