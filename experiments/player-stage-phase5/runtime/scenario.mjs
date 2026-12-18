import { check } from "../../player-stage-phase4/verify/runtime/guard.mjs";

// Keep the receiver open across both switches. For OBS, finish processing
// while the last sender is alive. Verify its disappearance after Player exits.
export async function round(io, restart, minimized) {
  await io.player("autonomousHost", async partner => {
    const peer = await io.openPartner(partner);
    try {
      const host = await io.openHost();
      try {
        await io.player("trackingHost", async player => {
          const observe = async (label, kind) => {
            const pid = await io.validate(player, partner, kind);
            const extra = {};
            if (minimized) {
              await io.minimize(partner, true);
              await io.minimize(player, true);
            }
            let tracking;
            try {
              const before = minimized && await peer.continuity();
              tracking = await host.check(label, pid);
              if (minimized) {
                const after = await peer.continuity();
                await io.assertMinimized(player, true);
                await io.assertMinimized(partner, true);
                check(after.frames > before.frames && after.renders > before.renders);
                extra.minimized = { frames: after.frames - before.frames, renders: after.renders - before.renders };
              }
            } finally {
              if (minimized) {
                try { await io.minimize(player, false); }
                finally { await io.minimize(partner, false); }
              }
            }
            const autonomous = await peer.check(label);
            check(await io.validate(player, partner, kind) === pid);
            if (kind === "2d") extra.mapping = player.mapping;
            if (kind === "2d") extra.stage = {
              trackingHost: await io.geometry(player), autonomousHost: await io.geometry(partner)
            };
            io.record(label, { tracking, autonomous, ...extra });
          };
          try {
            if (restart) return await observe("restart", "2d");
            await observe("initial", "2d");
            for (const kind of ["3d", "2d"]) {
              await io.switchModel(player, kind, () => host.mark("switch" + kind));
              await observe(kind === "3d" ? "three" : "returned", kind);
            }
          } finally { await host.stopObserver(); }
        });
      } finally { io.record("hostStopped", await host.close()); }
    } finally { io.record("partnerStopped", await peer.close()); }
  });
}

export async function replayRound(io, runReplay, { dir, slots, plan, restart, excluded, endpoints, receivePort, baseline, initial }) {
  await io.player("autonomousHost", async partner => {
    const peer = await io.openPartner(partner);
    try {
      const excludedPorts = [...excluded, ...endpoints.map(entry => entry.preferredPort)];
      await runReplay({
        io: { ...io, partnerSample: peer.continuity }, partner, baseline, plan, dir, restart,
        excludedPorts, receivePort, slot: slots.trackingHost, initial
      });
    } finally {
      try { await io.minimize(partner, false); }
      finally { io.record("partnerStopped", await peer.close()); }
    }
  });
}
