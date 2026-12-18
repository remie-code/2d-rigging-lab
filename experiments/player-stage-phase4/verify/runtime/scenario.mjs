import { isDeepStrictEqual as same } from "node:util";
import { check, frame } from "./guard.mjs";

export function outputReady({ outputs, browser }, slot, port) {
  const web = port !== null;
  const settled = (route, enabled) => route.enabled === enabled &&
    route.state === (enabled ? "running" : "stopped") && !route.error && !route.settingsError;
  return outputs.senderName === "RiggingLab-Stage-" + slot &&
    !outputs.frameError && (web || same(outputs.frame, frame)) &&
    settled(outputs.browser, web) && settled(outputs.spout2, !web) &&
    browser.port === port && browser.state === (web ? "running" : "stopped") &&
    browser.bindAddress === "127.0.0.1" && (web ? !!browser.browserSourceUrl :
      browser.browserSourceUrl === null && browser.connectedClientCount === 0);
}

export function inputReady({ input, profile, mapping }, profileId, kind) {
  return input.connectionState === "idle" && input.packetCount === 0 && !input.iphoneHost &&
    profile.activeProfileId === profileId && profile.profileMode === "saved" && !profile.temporaryDefaultsActive &&
    (kind === "3d" ? profile.threeDCalibration?.profileId === profileId && !profile.threeDCalibration.valid &&
      profile.threeDCalibration.phase === "uncalibrated" && profile.threeDCalibration.tracking === "offline" :
      mapping.status === "ready" && mapping.profileStatus.kind === "restored" &&
      mapping.runtimeExport.packageRevision === 2242 && mapping.mappedSlotCount > 0);
}

export function ownerPid(children, kind) {
  const owner = kind === "3d" ? "unity" : "sender";
  check(same(children.map(c => c.role).sort(), owner === "unity" ? ["inspect", "unity"] : ["sender"]));
  const pid = children.find(c => c.role === owner).pid;
  check(Number.isInteger(pid) && pid > 0);
  return pid;
}

// The partner stays connected from before the first tracking launch until after
// tracking has exited. Close the receiver last so it can observe sender release.
export async function round(io, restart) {
  await io.player("autonomousHost", async partner => {
    const peer = await io.openPartner(partner);
    try {
      const host = await io.openHost();
      try {
        await io.player("trackingHost", async player => {
          const observe = async (label, kind) => {
            const pid = await io.validate(player, partner, kind);
            const tracking = await host.check(label, pid);
            const autonomous = await peer.check(label);
            check(await io.validate(player, partner, kind) === pid);
            io.record(label, { tracking, autonomous });
          };
          if (restart) return observe("restart", "2d");
          await observe("initial", "2d");
          for (const kind of ["3d", "2d"]) {
            await io.switchModel(player, kind, () => host.mark("switch" + kind));
            await observe(kind === "3d" ? "three" : "returned", kind);
          }
        });
      } finally {
        io.record("hostStopped", await host.close());
      }
    } finally {
      io.record("partnerStopped", await peer.close());
    }
  });
}
