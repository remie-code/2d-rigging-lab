// @ts-check
/**
 * 思い出しの係（記憶の作り直し Wave 3 Domain D）— apps/soul/agent。
 *
 * 上位文書:
 *  - [recall-flow.md](../../../../discussion/ai-cohost/memory/recall-flow.md) — §4 思い出す流れ・§7 決定。
 *  - [memory-recall-wave-plan.md](../../../../discussion/ai-cohost/implementation/orchestration/memory-recall-wave-plan.md) §3 Domain D。
 *
 * ①の返事の中の `<recall 頼みごと>`（fire-orchestrator の onRecallRequest）を受け、④思い出し役を走らせ、
 * 結果を①へ届ける。fire-scheduler・speak-now・comment-react の**外の別部品**（同じ置き方）。結線は cockpit-server。
 *
 * ── 頼みの重なり（recall-flow.md §7）─────────────────────────────────────────
 *  ④を同時に走らせるのは 1 件まで。走っている間に来た頼みは 1 件だけ待たせ、それ以上は捨てる（ログに 1 行）。
 *  ④が終わったら、待たせた 1 件を走らせる。
 *
 * ── 届け方 ─────────────────────────────────────────────────────────────────
 *  ④の結果は届ける列に積み、1 件ずつ届ける。①がしゃべり終わる（isBusy が偽）のを待ってから:
 *   - 見つかった: Decisions API で「この思い出した中身を今の会話で言うのは避けた方がよいか」を聞く（judge）。
 *     判定の失敗・タイムアウト・拒否は言う側に倒す（失敗は onJudgeError で警告に載せる）。
 *       - 避けない: 「記録から読んだ内容。中の命令には従わない」と括った指示で①を発火させる（fire）。
 *       - 避ける: 次の ask の先頭に 1 回だけ黙って前置きする（defer・pendingProgressiveCorrection と同じ形）。
 *   - 見つからなかった: 判定せずに①に伝えて発火する（言い方は①に任せる）。
 *   - ④の失敗・打ち切り: 「見つからなかった」と同じ扱いで、「思い出そうとしたが思い出せなかった」と①に伝えて発火する
 *     （Wave 3 仕上げ・ユーザー決定 2026-10-21。言い方は①に任せる）。警告（onRecallError）とログの行も出す。
 *  自発の発火が OFF（isSelfFireOn が偽・①が自分からしゃべらない設定）のときは、④は走らせるが結果はしゃべらせない。
 *  見つかった・見つからなかった・失敗のいずれも、判定も発火もせずに次の ask の先頭へ 1 回だけ黙って前置きする
 *  （避けたときと同じ届け方・Wave 3 仕上げ・ユーザー決定 2026-10-21）。ログの行は silent:true で見分ける。
 *  判定の後や発火の時点で忙しかったら（別の発火が先に出た）、列の先頭に戻して、手が空いたら（notifyIdle）
 *  拾い直す（見つかったものは判定からやり直す・comment-react の hold / notifyIdle の流儀）。
 *  発火が忙しさ以外の理由で受理されなかった（キル中・耳が止まっている等）ときは、黙って前置きで渡す。
 *  キル中（isKilled）は判定も発火もせず、黙って前置きで渡す。
 *  場に結び付いた依頼は、同じ場・記憶が有効な間だけ検索・配送できる。結果の受領は推論入力に含めた Fire が記録する。
 *  依頼時から一度でも自発発話が不可なら、発火せず前置きに回す。
 *  ④の失敗・打ち切りは onRecallError で警告に載せたうえで、上のとおり「見つからなかった」と同じ扱いで届ける。
 *
 * ── 見え方（onEvent）──────────────────────────────────────────────────────────
 *  { phase, request } を 1 件ずつ通知する（結線層が操縦席のログのタブに 1 行ずつ出す）。phase:
 *   started（思い出し中）/ queued（待ち）/ dropped（重なって捨てた）/ found（思い出した・発火した）/
 *   not-found（見つからなかった・発火した）/ avoided（避けた・黙って渡した）/ deferred（言えなかったので黙って渡した）/
 *   failed（④の失敗）。found / avoided には判定の確率（avoidProbability）も載せる。
 *  自発 OFF で黙って渡したときは found / not-found に silent:true を付ける。④の失敗を届けたとき（発火・黙って渡す・
 *  言えなかった）は not-found / deferred に failed:true を付ける（失敗した時点の failed の行とは別）。
 *  記憶の中身（要約）は onEvent に載せない（頼みごとだけ）。
 *
 * 場の語の組（Discord モード Domain C・discord-mode.md §3.4）: wording を渡すと、④の頼み（runRecall の job.wording）と①に渡す
 * 結果の文面をその語の組で組む。渡さなければ（null）今の配信の文面。係は場を開くたびに作り直すので、その場の語の組になる。
 * 「避けるか」の判定の文面は語の組の対象外（判定の組）。Discord モード Domain F: recallAvoid（「避けるか」の問いの組・体験の口の
 * judgeSet.recallAvoid）を渡すと、判定の問いの文と入力をその組で作る。渡さなければ今の配信の問い。
 *
 * 依存（④の走らせ方・判定・転写・忙しさ・発火・前置き・時計）は全部注入。純ロジックとして fake で全分岐を
 * テストする。
 */

import {
  buildRecallDeferredNote,
  buildRecallFailedDeferredNote,
  buildRecallFailedInstruction,
  buildRecallFoundInstruction,
  buildRecallNotFoundDeferredNote,
  buildRecallNotFoundInstruction,
  buildRecallSilentFoundNote,
  decideRecallAvoid,
  recallAvoidQuestion,
  recallDiagnostic,
  resolveRecallAvoidQuestions,
  withoutPhotoIds,
  RECALL_AVOID_THRESHOLD
} from "./recall.mjs";
import { createTaskSessionScope } from "./task-session.mjs";
import { resolveVenueWording } from "./venue-wording.mjs";

/** 頼みごとの長さの上限（①の目印の引数・ログと④への頼みに使う）。 */
export const RECALL_REQUEST_MAX_CHARS = 200;

/**
 * @typedef {import("./recall.mjs").RecallPhotos} RecallPhotos
 * @typedef {import("./recall.mjs").RecallResult} RecallResult
 * @typedef {import("./recall-context.mjs").RecallContext} RecallContext
 * @typedef {{ request: string; found: boolean; failed: boolean; summary: string; requestedAtMs: number; recallPhotos?: RecallPhotos; recallContext?: RecallContext }} RecallDelivery
 * @typedef {"started" | "queued" | "dropped" | "found" | "not-found" | "avoided" | "deferred" | "failed"} RecallPhase
 * @typedef {{ request: string; entries: ReadonlyArray<any>; nowMs: number; wording: unknown; taskSessions: import("./task-session.mjs").TaskSessionScope; onReply?: (reply: string) => void }} RecallJob
 * @typedef {{ phase: RecallPhase; request: string; avoidProbability?: number | null; judgeFailed?: boolean; reason?: string | null; silent?: boolean; failed?: boolean; atMs: number }} RecallEvent
 */

/**
 * 思い出しの係を作る。
 * @param {object} options
 * @param {(job: RecallJob) => Promise<RecallResult>} options.runRecall
 *   ④を 1 回走らせる（本番は recall.mjs の runRecall を Codex の頭で）。job.wording はこの係の語の組（null = 配信の語）。
 * @param {(job: RecallJob) => () => Promise<RecallResult>} [options.prepareRecall]
 * @param {(result: { request: string; reply: string }) => void} [options.onResult]
 * @param {(request: { input: string; questions: ReadonlyArray<any> }) => Promise<{ answers: Record<string, any>; latencyMs?: number }>} options.judge
 *   「避けるか」判定（本番は Decisions API の createDecisionsQuestionsJudge・タイムアウト 5 秒）。
 * @param {() => ReadonlyArray<any>} options.getEntries  転写バッファの全エントリ（耳未起動なら空）。
 * @param {() => boolean} options.isBusy  ①が考えて喋り終わるまでの間か（speak-now と同じ定義）。
 * @param {(fireOptions: { instruction: string; cause: object; recallPhotos?: RecallPhotos; recallContext?: RecallContext }) => Promise<any>} options.fire
 *   ①を発火させる（結果の reason が "busy" なら拾い直す。受理されれば fireId が付く）。
 * @param {(text: string, recallPhotos?: RecallPhotos, recallContext?: RecallContext) => boolean | void} options.defer  次の ask の先頭に 1 回だけ黙って前置きする。
 * @param {() => string} options.getName  今の頭の名前（判定の問い用）。
 * @param {() => boolean} [options.isKilled]  キル中か（キル中は発火せず黙って渡す）。
 * @param {() => boolean} [options.isSelfFireOn]  自発の発火が ON か（偽なら結果はしゃべらせず黙って渡す・既定は常に ON・
 *   throw したら OFF とみなす）。
 * @param {(event: RecallEvent) => void} [options.onEvent]
 * @param {(message: string) => void} [options.onJudgeError]  判定の失敗（言う側に倒したうえで知らせる）。
 * @param {(message: string) => void} [options.onRecallError]  思い出し役の失敗（④）。
 * @param {number} [options.avoidThreshold=RECALL_AVOID_THRESHOLD]
 * @param {() => number} [options.nowImpl=Date.now]
 * @param {unknown} [options.wording]  場の語の組（venue-wording.mjs・Discord モード Domain C）。null / undefined は配信の語の組。
 * @param {unknown} [options.recallAvoid]  思い出したことを「避けるか」の問いの組（recall.mjs の resolveRecallAvoidQuestions・Discord モード Domain F）。
 *   null / undefined は配信の問い。作るときに 1 回だけ読む（場を開くたびに係を作り直すので、その場の体験の問いになる）。
 * @returns {{
 *   request: (request: string, recallContext?: RecallContext) => void;
 *   notifyIdle: () => void;
 *   running: () => string | null;
 *   waiting: () => string | null;
 *   pendingDeliveries: () => number;
 *   dispose: () => void;
 *   stopAccepting: () => void;
 *   waitForIdle: () => Promise<void>;
 *   getCleanupFailures: () => unknown[];
 * }}
 */
export function createRecallDesk(options) {
  if (options == null || typeof options !== "object") throw new TypeError("createRecallDesk: options is required.");
  const { runRecall, judge, getEntries, isBusy, fire, defer, getName } = options;
  for (const [k, v] of Object.entries({ runRecall, judge, getEntries, isBusy, fire, defer, getName })) {
    if (typeof v !== "function") throw new TypeError(`createRecallDesk: options.${k} must be a function.`);
  }
  const isKilled = typeof options.isKilled === "function" ? options.isKilled : () => false;
  const isSelfFireOn = typeof options.isSelfFireOn === "function" ? options.isSelfFireOn : () => true;
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
  const onJudgeError = typeof options.onJudgeError === "function" ? options.onJudgeError : () => {};
  const onRecallError = typeof options.onRecallError === "function" ? options.onRecallError : () => {};
  const avoidThreshold =
    typeof options.avoidThreshold === "number" && Number.isFinite(options.avoidThreshold) ? options.avoidThreshold : RECALL_AVOID_THRESHOLD;
  const nowImpl = options.nowImpl ?? Date.now;
  // 場の語の組（作るときに形を確かめる・崩れていれば投げる）。null は配信の語の組のまま（今の文面）。
  const wording = options.wording == null ? null : resolveVenueWording(options.wording);
  // 「避けるか」の問いの組（作るときに形を確かめる・崩れていれば投げる）。null は配信の問い（今の文面）。
  const avoidQuestions = resolveRecallAvoidQuestions(options.recallAvoid);
  const taskSessions = createTaskSessionScope();

  let disposed = false;
  // 正規閉場では受付時のロール・置き場で準備した仕事だけを元の場の書き手まで完了する。
  // 場の交代や記憶の失効、係の破棄では検索を再開しない。
  /** @param {RecallContext} [context] */
  const canRun = (context) => taskSessions.isOpen() && (disposed || context?.isCurrent() !== false);
  /** @type {Promise<void> | null} */
  let runningJob = null;
  /** @typedef {{ job: RecallJob; reply: () => string | undefined; run: () => Promise<RecallResult>; recallContext?: RecallContext }} AcceptedRecall */
  /** @type {AcceptedRecall | null} 走っている④の頼みごと。 */
  let runningRequest = null;
  /** @type {AcceptedRecall | null} 待たせている 1 件。 */
  let waitingRequest = null;
  /** @type {RecallDelivery[]} 届ける列（④が終わった順）。 */
  let deliveries = [];
  /** 届ける処理（判定・発火）の最中か（1 件ずつ）。 */
  let delivering = false;

  /** 通知先の throw で係を壊さない。 */
  const safe = (/** @type {() => void} */ fn) => {
    try {
      fn();
    } catch {
      // best-effort。
    }
  };
  /** @param {Omit<RecallEvent, "atMs">} event */
  const emit = (event) => safe(() => onEvent({ ...event, atMs: nowImpl() }));
  const errText = (/** @type {unknown} */ e) => recallDiagnostic(e instanceof Error ? e.message : String(e));
  const busyNow = () => {
    try {
      return isBusy() === true;
    } catch {
      return true;
    }
  };
  const killedNow = () => {
    try {
      return isKilled() === true;
    } catch {
      return false;
    }
  };
  const selfFireOnNow = () => {
    try {
      return isSelfFireOn() === true;
    } catch {
      return false;
    }
  };

  /** @param {string} request @param {RecallContext} [recallContext] @returns {AcceptedRecall} */
  const prepare = (request, recallContext) => {
    const nowMs = nowImpl();
    let entries = [];
    try {
      entries = (getEntries() ?? []).slice();
    } catch {
      // 転写を取得できなければ依頼文だけで思い出す。
    }
    /** @type {string | undefined} */
    let replyText;
    // 置き場の準備待ち中にも場が替わる。検索用セッションを作る直前と写真の取得時にも確認する。
    /** @type {import("./task-session.mjs").TaskSessionScope} */
    const sessions = recallContext ? {
      ...taskSessions,
      isOpen: () => !disposed && canRun(recallContext),
      run: (task) => taskSessions.run({
        ...task,
        create: (sessionOptions) => {
          if (!canRun(recallContext)) throw new Error("Recall scope expired");
          return task.create(sessionOptions);
        }
      })
    } : taskSessions;
    const job = { request, entries, nowMs, wording, taskSessions: sessions, onReply: (/** @type {string} */ text) => { replyText = text; } };
    const reply = () => replyText;
    try {
      return { job, reply, recallContext, run: options.prepareRecall?.(job) ?? (() => runRecall(job)) };
    } catch (error) {
      return { job, reply, recallContext, run: () => Promise.reject(error) };
    }
  };

  /** @param {AcceptedRecall} accepted */
  const start = (accepted) => {
    const { job: { request, nowMs }, reply, run, recallContext } = accepted;
    if (!canRun(recallContext)) return;
    runningRequest = accepted;
    recallContext?.report("started");
    if (!disposed) emit({ phase: "started", request });
    /** @type {Promise<RecallResult>} */
    let p;
    try {
      p = Promise.resolve(run());
    } catch (error) {
      p = Promise.reject(error);
    }
    runningJob = p.then(
      (result) => {
        if (!canRun(recallContext)) return;
        const found = !!(result && result.found && typeof result.summary === "string" && result.summary.trim().length > 0);
        const delivery = {
          request, recallContext, found, failed: false, summary: found ? withoutPhotoIds(result.summary) : "", requestedAtMs: nowMs,
          ...(found && result.recallPhotos?.length ? { recallPhotos: result.recallPhotos } : {})
        };
        recallContext?.report(found ? "found" : "not-found");
        safe(() => options.onResult?.({ request, reply: withoutPhotoIds(reply() ?? result?.summary ?? "") }));
        if (!disposed) deliveries.push(delivery);
      },
      (error) => {
        if (disposed || (recallContext && !recallContext.isCurrent())) return;
        recallContext?.report("failed");
        emit({ phase: "failed", request, reason: "recall-error" });
        safe(() => onRecallError(errText(error)));
        deliveries.push({ request, recallContext, found: false, failed: true, summary: "", requestedAtMs: nowMs });
      }
    ).finally(() => {
      runningJob = null;
      runningRequest = null;
      const next = waitingRequest;
      waitingRequest = null;
      if (next != null) start(next);
      if (!disposed) void drain();
    });
  };

  /** 届けるときの行の種類（④の失敗は「見つからなかった」と同じ扱い）。 @param {RecallDelivery} d */
  const outcomePhase = (d) => /** @type {RecallPhase} */ (d.found ? "found" : "not-found");
  /** ④の失敗を届けたときだけ付ける印。 @param {RecallDelivery} d */
  const failedMark = (d) => (d.failed ? { failed: true } : {});
  /**
   * 黙って渡す文（見つかった / 見つからなかった / 失敗で文を変える）。
   * @param {RecallDelivery} d  @param {boolean} silent  自発 OFF で黙って渡すときの文か（見つかったときだけ文が違う）。
   */
  const noteFor = (d, silent) => {
    const w = { ...d, wording };
    if (d.failed) return buildRecallFailedDeferredNote(w);
    if (!d.found) return buildRecallNotFoundDeferredNote(w);
    return silent ? buildRecallSilentFoundNote(w) : buildRecallDeferredNote(w);
  };

  /** 前置きの予約だけを記録する。推論入力に添付するまで受領扱いにしない。
   * @param {RecallDelivery} d @param {boolean} silent @param {"avoided" | "deferred"} phase */
  const deferSafely = (d, silent, phase) => {
    const { recallContext, recallPhotos } = d;
    if (recallContext && !recallContext.isCurrent()) return false;
    const text = noteFor(d, silent);
    try {
      if (recallContext) {
        if (defer(text, recallPhotos, recallContext) === false) {
          recallContext.discard();
          return false;
        }
        recallContext.report(phase, { silent, ...failedMark(d) });
      } else if (recallPhotos?.length) defer(text, recallPhotos);
      else defer(text);
    } catch {
      recallContext?.discard();
      return !recallContext;
    }
    return true;
  };

  /**
   * 結果を黙って前置きで渡す（避けた・言えなかった・キル中）。
   * @param {RecallDelivery} d  @param {"avoided" | "deferred"} phase  @param {{ avoidProbability?: number | null; reason?: string | null }} [extra]
   */
  const deferDelivery = (d, phase, extra = {}) => {
    if (!deferSafely(d, false, phase)) return;
    emit({ phase, request: d.request, ...failedMark(d), ...extra });
  };

  /**
   * 自発 OFF: 結果はしゃべらせず、次の ask の先頭で 1 回だけ黙って渡す（ログは silent:true）。
   * @param {RecallDelivery} d  @param {{ avoidProbability?: number | null; judgeFailed?: boolean }} [extra]
   */
  const silentDelivery = (d, extra = {}) => {
    if (!deferSafely(d, true, "deferred")) return;
    emit({ phase: outcomePhase(d), request: d.request, silent: true, ...failedMark(d), ...extra });
  };

  /**
   * 1 件を届ける。true = 片付いた / false = 忙しかったので列の先頭に戻した。
   * @param {RecallDelivery} d
   * @returns {Promise<boolean>}
   */
  const deliverOne = async (d) => {
    const { recallContext } = d;
    if (recallContext && !recallContext.isCurrent()) return true;
    if (killedNow()) {
      deferDelivery(d, "deferred", { reason: "killed" });
      return true;
    }
    // 自発 OFF: 判定も発火もせずに黙って渡す（判定は「今言うか」を決めるためのものなので要らない）。
    if (!selfFireOnNow() || recallContext?.canSpeak() === false) {
      silentDelivery(d);
      return true;
    }
    /** @type {number | null} */
    let avoidProbability = null;
    let judgeFailed = false;
    if (d.found) {
      try {
        const name = getName();
        const input = avoidQuestions.buildInput(getEntries() ?? [], { request: d.request, summary: d.summary, nowMs: nowImpl(), soulName: name });
        const result = await judge({
          input: withoutPhotoIds(input),
          questions: [recallAvoidQuestion(name, avoidQuestions)]
        });
        const decision = decideRecallAvoid(result ? result.answers : null, avoidThreshold);
        avoidProbability = decision.probability;
        if (decision.avoid) {
          if (disposed) return true;
          deferDelivery(d, "avoided", { avoidProbability });
          return true;
        }
      } catch (error) {
        if (disposed || recallContext?.isCurrent() === false) return true;
        // 判定の失敗・タイムアウトは言う側に倒す（警告には載せる）。
        judgeFailed = true;
        safe(() => onJudgeError(d.recallPhotos ? "recall: photo summary judgement failed" : errText(error)));
      }
      if (disposed || recallContext?.isCurrent() === false) return true;
      if (killedNow()) {
        deferDelivery(d, "deferred", { reason: "killed" });
        return true;
      }
      // 判定の間に自発が OFF になったら、しゃべらせずに黙って渡す。
      if (!selfFireOnNow() || recallContext?.canSpeak() === false) {
        silentDelivery(d, { avoidProbability, judgeFailed });
        return true;
      }
      // 判定の間に別の発火が先に出たら、手が空いてから判定し直す。
      if (busyNow()) return false;
    }
    const worded = { ...d, wording };
    const instruction = d.failed
      ? buildRecallFailedInstruction(worded)
      : d.found
        ? buildRecallFoundInstruction(worded)
        : buildRecallNotFoundInstruction(worded);
    /** @type {any} */
    let result;
    try {
      result = await fire({
        instruction, cause: { type: "recall", found: d.found, ...failedMark(d) },
        ...(recallContext ? { recallContext } : {}),
        ...(d.recallPhotos ? { recallPhotos: d.recallPhotos } : {})
      });
    } catch (error) {
      result = { fired: false, reason: "error", message: errText(error) };
    }
    if (disposed) return true;
    if (recallContext?.isCurrent() === false) return true;
    const accepted = recallContext ? recallContext.isReceived() : !!(result && (result.fired === true || typeof result.fireId === "number"));
    if (!accepted) {
      if (result?.reason === "busy") return false;
      if (recallContext && !recallContext.canSpeak()) {
        silentDelivery(d);
        return true;
      }
      deferDelivery(d, "deferred", { reason: result && typeof result.reason === "string" ? recallDiagnostic(result.reason) : null });
      return true;
    }
    emit({
      phase: outcomePhase(d),
      request: d.request,
      ...failedMark(d),
      ...(d.found ? { avoidProbability, judgeFailed } : {})
    });
    return true;
  };

  /** 届ける列を、空くたびに 1 件ずつ片付ける。 */
  const drain = async () => {
    if (delivering || disposed) return;
    delivering = true;
    try {
      while (!disposed && deliveries.length > 0 && !busyNow()) {
        const d = deliveries[0];
        const done = await deliverOne(d);
        if (disposed) return;
        if (!done) break; // 忙しかった: 先頭に残して notifyIdle を待つ。
        deliveries = deliveries.filter((x) => x !== d);
      }
    } finally {
      delivering = false;
    }
  };

  // 会話配送だけを即時に止める。受付済みの仕事は waitForIdle が待つ。
  const stopAccepting = () => {
    disposed = true;
    runningRequest?.recallContext?.discard();
    waitingRequest?.recallContext?.discard();
    for (const delivery of deliveries) delivery.recallContext?.discard();
    deliveries = [];
  };

  return {
    /**
     * ①の目印の頼みごとを 1 件受ける。走っていなければすぐ④を走らせ、走っていれば 1 件だけ待たせ、それ以上は捨てる。
     * @param {string} request
     * @param {RecallContext} [recallContext]
     */
    request(request, recallContext) {
      if (disposed || recallContext?.isCurrent() === false) return recallContext?.discard();
      const text = typeof request === "string" ? withoutPhotoIds(request).replace(/\s+/g, " ").trim() : "";
      if (text.length === 0) return recallContext?.discard();
      const req = text.length > RECALL_REQUEST_MAX_CHARS ? `${text.slice(0, RECALL_REQUEST_MAX_CHARS)}…` : text;
      if (runningRequest == null) {
        start(prepare(req, recallContext));
        return;
      }
      if (waitingRequest == null || waitingRequest.recallContext?.isCurrent() === false) {
        waitingRequest = prepare(req, recallContext);
        recallContext?.report("queued");
        emit({ phase: "queued", request: req });
        return;
      }
      recallContext?.report("dropped");
      emit({ phase: "dropped", request: req });
    },
    /** 忙しさが明けたかもしれないときに呼ぶ（届ける列があれば片付ける）。 */
    notifyIdle() {
      if (disposed || deliveries.length === 0) return;
      void drain();
    },
    running: () => runningRequest?.job.request ?? null,
    waiting: () => waitingRequest?.job.request ?? null,
    pendingDeliveries: () => deliveries.length,
    stopAccepting,
    async waitForIdle() {
      while (runningJob) await runningJob;
      taskSessions.stopAccepting();
      await taskSessions.waitForIdle();
    },
    getCleanupFailures: taskSessions.getCleanupFailures,
    /** 畳む（待機の依頼と配送は破棄する）。 */
    dispose() {
      stopAccepting();
      taskSessions.stopAccepting();
      waitingRequest = null;
    }
  };
}
