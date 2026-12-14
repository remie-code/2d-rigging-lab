// Independent external slot writes exercise Channel composition over the same
// eyes and head as the clip, plus a mouth slot alongside the speech timeline.
export function sendOverlappingEnvelopes(channel) {
  return [
    ["mouth-smile", 0.8], ["head-tilt", -0.2], ["eye-blink-left", 0.35], ["eye-blink-right", 0.25]
  ].map(([slotId, peak]) => channel.sendEnvelope({ slotId, peak, attackMs: 120, sustainMs: 2700, decayMs: 450 }));
}
