// Only fixed labels and primitive measurements may cross into diagnostics.
const oneOf = (...choices) => value => choices.includes(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const duration = value => Number.isFinite(value) && value >= 0;
const unit = value => Number.isFinite(value) && value >= 0 && value <= 1;
const boolean = value => typeof value === "boolean";
const state = oneOf("preparing", "ready", "degraded", "stopped", "failed");
const device = oneOf("cuda", "cpu");
const stopReason = oneOf("disabled", "memory-unavailable", "venue-closed", "killed");
const mode = oneOf("merged", "standalone");
const timing = { observedAtMs: integer, matchedAtMs: integer };
const common = {
  venue: oneOf("stream", "discord"), generation: integer, seq: integer,
  occurrenceId: integer, requestId: integer, fireId: integer, durationMs: duration
};
const fields = {
  settings: { enabled: boolean, threshold: unit, eligible: boolean, reason: stopReason },
  status: { state, device, reason: stopReason },
  worker: {
    state, device,
    reason: oneOf("gpu-unavailable", "worker-unavailable", "worker-timeout", "model-unavailable", "invalid-input")
  },
  index: {
    state, device, phase: oneOf("initial", "update", "rebuild"), count: integer, experiences: integer, fragments: integer,
    encoded: integer, reused: integer, updated: integer, removed: integer,
    reason: oneOf("memory-unavailable", "index-failed", "index-rebuilt", "stale-source", "invalid-input")
  },
  observation: { observedAtMs: integer, count: integer, reason: oneOf("insufficient-input") },
  candidate: { ...timing, rank: integer, similarity: Number.isFinite, score: unit },
  skipped: {
    ...timing, count: integer, score: unit, threshold: unit,
    reason: oneOf("no-candidates", "zero-variance", "below-threshold", "habituation", "interval", "duplicate", "self-loop")
  },
  occurred: { ...timing, count: integer, score: unit, threshold: unit },
  pending: { reason: oneOf("busy") },
  received: { mode },
  discarded: {
    reason: oneOf("expired", "stale-source", "venue-changed", "role-changed", "disabled",
      "memory-unavailable", "killed", "interrupted", "duplicate", "failed")
  },
  recall: {
    phase: oneOf("requested", "queued", "started", "dropped", "found", "not-found", "failed",
      "avoided", "deferred", "received", "discarded"),
    silent: boolean, failed: boolean
  },
  speech: { phase: oneOf("spoken", "silent", "muted", "interrupted", "failed", "empty-reply") }
};

// Never copy caller-supplied objects, text, role identifiers or error messages.
// Read own data properties once, without invoking getters or coercing IDs.
function read(event, key) {
  return Object.getOwnPropertyDescriptor(event, key)?.value;
}

export function longTermIntuitionDiagnostic(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  const kind = read(event, "kind");
  const atMs = read(event, "atMs");
  if (typeof kind !== "string" || !Object.hasOwn(fields, kind) || !integer(atMs)) return null;
  const output = { kind, atMs };
  for (const schema of [common, fields[kind]]) {
    for (const [key, valid] of Object.entries(schema)) {
      const value = read(event, key);
      if (valid(value)) output[key] = value;
    }
  }
  return output;
}
