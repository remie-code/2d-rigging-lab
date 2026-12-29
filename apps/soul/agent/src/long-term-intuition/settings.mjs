// D6 combines up to three candidates for the most recent eight utterances.
export const DEFAULT_LONG_TERM_INTUITION_THRESHOLD = 0.7;

function venueSettings(value) {
  const threshold = value?.threshold;
  return {
    enabled: value?.enabled !== false,
    threshold: Number.isFinite(threshold) && threshold >= 0 && threshold <= 1
      ? threshold : DEFAULT_LONG_TERM_INTUITION_THRESHOLD
  };
}

export function normalizeLongTermIntuitionSettings(value) {
  return { stream: venueSettings(value?.stream), discord: venueSettings(value?.discord) };
}

// The caller checks the current role's recall capability and memory location.
// This decision only gates automatic matching. It never grants speech or recall.
export function resolveLongTermIntuitionSettings(settings, { venue, memoryAvailable }) {
  if (venue !== "stream" && venue !== "discord") throw new TypeError("invalid long-term intuition venue");
  const preference = venueSettings(settings?.[venue]);
  const reason = !preference.enabled ? "disabled" : memoryAvailable !== true ? "memory-unavailable" : null;
  return { ...preference, eligible: reason === null, reason };
}
