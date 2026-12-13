// @ts-check
import { html } from "../../vendor/htm.preact.standalone.mjs";

/**
 * 状態表示（色ドット + 文言・§7）。view は channelStatusView / chatStatusView の
 * {text, className} 構造体（hooks 非使用・vnode 走査テスト対象）。
 * @param {{ view: { text: string; className: string } }} props
 */
export function DrawerStatus({ view }) {
  return html`<span class=${"drawer-status " + view.className}>${view.text}</span>`;
}

/** POST の応答を {ok, status, j} にそろえる（全ハンドラ共通）。 @param {any} r */
export const responseOf = (r) => r.json().then((/** @type {any} */ j) => ({ ok: r.ok, status: r.status, j }));

/** @param {any} fetchImpl */
export function settingsRequests(fetchImpl) {
  const doFetch = (/** @type {string} */ path, /** @type {any} */ init = undefined) =>
    (fetchImpl || globalThis.fetch)(path, init);
  /** JSON の POST（全ハンドラ共通）。 @param {string} path @param {unknown} body */
  const postJson = (path, body) =>
    doFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(responseOf);
  return { doFetch, postJson };
}

/**
 * @typedef {ReturnType<typeof settingsRequests> & {
 *   activeCategory: string, settings: any, applySnapshot: (s: any) => void,
 *   notifications?: any, streamLocked: boolean
 * }} TabProps
 * @typedef {TabProps & {
 *   fetchImpl?: any, streamPrepSaving: boolean,
 *   saveStreamPrep: (request: () => Promise<{ok: boolean, j: any}>) => Promise<void>
 * }} PreparationProps
 */
