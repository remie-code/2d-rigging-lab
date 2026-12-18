import assert from "node:assert/strict";
import { choose, displayed } from "./w4-dual-common.mjs";
import { setOutputs } from "./w4-dual-output.mjs";

// A separate run with stationary host references, not part of the timing window.
export async function switchModels([host, partner], record) {
  async function capture(label) {
    await setOutputs(host, false, true, { preserved: true });
    await setOutputs(partner, false, true, { preserved: true });
    await host.stream.capture(label);
    await partner.stream.capture("partner-" + label);
    await host.capture(label);
    record("switch-image", { label });
  }
  const view = await displayed(host.control, host.two);
  await capture("before");
  await choose(host.control, host.three, () => host.stream.mark("switch3d"));
  await capture("unity");
  assert.deepEqual(await choose(host.control, host.two, () => host.stream.mark("switch2d")), view);
  await capture("returned");
}
