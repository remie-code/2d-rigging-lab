// @ts-check
export const DEFAULT_DIRECT_AUDIO_MAX_SECONDS = 180;
const MAX_DIRECT_AUDIO_SECONDS = Math.floor(2_147_483_647 / 1000);

/**
 * Resolve CHAPPY_DIRECT_AUDIO_MAX_SECONDS at startup within the retention timer range.
 * @param {string | undefined} raw
 */
export function resolveDirectAudioMaxSeconds(raw) {
  const seconds = typeof raw === "string" && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
  return seconds > 0 && seconds <= MAX_DIRECT_AUDIO_SECONDS ? seconds : DEFAULT_DIRECT_AUDIO_MAX_SECONDS;
}
