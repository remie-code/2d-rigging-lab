// @ts-check
import { neutralMaterialsKey } from "../../mind/neutral-judge.mjs";

/**
 * @typedef {import("../../channel/neutral-channel.mjs").NeutralContext} Context
 * @typedef {import("../../channel/neutral-channel.mjs").NeutralOutcome} Outcome
 * @typedef {import("../../mind/neutral-judge.mjs").NeutralMaterials} Materials
 * @typedef {Outcome["result"] | "bodyless" | "pending"} Delivery
 * @typedef {Pick<ReturnType<typeof import("../../channel/cockpit-channel.mjs").createLazyChannel>,
 *   "connectionGeneration" | "connectionStatus" | "connect" | "sendNeutral" | "onNeutralGesture">} Channel
 * @typedef {{
 *   channel: Channel | null,
 *   judge: ((input: Materials & {context: Context}, options: {signal: AbortSignal}) =>
 *     Promise<Pick<Context, "attention" | "focus">>) | null,
 *   getMaterials: () => Materials & {revision?: number},
 *   getParticipation: () => Context["participation"],
 *   now?: () => number,
 *   onChange?: () => void,
 *   onDiagnostic?: (event: object) => void
 * }} Dependencies
 */
const REVIEW_MS = 10_000;
const HOLD_MS = 30_000;
const baseline = /** @type {const} */ ({ attention: "none", focus: "normal" });
const attentionNames = { game: "ゲーム", partner: "相方", viewers: "視聴者", none: "指定なし" };
const focusNames = { focused: "集中", normal: "通常", relaxed: "リラックス" };
const participationNames = { listening: "聞き手", speaking: "話し手", neither: "どちらでもない" };
const deliveryNames = { accepted: "受理", rejected: "拒否", unsupported: "未対応", undelivered: "未確認" };

/** @param {Context} context */
function describe({ attention, focus, participation }) {
  return [attentionNames[attention], focusNames[focus], participationNames[participation]].join("・");
}

/** 記録や画面の更新に失敗しても、場の開閉や音声を止めない。 @param {() => void} emit */
function observe(emit) {
  try { emit(); } catch { /* best effort */ }
}

/**
 * 場ごと（KILL 解除も含む）に世代を進める。接続は発話と共有し、ここでは閉じない。
 * @param {Dependencies} deps
 */
export function createNeutralDriver(deps) {
  let generation = 0;
  /** @type {ReturnType<typeof createRun> | null} */
  let active = null;

  function close() {
    const previous = active;
    active = null;
    previous?.stop();
  }

  return {
    /** @param {{ bodyless: boolean }} options */
    open({ bodyless }) {
      close();
      const id = ++generation;
      active = createRun(deps, id, bodyless, () => generation === id);
      active.start();
    },
    close,
    refreshParticipation() { active?.refresh(); },
    snapshot() { return active?.snapshot() ?? null; }
  };
}

/** @param {Dependencies} deps @param {number} generation @param {boolean} bodyless @param {() => boolean} latest */
function createRun(deps, generation, bodyless, latest) {
  const { getMaterials, getParticipation, judge, now = Date.now, onChange, onDiagnostic } = deps;
  const channel = bodyless ? null : deps.channel;
  let stopped = false;
  /** @type {Context} */
  let context = { ...baseline, participation: getParticipation() };
  /** @type {Delivery} */
  let delivery = bodyless ? "bodyless" : "undelivered";
  /** @type {number | null} */
  let connection = null;
  let latestSend = 0;
  let reconnectAt = 0;
  let reviewAt = now() + REVIEW_MS;
  let relaxAt = Infinity;
  /** @type {{key: string | null, revision?: number} | null} */
  let previous = null;
  /** @type {AbortController | null} */
  let pending = null;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;
  /** @type {(() => void) | undefined} */
  let unsubscribe;

  function connected() {
    return channel?.connectionStatus() === "connected" ? channel.connectionGeneration() : null;
  }

  /** @param {string} event @param {string} message @param {object} [details] */
  function record(event, message, details) {
    observe(() => onDiagnostic?.({
      type: "neutral", event, message, generation, connectionGeneration: connection, context, ...details
    }));
  }

  function cancelReview() {
    pending?.abort();
    pending = null;
  }

  /** @param {"set" | "clear"} op @param {number} target */
  async function deliver(op, target) {
    if (!channel) return;
    const index = ++latestSend;
    const request = op === "set" ? { op, generation, context } : { op, generation };
    /** @type {Outcome["result"]} */
    let result = "undelivered";
    try {
      const outcome = await channel.sendNeutral(request, target);
      if (outcome.connectionGeneration === target) result = outcome.result;
    } catch { /* 応答不明。発話用の接続を保ち、同じ要求を再送しない。 */ }
    if (op === "clear") {
      if (latest()) record("clear", `解除の送達　${deliveryNames[result]}`, { delivery: result });
      return;
    }
    // 遅着した受理は、後続の参加変更や別接続の送達確認にはならない。
    if (stopped || index !== latestSend || connection !== target || connected() !== target) return;
    delivery = result;
    record("delivery", `${deliveryNames[result]}　${describe(context)}`, { delivery });
    observe(() => onChange?.());
  }

  /** @param {boolean} changed */
  function publish(changed) {
    const current = connected();
    const replaced = connection !== current;
    if (!changed && !replaced) return;
    if (replaced) {
      connection = current;
      cancelReview();
      delivery = "undelivered";
    }
    if (current !== null && delivery !== "unsupported") {
      delivery = "pending";
      void deliver("set", current);
    } else if (replaced) {
      record("delivery", `切断・未確認　${describe(context)}`, { delivery });
    }
    observe(() => onChange?.());
  }

  function refresh() {
    if (stopped) return;
    const participation = getParticipation();
    const changed = participation !== context.participation;
    if (changed) {
      context = { ...context, participation };
      record("state", `会話参加　${describe(context)}`);
    }
    publish(changed);
  }

  async function reconnect() {
    try {
      await channel?.connect();
      if (!stopped) refresh();
    } catch { /* 次の間隔まで待つ。音声側の再接続を妨げない。 */ }
  }

  /** @param {number} target */
  async function review(target) {
    if (!judge) return;
    const controller = new AbortController();
    pending = controller;
    const current = () => !stopped && !controller.signal.aborted && connected() === target;
    try {
      const { revision, ...materials } = getMaterials();
      // 時間窓から古い行が落ちただけの場合、残った行を新しい材料とみなさない。
      if (revision !== undefined && revision === previous?.revision) return;
      const key = neutralMaterialsKey(materials);
      // 失敗・失効も含め、同じ材料では再試行しない。
      const unchanged = previous?.key === key;
      previous = { revision, key };
      if (!key || unchanged) return;
      const result = await judge({ ...materials, context }, { signal: controller.signal });
      if (!current()) return;
      const { attention, focus } = result;
      const participation = getParticipation();
      const changed = attention !== context.attention || focus !== context.focus || participation !== context.participation;
      context = { attention, focus, participation };
      relaxAt = now() + HOLD_MS;
      record("decision", `判定　${describe(context)}`);
      publish(changed);
    } catch {
      if (current()) record("decision", `判定失敗・保持　${describe(context)}`);
    } finally {
      if (pending === controller) pending = null;
    }
  }

  function tick() {
    if (stopped) return;
    const at = now();
    refresh();
    if (connection === null && channel && at >= reconnectAt &&
        ["idle", "error"].includes(channel.connectionStatus())) {
      reconnectAt = at + REVIEW_MS;
      void reconnect();
    }
    if (at >= reviewAt) {
      reviewAt = at + REVIEW_MS;
      // 通常は判定側のタイムアウトが先。次の判定周期を越えた応答は採用しない。
      cancelReview();
      if (connection !== null && delivery !== "unsupported") void review(connection);
    }
    if (at >= relaxAt && !pending) {
      relaxAt = Infinity;
      if (context.attention === baseline.attention && context.focus === baseline.focus) return;
      context = { ...baseline, participation: context.participation };
      record("decision", `判定の期限切れ・緩和　${describe(context)}`);
      publish(true);
    }
  }

  return {
    start() {
      unsubscribe = channel?.onNeutralGesture((event) => {
        if (stopped || event.generation !== generation || event.connectionGeneration !== connection ||
            connected() !== connection) return;
        record("gesture", `${event.gestureId}　${describe(event.context)}`, {
          gestureId: event.gestureId, context: event.context
        });
      });
      timer = setInterval(tick, 1000);
      timer.unref?.();
      record("state", `開始　${describe(context)}`, { connectionGeneration: connected() });
      publish(true);
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      cancelReview();
      unsubscribe?.();
      if (connection !== null && connection === connected()) void deliver("clear", connection);
      observe(() => onChange?.());
    },
    refresh,
    snapshot() {
      const status = connection === connected() ? delivery : "undelivered";
      return { context: { ...context }, delivery: status };
    }
  };
}
