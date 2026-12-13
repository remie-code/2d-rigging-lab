// @ts-check
/** 観測行と通知履歴を同じ時系列で表示する。詳細表示中は追従と閲覧位置の更新を止める。 */
import { html, useRef, useState, useLayoutEffect, useMemo } from "../vendor/htm.preact.standalone.mjs";


import { notificationCopyText, useSettingsNotifications } from "./settings/notifications.mjs";
import { formatClock } from "../view-logic/format-time.mjs";

/** 末尾追従とみなすスクロール残量の閾値（px）。 */
export const STICK_THRESHOLD_PX = 40;

/**
 * スクロール位置から「末尾に貼り付いている」かを判定する純関数（fixture 対象）。
 * @param {{ scrollTop: number; scrollHeight: number; clientHeight: number }} m
 * @returns {boolean}
 */
export function isStuckToBottom({ scrollTop, scrollHeight, clientHeight }) {
  return scrollHeight - scrollTop - clientHeight < STICK_THRESHOLD_PX;
}

/**
 * 行レコード 1 件の描画（rows.mjs の行レコード契約に対する機械的な写像）。
 * 行構造は現 cockpit.html の DOM 構築（time/who/marker/text/lat/img）と機能同値。
 * @param {{ row: any }} props
 */
export function FeedRow({ row }) {
  switch (row.kind) {
    case "speaking":
      // showSpeakingRow :374-384 同値（時刻空・who "you"・固定文言）。
      return html`<div class="row speaking">
        <span class="time"></span><span class="who">you</span><span class="text">······(speaking)</span>
      </div>`;
    case "transcript":
      // addTranscriptRow :386-408 同値（lat は live 行のみ・rows.mjs で null 済み）。
      return html`<div class=${row.rowClass}>
        <span class="time">${row.timeText}</span><span class="who">${row.whoText}</span><span class="marker" />
        <span class="text">${row.text}</span>${row.latText != null ? html`<span class="lat">${row.latText}</span>` : null}
      </div>`;
    case "ghost":
      // addGhostRow :417-429 同値（話者不明のため who は空）。
      return html`<div class="row ghost">
        <span class="time">${row.timeText}</span><span class="who" /><span class="marker" />
        <span class="text">${row.text}</span>
      </div>`;
    case "expression":
      // addExpressionRow :466-482 同値の文字列 + §7 の器（サブ行インデント + ↳）。
      return html`<div class="row expression">
        <span class="time">${row.timeText}</span><span class="sub-arrow">↳</span>
        <span class="who">${row.whoText}</span><span class="text">${row.text}</span>
      </div>`;
    case "vision-marker":
      // addVisionMarkerRow :487-507 同値（サムネは data URI を <img> にだけ渡す・非保存）。
      return html`<div class="row vision-marker" data-fire-id=${row.fireId}>
        <span class="time">${row.timeText}</span><span class="who">${row.whoText}</span>
        <span class="marker">${row.markerText}</span><span class="text">${row.text}</span>
        ${row.thumbSrc ? html`<img class="vision-thumb" alt="captured window thumbnail" src=${row.thumbSrc} />` : null}
        ${row.frames?.length ? html`<div class="vision-frames">${row.frames.map((frame, index) => html`
          <figure class="vision-frame" key=${index}>
            ${frame.src ? html`<img class="vision-thumb" loading="lazy" alt=${"ゲーム画面 " + frame.label} src=${frame.src} />` : null}
            <figcaption>${frame.label}</figcaption>
          </figure>`
        )}</div>` : null}
        ${row.imagesUnavailable ? html`<span>画像はログの保持上限により省略</span>` : null}
      </div>`;
    case "fire-marker":
    case "barge-in-marker":
    case "self-fire-marker":
    case "judgment-marker":
    case "neutral-marker":
    case "recall-marker":
      // addFireMarkerRow :448-461 / addBargeInMarkerRow :512-525 / addSelfFireMarkerRow :531-543 同値。
      return html`<div class=${"row " + row.kind}>
        <span class="time">${row.timeText}</span><span class="who">${row.whoText}</span>
        <span class="marker">${row.markerText}</span><span class="text">${row.text}</span>
      </div>`;
    default:
      return null;
  }
}

const noNotifications = { getSnapshot: () => empty, subscribe: () => () => {} };
const empty = { records: [], selectedId: null };

/** @param {any} props */
function FailureRow({ row, expanded, toggle, disabled }) {
  const [status, setStatus] = useState("");
  const label = row.failure || row.label;
  const at = new Date(row.atMs);
  async function copy() {
    // Diagnostic text can contain user input. Copy only fixed labels and numeric statuses.
    const text = row.failure
      ? [at.toISOString(), row.failure, row.safeCause].join(" / ")
      : notificationCopyText(row);
    try {
      await navigator.clipboard.writeText(text);
      setStatus("コピーしました");
    } catch {
      setStatus("コピーできませんでした");
    }
  }
  return html`<div class="row feed-failure" data-error-id=${row.id} aria-current=${expanded ? "true" : null}>
    <span class="time">${row.timeText || formatClock(row.atMs)}</span>
    <span class="who">エラー</span>
    <div class="text">
      <button type="button" aria-expanded=${expanded} disabled=${disabled} onClick=${toggle}>${expanded ? "▾" : "▸"} ${label}</button>
      ${row.failure ? html`<div>${row.markerText} ${row.whoText} ${row.text}</div>` : null}
      ${expanded && html`<div class="feed-detail">
        <div>発生日時　${at.toLocaleString("ja-JP")}</div>
        <div>操作　${label}</div>
        <div>原因　${row.safeCause || row.cause}</div>
        <button type="button" onClick=${copy}>詳細をコピー</button> <span role="status">${status}</span>
      </div>`}
    </div>
  </div>`;
}

/** @param {{ rows: any[]; usageNote?: string; discarded?: number | string; uptimeText?: string;
 * active?: boolean; notifications?: any; onReturnFromDetails?: (() => void) | null }} props */
export function Feed({ rows, usageNote, discarded, uptimeText, active = true, notifications, onReturnFromDetails }) {
  const { records, selectedId } = useSettingsNotifications(notifications ?? noNotifications);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [expanded, setExpanded] = useState(/** @type {any} */ (null));
  const selected = selectedId ?? expanded;
  const scroll = useRef(/** @type {HTMLElement | null} */ (null));
  const filter = useRef(/** @type {HTMLButtonElement | null} */ (null));
  // Preserve each view independently. Detail navigation never writes these positions.
  const positions = useRef([{ top: 0, follow: true }, { top: 0, follow: true }]);
  const position = positions.current[Number(errorsOnly)];
  const [following, setFollowing] = useState(true);
  const entries = useMemo(() => {
    const list = errorsOnly ? rows.filter(row => row.failure) : rows.slice();
    // Keep the original order of observation rows (including speaking and historical rows).
    const merged = [];
    let i = 0;
    for (const row of list) {
      while (i < records.length && records[i].atMs < row.atMs) merged.push(records[i++]);
      merged.push(row);
    }
    return merged.concat(records.slice(i));
  }, [rows, records, errorsOnly]);

  function jump() {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    position.follow = true;
    setFollowing(true);
  }

  function onScroll() {
    const el = scroll.current;
    if (!active || !el?.clientHeight || selected != null) return;
    position.top = el.scrollTop;
    position.follow = isStuckToBottom(el);
    setFollowing(position.follow);
  }

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!active || !el) return;
    if (selected != null) {
      const target = el.querySelector('[aria-current="true"]');
      if (target) {
        el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top;
        if (selectedId) target.querySelector("button")?.focus({ preventScroll: true });
      }
    } else {
      el.scrollTop = position.follow ? el.scrollHeight : position.top;
      setFollowing(position.follow);
    }
  }, [active, selected, position]);

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!active || !el) return;
    if (selected == null && position.follow) jump();
    // A delayed event may be inserted above the detail (including equal timestamps).
    if (selected == null) return;
    const target = el.querySelector('[aria-current="true"]');
    if (target) {
      const bounds = el.getBoundingClientRect();
      const row = target.getBoundingClientRect();
      if (row.top >= bounds.bottom || row.bottom <= bounds.top) el.scrollTop += row.top - bounds.top;
    }
  }, [active, entries, selected, position]);

  // Lazy thumbnails can grow a row after the render has already scrolled to the end.
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !active || selected != null) return;
    const align = () => { if (position.follow) el.scrollTop = el.scrollHeight; };
    el.addEventListener("load", align, true);
    const observer = new ResizeObserver(align);
    observer.observe(el);
    return () => {
      el.removeEventListener("load", align, true);
      observer.disconnect();
    };
  }, [active, selected, position]);

  function leave() {
    if (selectedId && onReturnFromDetails) onReturnFromDetails();
    else if (selectedId) notifications.returnFromDetails();
    else {
      filter.current?.focus({ preventScroll: true });
      setExpanded(null);
    }
  }

  return html`
    <section class="feed-panel" aria-label="observation feed">
      <div class="feed-tools">
        <button type="button" ref=${filter} aria-pressed=${errorsOnly} disabled=${!!selectedId}
          onClick=${() => { setExpanded(null); setErrorsOnly(!errorsOnly); }}>エラーのみ</button>
        ${selected != null ? html`<button type="button" class="feed-return" onClick=${leave}>戻る</button>`
          : following ? html`<span class="feed-live">● 最新のログを表示中</span>`
          : html`<button class="jump-to-latest" type="button" onClick=${jump}>最新へ ↓</button>`}
        <span class="feed-stats">稼働時間 <span class="footer-uptime">${uptimeText}</span>　破棄 <span class="footer-discarded">${discarded}</span> 件</span>
      </div>
      <div class="feed-columns" aria-hidden="true"><span>時刻</span><span>話者・処理</span><span>内容</span><span>所要時間</span></div>
      <div class="feed-scroll" role="log" aria-live="polite" ref=${scroll} onScroll=${onScroll}>
        ${entries.map(row => row.kind && !row.failure
          ? html`<${FeedRow} key=${row.id} row=${row} />`
          : html`<${FailureRow} key=${row.id} row=${row} expanded=${row.id === selected} disabled=${!!selectedId && !!row.kind}
              toggle=${() => {
                if (row.id === selected) leave();
                else if (selectedId && !row.kind) notifications.showDetails(row.id);
                else if (!selectedId) setExpanded(row.id);
              }} />`)}
        ${!entries.length && html`<p>${errorsOnly ? "エラーはありません" : "ログはありません"}</p>`}
      </div>
      <div class="feed-meta"><span class="usage-note">${usageNote}</span></div>
    </section>
  `;
}
