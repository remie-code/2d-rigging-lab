import { createLongTermRuntime } from "../long-term-intuition/runtime.mjs";
import { longTermIntuitionDiagnostic } from "../long-term-intuition/diagnostics.mjs";
import { resolveLongTermIntuitionSettings } from "../long-term-intuition/settings.mjs";
import { createLongTermThinking } from "../mind/long-term-thinking.mjs";

function sameConversation(a, b) {
  return a === b || !!(a && b && a.buffer === b.buffer && a.venue === b.venue &&
    a.lifecycle === b.lifecycle && a.vc === b.vc && a.roleId === b.roleId);
}

function sameConnection(a, b) {
  return sameConversation(a, b) && a?.place?.dir === b?.place?.dir;
}

// A connection owns both automatic observation and ordinary recall. Turning off
// observation alone leaves previously admitted ordinary searches in that venue.
export function createLongTermVenue({
  connection, getSettings, fire, busy, judging, canSpeak, yieldToSpeech, nowImpl, onDiagnostic,
  createRuntime = createLongTermRuntime
}) {
  let active = null;
  let binding = null;
  let lastSettings = null;
  let generation = 0;
  let conversationGeneration = 0;
  let muteGeneration = 0;
  let runtime = null;
  let closed = false;

  function report(event) {
    const info = longTermIntuitionDiagnostic(event);
    if (info) {
      try { Promise.resolve(onDiagnostic(info)).catch(() => {}); } catch { /* diagnostic only */ }
    }
  }

  function read() {
    if (closed) return null;
    try { return connection(); } catch { return null; }
  }

  function owns(owner) {
    return !!owner?.place && active === owner && sameConnection(owner, read());
  }

  function sync(reason = "venue-changed") {
    if (closed) return;
    const next = read();
    const sameTurn = sameConversation(active, next);
    if (!sameTurn) conversationGeneration++;
    const changed = !sameConnection(active, next);
    if (changed) {
      if (active && active.venue !== next?.venue) {
        report({ kind: "status", state: "stopped", atMs: nowImpl(), venue: active.venue,
          generation: active.generation, reason: reason === "killed" ? "killed" : "venue-closed" });
      }
      if (active && next && active.roleId !== next.roleId) reason = "role-changed";
      active = next && { ...next, generation: ++generation };
    }
    const owner = active;
    const settings = owner && resolveLongTermIntuitionSettings(getSettings(), {
      venue: owner.venue, memoryAvailable: !!owner.place
    });
    if (!changed && lastSettings?.enabled === settings?.enabled && lastSettings?.threshold === settings?.threshold &&
        (!settings?.eligible ? !binding : binding?.threshold === settings.threshold)) return;
    lastSettings = settings;

    const previous = binding;
    binding = null;
    // The ordinary reply belongs to the conversation, even if its diary disappears.
    // A later reconnect, role change or kill must invalidate it before resumption.
    const turn = conversationGeneration;
    const epoch = muteGeneration;
    previous?.thinking.close(settings?.reason ?? reason, sameTurn ? (manual) =>
      turn === conversationGeneration && sameConversation(owner, read()) &&
      (manual || epoch === muteGeneration) : undefined);
    if (owner) report({ kind: "settings", atMs: nowImpl(), venue: owner.venue, generation: owner.generation, ...settings });
    if (!settings?.eligible) {
      if (previous) runtime.stop();
      return;
    }

    const { venue, roleId, generation: id, buffer, place } = owner;
    const scope = { venue, roleId, generation: id };
    const session = { threshold: settings.threshold };
    const live = occurrence => binding === session &&
      owns(owner) && (!occurrence || runtime.isActive(occurrence));
    const thinking = createLongTermThinking({
      ...scope, busy, judging, canSpeak, yieldToSpeech, nowImpl, fire, onDiagnostic: report,
      isActive: live,
      isCurrent: async occurrence => live(occurrence) && await runtime.isCurrent(occurrence) && live(occurrence)
    });
    session.thinking = thinking;
    binding = session;
    try {
      runtime ??= createRuntime({ onDiagnostic: report, now: nowImpl });
      runtime.start({
        ...scope, buffer, place, threshold: settings.threshold, isActive: () => live(),
        onOccurrence(occurrence) {
          if (live(occurrence)) thinking.offer(occurrence);
        }
      });
    } catch {
      binding = null;
      thinking.close("failed");
      runtime?.stop();
      report({ kind: "worker", state: "failed", reason: "worker-unavailable", atMs: nowImpl(), venue, generation: id });
    }
  }

  return {
    sync,
    thinking: () => binding?.thinking,
    recallScope(buffer) {
      const owner = active;
      if (!owner || buffer !== owner.buffer || !owns(owner)) return null;
      const epoch = muteGeneration;
      const allowed = canSpeak();
      return {
        venue: owner.venue, roleId: owner.roleId, generation: owner.generation,
        isCurrent: () => owns(owner),
        canSpeak: () => allowed && epoch === muteGeneration && owns(owner) && canSpeak(),
        onDiagnostic: report
      };
    },
    mute() {
      muteGeneration++;
      binding?.thinking.mute();
    },
    close() {
      if (closed) return;
      closed = true;
      active = null;
      const previous = binding;
      binding = null;
      previous?.thinking.close("venue-changed");
      runtime?.close();
    }
  };
}
