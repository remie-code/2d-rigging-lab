// The experience owns the single pending image set. Never copy it into a
// second queue. A normal request can claim it until a standalone turn begins.
export function createVisualThinking({
  experience, available, observing, busy, judging, enabled, generation, fire, nowImpl, onEvent,
  yieldToSpeech = () => true
}) {
  let scheduled = null;
  let active = null;
  let waiting = null;

  function publish(kind, detail) {
    onEvent({ kind, atMs: nowImpl(), ...detail });
  }

  // Let synchronous requests, pending Decision continuations and idle
  // callbacks run first. There is no second two-second timer or busy poll.
  function wake() {
    if (scheduled || !available() || !observing() || !experience.peek()) return;
    scheduled = setImmediate(() => {
      scheduled = null;
      if (!available() || !observing() || busy() || judging()) return;
      const intuition = experience.take();
      if (!intuition?.isCurrent()) return;
      const turn = { generation: generation(), startedSpeaking: false, humanAt: null, yielded: false, muted: !enabled() };
      active = turn;
      void fire({
        cause: { type: "visual-intuition" },
        intuition, intuitionOnly: true,
        canSpeakForIntuition: () => active === turn && available() && turn.generation === generation() &&
          !turn.muted && enabled() && (turn.startedSpeaking || (!turn.yielded && !waiting))
      }).catch(() => {}); // settled() reports failures; consumed images are never retried.
    });
  }

  function reset() {
    if (scheduled) clearImmediate(scheduled);
    scheduled = null;
  }

  function mute() {
    if (active) active.muted = true;
  }

  function cancel() {
    reset();
    mute();
    waiting?.resolve({ fired: false, reason: "inactive" });
    waiting = null;
  }

  function merge(options) {
    if (options.intuitionOnly || !available() || !observing() || busy()) return options;
    const intuition = experience.take();
    return intuition?.isCurrent() ? { ...options, intuition, intuitionOnly: false } : options;
  }

  // A manual fire or classic named/turn-end response arriving during an
  // intuition gets one bounded slot. Preserve ordinary busy handling otherwise.
  function defer(options) {
    const type = options.cause?.type;
    if (!active || options.intuitionOnly || !available() || active.generation !== generation() ||
        !["manual", "call", "turn-end"].includes(type)) return null;
    if (waiting) {
      if (type !== "manual" || waiting.options.cause.type === "manual") {
        return Promise.resolve({ fired: false, reason: "busy" });
      }
      waiting.resolve({ fired: false, reason: "busy" });
    }
    const { promise, resolve, reject } = Promise.withResolvers();
    waiting = { options, resolve, reject };
    publish("response-wait", { cause: type });
    return promise;
  }

  function started(options) {
    const { intuition, intuitionOnly, cause } = options;
    if (intuition) publish(intuitionOnly ? "thinking" : "joined", {
      startTick: intuition.startTick, confirmedTick: intuition.confirmedTick,
      cause: cause?.type, waitMs: Math.max(0, nowImpl() - intuition.readyAtMs)
    });
  }

  function settled(options, result) {
    if (!options.intuition) return;
    const turn = options.intuitionOnly ? active : null;
    if (turn) active = null;
    publish("completed", {
      startTick: options.intuition.startTick, intuitionOnly: options.intuitionOnly,
      fired: !!result?.fired, reason: result?.reason ?? (result ? null : "error"),
      fireId: result?.fireId ?? null
    });
    if (!turn) return;
    if (turn.humanAt !== null) publish("human-wait", {
      waitMs: Math.max(0, nowImpl() - turn.humanAt), triggerSeq: turn.triggerSeq
    });
    const request = waiting;
    waiting = null;
    if (!request) return;
    if (!available() || generation() !== turn.generation ||
        (request.options.cause.type !== "manual" && !enabled())) {
      request.resolve({ fired: false, reason: "inactive" });
      return;
    }
    fire(request.options, request.options.cause.type === "manual").then(request.resolve, request.reject);
  }

  function transcript(entry) {
    if (entry.speaker !== "you" || !active || active.humanAt !== null || active.generation !== generation()) return;
    active.humanAt = nowImpl();
    // Follow the overlap setting: with it off, new words do not take away the
    // right to speak. They still wait for the ordinary judgment afterwards.
    active.yielded = yieldToSpeech();
    active.triggerSeq = entry.seq;
  }

  return {
    wake, reset, mute, cancel, merge, defer, started, settled, transcript,
    standalone: () => active !== null,
    speaking() { if (active) active.startedSpeaking = true; }
  };
}
