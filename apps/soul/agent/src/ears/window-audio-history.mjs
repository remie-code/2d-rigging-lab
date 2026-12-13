// @ts-check

import { createDirectAudioHistory } from "./direct-audio-history.mjs";

/**
 * Owns one capture generation of window PCM. The caller resets this history
 * when the target or venue changes and guards delivery with the same generation.
 * @param {{sampleRate: number; channels: number; now?: () => number; timeOriginMs?: number}} options
 */
export function createWindowAudioHistory({ sampleRate, channels, now, timeOriginMs = performance.timeOrigin }) {
  const history = createDirectAudioHistory({ sampleRate, channels, continuous: true, now });

  return {
    configure: history.configure,
    snapshot: history.snapshot,
    acknowledge: history.acknowledge,
    reset: history.reset,
    isCurrent: history.isCurrent,
    isEnabled: history.isEnabled,
    breakStream: history.breakStream,
    /** @param {{pcm: Uint8Array; endedAtMs: number}} packet PCM16LE with a Unix capture timestamp. */
    pushPcm({ pcm, endedAtMs }) {
      return history.pushTimedStream(pcm, endedAtMs - timeOriginMs);
    },
  };
}
