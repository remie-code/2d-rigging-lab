import { normalizeLongTermIntuitionSettings } from "../long-term-intuition/settings.mjs";

export function validLongTermPreference(venue, value) {
  return (venue === "stream" || venue === "discord") && typeof value?.enabled === "boolean" &&
    Number.isFinite(value.threshold) && value.threshold >= 0 && value.threshold <= 1;
}

// Both HTTP responses and SSE snapshots use the same revision. A delayed
// preference response must not replace a more recent worker or index state.
export function createLongTermIntuitionControl({ initial, onChange, now }) {
  const settings = normalizeLongTermIntuitionSettings(initial);
  let revision = Date.now();
  let active = null;
  let killedVenue = null;
  const stopped = venue => ({
    state: "stopped", reason: !settings[venue].enabled ? "disabled" : venue === killedVenue ? "killed" : "venue-closed"
  });
  const status = { stream: stopped("stream"), discord: stopped("discord") };

  function changed() {
    revision = Math.max(revision + 1, Date.now());
    onChange();
  }

  function update(venue, atMs, state, reason, device) {
    const previous = status[venue];
    if (state === previous.state && reason === previous.reason && device === previous.device) return;
    status[venue] = { state, atMs, ...(reason && { reason }), ...(device && { device }) };
    changed();
  }

  // Input has already passed the diagnostic allowlist. Retain only the active
  // connection's health, never its conversation or individual matches.
  function observe(event) {
    const { kind, venue, generation, atMs, state, reason, device } = event;
    if (venue !== "stream" && venue !== "discord") return;
    if (kind === "settings") {
      active = { venue, generation, eligible: event.eligible };
      update(venue, atMs, event.eligible ? "preparing" : "stopped", reason);
      return;
    }
    if (venue !== active?.venue || generation !== active.generation) return;
    if (kind === "status" && state === "stopped") {
      active = null;
      update(venue, atMs, state, settings[venue].enabled ? reason : "disabled");
      return;
    }
    if (!active.eligible || !state || state === "stopped" || (kind !== "index" && kind !== "worker")) return;
    if (state === "failed") {
      // Startup failure is often followed by a generic failed refresh.
      if (kind === "index" && reason === "index-failed" && status[venue].state === "failed") return;
      update(venue, atMs, state, reason);
    } else if (state === "preparing") {
      update(venue, atMs, state);
    } else if (kind === "index" || status[venue].state === "ready" || status[venue].state === "degraded") {
      // A ready worker alone is insufficient until the index is available.
      const cpu = device === "cpu" || state === "degraded";
      update(venue, atMs, cpu ? "degraded" : "ready", cpu ? "gpu-unavailable" : undefined, device);
    }
  }

  return {
    observe,
    // A kill detaches the runtime before closing the venue. The lifecycle
    // still owns the stopped reason even when there is no subscription.
    syncKilledVenue(venue) {
      if (venue === killedVenue) return;
      killedVenue = venue;
      for (const key of ["stream", "discord"]) {
        if (key !== active?.venue) update(key, now(), "stopped", stopped(key).reason);
      }
    },
    settings: () => normalizeLongTermIntuitionSettings(settings),
    revision: () => revision,
    snapshot() {
      return {
        longTermIntuition: normalizeLongTermIntuitionSettings(settings),
        longTermIntuitionRevision: revision,
        longTermIntuitionStatus: { stream: { ...status.stream }, discord: { ...status.discord } }
      };
    },
    save(input, persist) {
      const { venue, ...patch } = input;
      if ((venue !== "stream" && venue !== "discord") || !Object.keys(patch).length ||
          Object.keys(patch).some(key => key !== "enabled" && key !== "threshold")) return 400;
      const next = { ...settings[venue], ...patch };
      if (!validLongTermPreference(venue, next)) return 400;
      if (!persist) return 503;
      try {
        if (persist(venue, { ...next }) !== true) return 500;
      } catch { return 500; }
      settings[venue] = next;
      if (active?.venue !== venue) {
        const nextStatus = stopped(venue);
        if (status[venue].reason !== nextStatus.reason) status[venue] = { ...nextStatus, atMs: now() };
      }
      changed();
      return 200;
    }
  };
}
