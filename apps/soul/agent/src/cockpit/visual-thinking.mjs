const RECHECK_MS = 200;

// Answers to what the speaker said. Comment reactions, backchannels and the
// like must not silently use up a voice that is still being listened to.
function repliesToSpeech(cause) {
  return ["manual", "call", "turn-end"].includes(cause?.type) ||
    (cause?.type === "speak-now" && cause.choice !== "backchannel");
}

// The experience owns the single pending image set. Never copy it into a
// second queue. A normal request can claim it until a standalone turn begins.
// The optional voice experience follows the same rule. When both the eyes and
// the ears are caught, they are taken together and thought about once.
export function createVisualThinking({
  experience, available, observing, busy, judging, enabled, generation, fire, nowImpl, onEvent,
  yieldToSpeech = () => true,
  voice = null, voiceObserving = () => true, onVoiceEvent = () => {},
  setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout
}) {
  let scheduled = null;
  let recheck = null;
  let active = null;
  let waiting = null;

  function publish(kind, detail) {
    onEvent({ kind, atMs: nowImpl(), ...detail });
  }

  function publishVoice(kind, detail) {
    onVoiceEvent({ kind, atMs: nowImpl(), ...detail });
  }

  const hearing = () => voice !== null && voiceObserving();
  const current = snapshot => snapshot?.isCurrent() ? snapshot : null;

  // Wait only for what had already begun when the other became ready.
  function partnerForming() {
    if (!hearing() || !observing()) return false;
    const seen = experience.peek(), heard = voice.peek();
    if (!seen === !heard) return false;
    const since = seen ? voice.formingSince() : experience.formingSince?.() ?? null;
    return since !== null && since < (seen ?? heard).readyAtMs;
  }

  // Let synchronous requests, pending Decision continuations and idle
  // callbacks run first. There is no second two-second timer or busy poll.
  function wake() {
    if (scheduled || !available() ||
        !((observing() && experience.peek()) || (hearing() && voice.peek()))) return;
    scheduled = setImmediate(() => {
      scheduled = null;
      if (!available() || !(observing() || hearing()) || busy() || judging()) return;
      if (partnerForming()) {
        // A picture can turn out familiar or unavailable without any signal.
        // Look again until the partner ends or the waiting side expires.
        recheck ??= setTimeoutImpl(() => {
          recheck = null;
          wake();
        }, RECHECK_MS);
        recheck?.unref?.();
        return;
      }
      const intuition = observing() ? current(experience.take()) : null;
      const heard = hearing() ? current(voice.take()) : null;
      if (!intuition && !heard) return;
      const turn = {
        generation: generation(), startedSpeaking: false, humanAt: null, yielded: false, muted: !enabled(),
        seen: !!intuition, heard: !!heard
      };
      active = turn;
      void fire({
        cause: { type: intuition ? "visual-intuition" : "voice-intuition" },
        ...(intuition && { intuition }), ...(heard && { voice: heard }), intuitionOnly: true,
        canSpeakForIntuition: () => active === turn && available() && turn.generation === generation() &&
          !turn.muted && enabled() && (turn.startedSpeaking || (!turn.yielded && !waiting))
      }).catch(() => {}); // settled() reports failures; consumed images are never retried.
    });
  }

  function unschedule() {
    if (scheduled) clearImmediate(scheduled);
    scheduled = null;
    if (recheck) clearTimeoutImpl(recheck);
    recheck = null;
  }

  // One side is gone. The other may have been waiting for it.
  function reset() {
    unschedule();
    if (voice) wake();
  }

  // Losing only the screen does not silence a thought the ears also caused.
  function mute({ keepVoice = false } = {}) {
    if (active && !(keepVoice && active.heard)) active.muted = true;
  }

  // The ears were switched off. A thought only the eyes caused goes on.
  function muteVoice() {
    if (active?.heard) active.muted = true;
  }

  function cancel() {
    voice?.cancel();
    unschedule();
    mute();
    waiting?.resolve({ fired: false, reason: "inactive" });
    waiting = null;
  }

  function merge(options) {
    if (options.intuitionOnly || !available() || !(observing() || hearing()) || busy()) return options;
    const intuition = observing() ? current(experience.take()) : null;
    const heard = hearing() ? current(voice.take({ joining: repliesToSpeech(options.cause) })) : null;
    if (!intuition && !heard) return options;
    return { ...options, ...(intuition && { intuition }), ...(heard && { voice: heard }), intuitionOnly: false };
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
    if (active.seen) publish("response-wait", { cause: type });
    return promise;
  }

  function started(options) {
    const { intuition, intuitionOnly, cause } = options;
    if (intuition) publish(intuitionOnly ? "thinking" : "joined", {
      startTick: intuition.startTick, confirmedTick: intuition.confirmedTick,
      cause: cause?.type, waitMs: Math.max(0, nowImpl() - intuition.readyAtMs)
    });
    if (options.voice) publishVoice(intuitionOnly ? "thinking" : "joined", {
      cause: cause?.type, waitMs: Math.max(0, nowImpl() - options.voice.readyAtMs)
    });
  }

  function settled(options, result) {
    if (!options.intuition && !options.voice) return;
    const turn = options.intuitionOnly ? active : null;
    if (turn) active = null;
    const outcome = {
      intuitionOnly: options.intuitionOnly,
      fired: !!result?.fired, reason: result?.reason ?? (result ? null : "error"),
      fireId: result?.fireId ?? null
    };
    if (options.intuition) publish("completed", { startTick: options.intuition.startTick, ...outcome });
    if (options.voice) publishVoice("completed", outcome);
    if (!turn) return;
    if (turn.humanAt !== null && turn.seen) publish("human-wait", {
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
    wake, reset, mute, muteVoice, cancel, merge, defer, started, settled, transcript,
    standalone: () => active !== null,
    speaking() { if (active) active.startedSpeaking = true; }
  };
}
