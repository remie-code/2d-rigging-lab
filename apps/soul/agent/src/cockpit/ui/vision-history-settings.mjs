// @ts-check
import { html, useEffect, useState } from "../vendor/htm.preact.standalone.mjs";

/** @param {{ settings?: { frameCount: number; intervalMs: number } | null; fetchImpl?: typeof fetch }} props */
export function VisionHistorySettings({ settings, fetchImpl = globalThis.fetch }) {
  const savedCount = settings?.frameCount ?? 3;
  const savedInterval = settings?.intervalMs ?? 500;
  const [frameCount, setFrameCount] = useState(String(savedCount));
  const [intervalMs, setIntervalMs] = useState(String(savedInterval));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    setFrameCount(String(savedCount));
    setIntervalMs(String(savedInterval));
  }, [savedCount, savedInterval]);

  return html`<form class="vision-history-settings" onSubmit=${async (event) => {
    event.preventDefault();
    setSaving(true);
    setStatus("");
    try {
      const response = await fetchImpl("/api/vision-history", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ frameCount: Number(frameCount), intervalMs: Number(intervalMs) })
      });
      if (!response.ok) throw new Error("画面履歴を保存できない");
      const { visionHistory } = await response.json();
      setFrameCount(String(visionHistory.frameCount));
      setIntervalMs(String(visionHistory.intervalMs));
      setStatus("保存済み");
    } catch {
      setStatus("画面履歴を保存できない");
    } finally {
      setSaving(false);
    }
  }}>
    <div class="drawer-row">
      <label>渡す枚数 <input type="number" min="1" max="6" step="1" required value=${frameCount}
        disabled=${saving || !settings} onInput=${(event) => setFrameCount(event.target.value)} /></label>
      <label>取得間隔（ms） <input type="number" min="250" max="5000" step="1" required value=${intervalMs}
        disabled=${saving || !settings} onInput=${(event) => setIntervalMs(event.target.value)} /></label>
      <button type="submit" disabled=${saving || !settings}>保存</button>
    </div>
    ${status ? html`<span class="drawer-note" role="status">${status}</span>` : null}
  </form>`;
}
