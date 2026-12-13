// @ts-check
/**
 * @typedef {{ attention: "game"|"partner"|"viewers"|"none", focus: "focused"|"normal"|"relaxed", participation: "listening"|"speaking"|"neither" }} NeutralContext
 * @typedef {{ op: "set", generation: number, context: NeutralContext } | { op: "clear", generation: number }} NeutralRequest
 * @typedef {{ connectionGeneration: number, generation: number, context: NeutralContext, gestureId: string }} NeutralGesture
 * @typedef {{ result: "accepted"|"rejected"|"unsupported"|"undelivered", connectionGeneration: number, code?: string }} NeutralOutcome
 */

export function createNeutralObservers() {
  /** @type {Set<(event: NeutralGesture) => void>} */
  const observers = new Set();
  return {
    /** @param {(event: NeutralGesture) => void} listener */
    subscribe(listener) {
      observers.add(listener);
      return () => { observers.delete(listener); };
    },
    /** @param {NeutralGesture} event */
    emit(event) {
      for (const listener of observers) {
        try {
          Promise.resolve(listener(event)).catch(() => {});
        } catch {
          // A passive log observer must not affect speech or another observer.
        }
      }
    },
    clear() { observers.clear(); }
  };
}

/**
 * @param {number} connectionGeneration
 * @param {string} code
 * @returns {NeutralOutcome}
 */
export function undelivered(connectionGeneration, code) {
  return { result: "undelivered", connectionGeneration, code };
}

/**
 * Per-socket bookkeeping. Track the accepted generation on receipt of a reply,
 * before a subsequent gesture frame in the same read can arrive.
 * @param {number} connectionGeneration
 */
export function createNeutralClient(connectionGeneration) {
  const observers = createNeutralObservers();
  let activeGeneration = 0;
  return {
    onNeutralGesture: observers.subscribe,
    close: observers.clear,
    /** @param {Pick<NeutralRequest, "op"|"generation">} request */
    accepted(request) {
      activeGeneration = request.op === "set" ? request.generation : 0;
    },
    /** @param {any} message */
    receive(message) {
      const { generation, gestureId, context } = message.payload ?? {};
      if (message.v !== 1 || !activeGeneration || generation !== activeGeneration ||
          typeof gestureId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(gestureId) ||
          Object.hasOwn(Object.prototype, gestureId) || gestureId === "none" ||
          !["game", "partner", "viewers", "none"].includes(context?.attention) ||
          !["focused", "normal", "relaxed"].includes(context?.focus) ||
          !["listening", "speaking", "neither"].includes(context?.participation)) return;
      const { attention, focus, participation } = context;
      observers.emit(Object.freeze({
        connectionGeneration, generation, gestureId,
        context: Object.freeze({ attention, focus, participation })
      }));
    },
    /**
     * @param {boolean} open
     * @param {boolean} supported
     * @param {() => Promise<any>} send
     * @returns {Promise<NeutralOutcome>}
     */
    async deliver(open, supported, send) {
      if (!open) return undelivered(connectionGeneration, "channel_closed");
      if (!supported) return { result: "unsupported", connectionGeneration, code: "unknownKind" };
      try {
        const { result, error } = await send();
        if (result === "accepted") return { result, connectionGeneration };
        if (result === "rejected" && typeof error?.code === "string") {
          return { result: error.code === "unknownKind" ? "unsupported" : "rejected", connectionGeneration, code: error.code };
        }
        return undelivered(connectionGeneration, "invalid_reply");
      } catch (error) {
        // A lost reply is ambiguous. No retry and no retirement of a shared speech socket.
        const code = /** @type {any} */ (error)?.code;
        return undelivered(connectionGeneration, typeof code === "string" ? code : "channel_send_failed");
      }
    }
  };
}
