import { createDecisionsQuestionsJudge } from "./speak-now-decisions.mjs";
import { decideSpeechSentenceMotion } from "./speech-sentence-motion.mjs";
import { createSpeechSentenceRecorder } from "./speech-sentence-recorder.mjs";

function sectionSnapshot(section) {
  const { sceneId, utteranceId, generation, sectionId, sectionIndex } = section;
  if (![sceneId, utteranceId, sectionId].every((id) => typeof id === "string" && id.trim()) ||
      ![generation, sectionIndex].every((index) => Number.isSafeInteger(index) && index >= 0) ||
      section.kind !== "sentence") {
    throw new TypeError("Invalid speech sentence.");
  }
  return { sceneId, utteranceId, generation, sectionId, sectionIndex, kind: "sentence" };
}

function compare(a, b) {
  return a.generation - b.generation || a.sectionIndex - b.sectionIndex;
}

function key(section) {
  return JSON.stringify([section.generation, section.sectionIndex]);
}

function definitionFor(decision, catalog) {
  const { performanceId, effectiveAttentionTargetId } = decision;
  if (!performanceId || !catalog || !Object.hasOwn(catalog.performances, performanceId)) return null;
  const archive = catalog.definitionArchive;
  const entry = Object.hasOwn(archive?.definitions ?? {}, performanceId) ? archive.definitions[performanceId] : null;
  const pair = catalog.pairs.find((match) =>
    match.performanceId === performanceId &&
    match.attentionTargetId === effectiveAttentionTargetId);
  return {
    sha256: entry?.sha256 ?? null,
    archiveDirectory: entry ? archive.directory : null,
    archiveStatus: entry?.status ?? "unavailable",
    clipId: pair?.clipId ?? null
  };
}

const localMotionErrors = new Set(["channel_motion_unsupported", "channel_motion_retired", "channel_send_failed",
  "channel_open_timeout", "server_hello_timeout"]);

/** One instance per Control Channel connection. Keys increase across the life of that connection. */
export function createSpeechSentencePlayback({
  channel,
  getCatalog,
  judge = createDecisionsQuestionsJudge(),
  recordSection = createSpeechSentenceRecorder()
}) {
  let current = null;
  let consecutive = null;
  let retired = false;
  const prepared = new Map();

  // Keep the decision's original catalog for recording. Only playback follows the live revision.
  const sameBody = (state) => state.source?.bodyRevision === state.bodyRevision;
  const bodyChanged = () => ({ kind: "skipped", reason: "body-changed" });

  async function send(op, state, extra) {
    if (!sameBody(state)) return bodyChanged();
    const { generation, sectionIndex } = state.section;
    const observed = { op, status: "reply-unknown" };
    state.requests.push(observed);
    try {
      const reply = await channel.sendMotion({ op, generation, sectionIndex, ...extra,
        ...(state.bodyRevision === undefined ? {} : { bodyRevision: state.bodyRevision }) });
      observed.status = reply.result === "accepted" ? "accepted" : reply.result === "rejected" ? "rejected" : "reply-unknown";
      observed.reason = reply.error?.code ?? undefined;
      if (!sameBody(state)) return bodyChanged();
      return reply.result === "accepted"
        ? { kind: "accepted" }
        : { kind: "failure", source: "channel-reply", op, reason: reply.error?.code ?? "rejected",
          ...(typeof reply.error?.message === "string" ? { detail: reply.error.message } : {}) };
    } catch (error) {
      observed.status = localMotionErrors.has(error?.code) || error?.diagnosticStage === "control_channel.preflight"
        ? "not-sent" : "reply-unknown";
      observed.reason = error?.code ?? "channel";
      return { kind: "failure", source: "channel-transport", op, reason: error?.code ?? "channel" };
    }
  }

  function stateFor(section) {
    const existing = prepared.get(key(section));
    if (existing) {
      const { sceneId, utteranceId, sectionId } = existing.section;
      if (sceneId !== section.sceneId || utteranceId !== section.utteranceId || sectionId !== section.sectionId ||
          existing.section.kind !== section.kind) {
        throw new TypeError("Speech sentence key is already assigned.");
      }
      return existing;
    }
    return null;
  }

  return {
    isActive() {
      return !retired;
    },

    prepare(section, input) {
      if (retired || (current && compare(section, current.section) < 0)) {
        return Promise.resolve({ kind: "failure", reason: "stale" });
      }
      if (typeof input?.sentence !== "string") throw new TypeError("Speech motion requires a sentence.");
      const existing = stateFor(section);
      if (existing) return existing.decision;
      const state = {
        section: sectionSnapshot(section),
        status: "pending",
        startResult: null,
        recording: null,
        requests: [],
        terminalRequests: [],
        decisionInput: input
      };
      prepared.set(key(section), state);
      state.decision = Promise.resolve().then(async () => {
        let catalog;
        try {
          // Resolve the lazy connection before sampling both fields in the same turn.
          const source = !getCatalog && channel.resolveMotionSource ? await channel.resolveMotionSource() : channel;
          state.source = source;
          state.bodyRevision = source?.bodyRevision;
          catalog = getCatalog ? await getCatalog() : source?.speechMotions;
        } catch {
          catalog = null;
        }
        if (retired || state.status === "interrupted-before-start") {
          return { kind: "skipped", reason: "interrupted-before-decision" };
        }
        state.catalog = catalog && structuredClone(catalog);
        const decision = await decideSpeechSentenceMotion(input, judge, state.catalog);
        state.decisionPlaybackState = state.status;
        return decision;
      });
      return state.decision;
    },

    start(section, { isVenueActive = () => true } = {}) {
      if (retired) return null;
      if (current && compare(section, current.section) <= 0) {
        if (compare(section, current.section) === 0) return stateFor(section)?.startResult ?? null;
        return null;
      }
      const state = stateFor(section);
      if (state?.status !== "pending" || !state.decision) return null;
      if (current?.status === "playing") current.status = "superseded";
      for (const [id, other] of prepared) {
        if (compare(other.section, state.section) >= 0) continue;
        if (other.status === "pending") other.status = "skipped";
        if (other.recording) prepared.delete(id);
      }
      current = state;
      state.status = "playing";
      const playback = state.decision.then(async (decision) => {
        if (current !== state || state.status !== "playing") return { kind: "skipped" };
        if (!isVenueActive()) return { kind: "skipped", reason: "venue-inactive" };
        if (!sameBody(state)) return bodyChanged();
        if (decision.kind === "failure") return { kind: "failure", source: "decision", reason: decision.reason };
        if (decision.kind !== "selected") return { kind: "no-motion", reason: decision.reason };
        const { performanceId, effectiveAttentionTargetId: attentionTargetId } = decision;
        const { generation, sectionIndex } = state.section;
        if (consecutive && !sameBody(consecutive.owner)) consecutive = null;
        const last = consecutive;
        if (last?.generation === generation && last.sectionIndex + 1 === sectionIndex &&
            last.performanceId === performanceId && last.attentionTargetId === attentionTargetId) {
          consecutive = { ...last, sectionIndex };
          if ((await last.sent).kind === "accepted") {
            return { kind: "skipped", reason: "consecutive-motion" };
          }
        }
        if (current !== state || state.status !== "playing" || retired || !isVenueActive()) return { kind: "skipped" };
        state.begin = send("begin", state);
        const ready = await state.begin;
        if (ready.kind !== "accepted") return ready;
        if (current !== state || state.status !== "playing" || retired) return { kind: "skipped" };
        if (!isVenueActive()) return { kind: "skipped", reason: "venue-inactive" };
        const sent = send("play", state, { performanceId, attentionTargetId });
        consecutive = { generation, sectionIndex, performanceId, attentionTargetId, owner: state, sent };
        const result = await sent;
        if (result.kind !== "accepted" && consecutive?.owner === state) consecutive = null;
        return result;
      });
      state.startResult = { playback };
      return state.startResult;
    },

    finalize(section, { audioPlayback, interrupted = false } = {}) {
      const id = key(section);
      const state = stateFor(section);
      if (!state) return Promise.resolve(null);
      if (state.recording) return state.recording;
      const snapshot = { ...state.section, text: state.decisionInput.sentence,
        decisionInput: state.decisionInput,
        finalPlaybackState: state.status,
        ...(audioPlayback === undefined ? {} : { audioPlayback: structuredClone(audioPlayback) }) };
      const storedDecision = state.decision
        .then((decision) => decision.kind === "skipped" ? { ...decision, kind: "undecided" }
          : decision.kind === "failure" ? { ...decision, kind: "error" } : decision);
      const requestsAtFinalize = state.requests.length;
      state.recording = Promise.all([storedDecision, state.startResult?.playback, ...state.terminalRequests])
        .then(async ([decision, playback]) => {
          try {
            // A late decision may still be recorded after the audio window closes.
            // Operations issued after finalization belong to subsequent lifecycle changes.
            const requests = state.requests.slice(0, requestsAtFinalize);
            const path = await recordSection({
              ...snapshot,
              ...(state.bodyRevision === undefined ? {} : { bodyRevision: state.bodyRevision }),
              decision,
              decisionPlaybackState: state.decisionPlaybackState ?? null,
              definition: definitionFor(decision, state.catalog),
              motionPlayback: {
                result: playback?.kind ?? "not-requested",
                reason: playback?.reason ?? null,
                visibility: "unobserved",
                requests
              },
              interrupted
            });
            return { kind: "saved", path };
          } catch (error) {
            return { kind: "failure", reason: error?.code ?? "storage" };
          }
        });
      if (current && compare(section, current.section) < 0) prepared.delete(id);
      return state.recording;
    },

    finish(section, { interrupted = false } = {}) {
      const state = prepared.get(key(section));
      if (!state) return null;
      stateFor(section); // Verify this key still refers to the same section.
      if (state.status === "pending") {
        state.status = interrupted ? "interrupted-before-start" : "skipped";
        return null;
      }
      if (state !== current || (state.status !== "playing" && !(interrupted && state.status === "ended"))) return null;
      state.status = interrupted ? "interrupted" : "ended";
      if (!state.begin) return null;
      const result = send(interrupted ? "cancel" : "end", state);
      state.terminalRequests.push(result);
      return result;
    },

    reset() {
      for (const state of prepared.values()) {
        if (state.status === "pending") state.status = "interrupted-before-start";
      }
      return this.releaseCurrent();
    },

    retire() {
      retired = true;
      return this.reset();
    },

    releaseCurrent() {
      const owner = consecutive?.owner;
      consecutive = null;
      if (owner && owner !== current && owner.status === "ended" && !current?.begin) {
        return send("cancel", owner);
      }
      return current ? this.finish(current.section, { interrupted: true }) : null;
    },

    retireGeneration(generation) {
      for (const [id, state] of prepared) {
        if (state !== current && state.section.generation === generation && state.recording) prepared.delete(id);
      }
    }
  };
}
