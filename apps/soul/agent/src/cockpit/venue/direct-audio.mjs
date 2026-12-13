// @ts-check
import { DEFAULT_DIRECT_AUDIO_MAX_SECONDS } from "../cockpit-direct-audio-settings.mjs";

/** @typedef {ReturnType<typeof import("../../ears/ear-pipeline.mjs").createEarPipeline>["directAudio"]} DirectAudioSource */
/** @typedef {"stream" | "discord"} Experience */
/** @typedef {{ kind: Experience; buffer: object; source: DirectAudioSource | null;
 *   connection: string | null; channel: string | null }} Venue */
/** @typedef {{ source: DirectAudioSource; isCurrent: () => boolean } |
 *   { source: null; reason: "disabled" | "unsupported-model" | "not-available" }} AudioInput */

/**
 * Owns the capture switch and per-Fire lease. Discord owns its individual
 * voice links, so its source can stay configured while waiting outside a VC.
 * @param {{ stream?: boolean; discord?: boolean } | undefined} initial
 * @param {{ isSupported?: () => boolean; maxDurationMs?: number;
 *   onSessionRequiredChange?: (required: boolean) => void }} [options]
 */
export function createVenueDirectAudio(initial, options = {}) {
  let preferences = { stream: initial?.stream === true, discord: initial?.discord === true };
  const maxDurationMs = options.maxDurationMs ?? DEFAULT_DIRECT_AUDIO_MAX_SECONDS * 1000;
  let required = false;
  /** @type {DirectAudioSource | null} */
  let capture = null;
  /** @type {Venue | null} */
  let lease = null;

  function isSupported() {
    return options.isSupported?.() === true;
  }

  /** @param {Experience | null | undefined} kind */
  function sessionRequired(kind, supported = isSupported()) {
    return !!kind && preferences[kind] && supported;
  }

  /** @param {DirectAudioSource | null} next */
  function setCapture(next) {
    if (next === capture) return;
    capture?.configure({ enabled: false });
    capture = next;
    capture?.configure({ enabled: true, maxDurationMs });
  }

  /** @param {Experience | null | undefined} kind @param {Venue | null} venue @param {boolean} supported */
  function sync(kind, venue, supported) {
    const nextRequired = sessionRequired(kind, supported);
    setCapture(nextRequired ? venue?.source ?? null : null);
    const nextLease = capture && venue && (venue.kind === "stream" || venue.connection === "joined") ? venue : null;
    if (lease?.source !== nextLease?.source || lease?.buffer !== nextLease?.buffer ||
        lease?.connection !== nextLease?.connection || lease?.channel !== nextLease?.channel) {
      lease = nextLease;
    }
    if (required !== nextRequired) {
      required = nextRequired;
      options.onSessionRequiredChange?.(required);
    }
  }

  /**
   * @param {unknown} buffer
   * @param {Experience | null | undefined} kind
   * @param {() => void} refresh
   * @returns {AudioInput}
   */
  function getInput(buffer, kind, refresh) {
    refresh();
    if (lease?.buffer !== buffer || !lease?.source) {
      const reason = !kind || !preferences[kind] ? "disabled" : !isSupported() ? "unsupported-model" : "not-available";
      return { source: null, reason };
    }
    const current = lease;
    return { source: lease.source, isCurrent: () => {
      refresh();
      return lease === current;
    } };
  }

  return {
    preferences: () => ({ ...preferences }),
    /** @param {Experience} experience @param {boolean} enabled */
    setPreference(experience, enabled) {
      preferences = { ...preferences, [experience]: enabled };
    },
    getInput,
    isSupported,
    sessionRequired,
    sync
  };
}
