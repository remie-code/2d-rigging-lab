// Deliberately corrupt only a new, locally owned trial, never the probe or E's run.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { readers } from "../../player-stage-phase4/migration/audit.mjs";
import { check, pinCalibration, regular } from "../../player-stage-phase4/verify/runtime/guard.mjs";
import { cycle, fixture, registryTrial, savedMappings } from "./exercise.mjs";
import { verifySaved } from "./verify.mjs";

let negative = 0, positive = 0;
async function mustFail(ctx) {
  let message = "";
  try { await verifySaved(ctx); } catch (error) { message = error.message; }
  check(/^Saved settings check failed \((inventory|selection|window|unchanged|calibration|mappings)\)$/.test(message));
  negative++;
}

async function challenge() {
  const ctx = await fixture();
  const { data, slots, plan, initial } = ctx;
  ctx.restart = false;
  await mustFail(ctx);
  const summary = await cycle(ctx, false);
  check(same(summary, { ok: true, checked: 115, unchanged: 111, selections: 2, mappings: 13 }));
  positive++;
  const stats = savedMappings(ctx);
  const counts = (documents, n) => ({ documents, slots: n, assigned: n, enabled: n });
  check(same(stats, { all: counts(13, 188), tracking: counts(1, 16), partner: counts(0, 0) }));
  positive++;
  const host = "slots/" + slots.trackingHost + "/";
  const peer = "slots/" + slots.autonomousHost + "/";
  const selected = "stage-selection/runtime-player.json";
  const window = "window-state/runtime-player.json";
  const mapping = [...initial].find(([key, bytes]) =>
    key.includes("/model-mapping-profiles/") && JSON.parse(bytes).exportIdentity.packageRevision === 2242)[0];

  async function mutate(name, modify) {
    check(initial.has(name));
    const file = regular(join(data, name));
    const before = readFileSync(file);
    try {
      const value = JSON.parse(before);
      modify(value);
      writeFileSync(file, JSON.stringify(value) + "  ");
      await mustFail(ctx);
    } finally {
      writeFileSync(file, before);
    }
  }
  await mutate(host + selected, d => d.recent.pop());
  await mutate(host + selected, d => { d.selectedModelId = plan.three.modelId; });
  await mutate(host + selected, d => { d.framing[plan.three.modelId].zoomScale += 0.01; });
  await mutate(peer + selected, d => { d.recent[0].characterId = plan.three.characterId; });
  await mutate(peer + window, d => { d.stageMotion.settings.enabled = !d.stageMotion.settings.enabled; });
  await mutate(host + window, d => { d.stageEnvironment.alwaysOnTop = !d.stageEnvironment.alwaysOnTop; });
  await mutate(host + window, d => { d.stageView.transform.pan.x += 101; });
  await mutate(peer + window, d => { delete d.windows.stage; });
  await mutate(mapping, d => { d.slots[0].enabled = false; });
  await mutate("character-registry.json", d => { d.revision++; });
  await mutate(host + "outputs/spout2.json", d => { d.enabled = !d.enabled; });
  await mutate(peer + "channel/auto-open.json", d => { d.enabled = !d.enabled; });
  await mutate(host + "input-preferences.json", d => { d.motionMirror = !d.motionMirror; });
  await mutate(peer + "channel/channel-config.json", () => {});
  const forged = new Map(initial);
  forged.delete(mapping);
  await mustFail({ ...ctx, initial: forged });
  await mustFail({ ...ctx, slots: { ...slots, trackingHost: slots.autonomousHost } });

  // A synthetic neutral pose exercises the exception without opening a receiver.
  const api = await readers();
  const store = new api.CalibrationStore(join(data, host), plan.profile);
  const zero = { x: 0, y: 0, z: 0 };
  await store.save({ headDeg: zero, leftEyeDeg: zero, rightEyeDeg: zero, positionM: zero }, () => true, () => {});
  await mustFail(ctx);
  await pinCalibration(ctx, plan.profile, api);
  ctx.restart = true;
  const pinned = await cycle(ctx, true);
  check(same(pinned, { ok: true, checked: 116, unchanged: 112, selections: 2, mappings: 13 }));
  positive++;
  const calibration = [...initial.keys()].find(name => name.includes("/three-d-calibration/"));
  await mutate(calibration, d => { d.pose.headDeg.x = 1; });
  check(same(await verifySaved(ctx), pinned));
  positive++;
  const changes = await registryTrial(ctx);
  check(changes.preserved === 115);
  positive++;
}

try {
  await challenge();
  console.log(JSON.stringify({ ok: true, positive, negative }));
} catch {
  console.error("Storage challenge failed", positive, negative);
  process.exitCode = 1;
}
