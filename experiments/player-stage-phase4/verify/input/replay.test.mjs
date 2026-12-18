import test from "node:test";
import assert from "node:assert/strict";
import { allowed, receiverState, soleOwner } from "./feed.mjs";
import { changed, liveProgress, query, savedProfile, waitForDisplay } from "./replay.mjs";

test("hung status and display requests time out and let the caller clean up", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const control = { evaluate: () => new Promise(() => {}) };
  for (const [call, limit] of [[query, 10000], [waitForDisplay, 70000]]) {
    let cleanup = false;
    const pending = call(control, {}).finally(() => { cleanup = true; });
    t.mock.timers.tick(limit - 1);
    await Promise.resolve();
    assert.equal(cleanup, false);
    t.mock.timers.tick(1);
    await assert.rejects(pending, /Observation timeout/);
    assert.equal(cleanup, true);
  }
});

test("ports must be dedicated and the only wildcard binding must belong to Player", () => {
  for (const port of [49983, 50999, 51001, 61001.5, 65536]) assert.equal(allowed(port, [51001]), false);
  for (const port of [51000, 65535]) assert.equal(allowed(port, [51001]), true);
  const table = "  UDP    0.0.0.0:51000   *:*   71\r\n  UDP  0.0.0.0:51001   *:*   83\r\n";
  assert.ok(soleOwner(table, 51000, 71));
  assert.ok(!soleOwner(table, 51000, 83));
  assert.ok(!soleOwner(table + " UDP  127.0.0.1:51000  *:*  77", 51000, 71));
  assert.ok(!soleOwner("", 51000, 71));
});

test("input must have no device, no handshake and only the expected loopback sender", () => {
  const idle = {
    source: "ifacialmocap", transport: "udp", receivePort: 51001, connectionState: "listening", packetCount: 0,
    diagnostics: { handshake: { attempted: false, result: "not-attempted" } }
  };
  const input = { ...idle, connectionState: "receiving", packetCount: 5, remote: { address: "127.0.0.1", port: 51002 } };
  assert.equal(receiverState(idle, 51001, 51002, 0), 0);
  assert.equal(receiverState(input, 51001, 51002, 5), 5);
  for (const patch of [{ diagnostics: {} }, { iphoneHost: "device" }, { connectionState: "stale" },
    { packetCount: 6 }, { remote: { address: "127.0.0.2", port: 51002 } },
    { remote: { address: "127.0.0.1", port: 51003 } }, { receivePort: 49983 }]) {
    assert.throws(() => receiverState({ ...input, ...patch }, 51001, 51002, 5));
  }
});

test("a temporary or different profile cannot qualify as a restored one", () => {
  const saved = { profileMode: "saved", activeProfileId: "test", temporaryDefaultsActive: false };
  savedProfile(saved, "test");
  assert.throws(() => savedProfile(saved, "different"));
  assert.throws(() => savedProfile({ ...saved, temporaryDefaultsActive: true }, "test"));
});

test("require changing mapped values, packet sequence, live and render counts within each 2D interval", () => {
  const samples = [1, 2, 3].map(n => ({
    packets: n + 20, frame: { sequence: n + 3, parameterValues: { value: n } },
    mapping: { status: "ready", profileStatus: { kind: "restored" }, mappedSlotCount: 4, enabledSlotCount: 3,
      runtimeExport: { packageRevision: 2242 }, slots: [{ enabled: true }] },
    render: { renderCount: 3 + n, liveFrameMessageCount: 10 + n }
  }));
  const expectedSlots = structuredClone(samples[0].mapping.slots);
  assert.equal(liveProgress(samples, expectedSlots).summaries.length, 3);
  // Three internally consistent samples may still all differ from the pre-input mapping.
  assert.throws(() => liveProgress(samples, [{ enabled: false }]));
  for (const change of [
    s => { s.mapping.profileStatus.kind = "auto-mapped"; }, s => { s.mapping.slots[0].enabled = false; },
    s => { s.frame.parameterValues.value = 2; }, s => { s.frame.sequence = 5; },
    s => { s.packets = 21; }, s => { s.render.liveFrameMessageCount = 10; }, s => { s.render.renderCount = 4; }
  ]) {
    const copy = structuredClone(samples);
    change(copy[2]);
    assert.throws(() => liveProgress(copy, expectedSlots));
  }
});

test("missing pixels, geometry mismatch and changes confined to transparent RGB do not qualify", () => {
  const image = (pixel, alpha) => ({ width: 1, height: 1, bytes: Buffer.from([pixel, 0, 0, alpha]) });
  assert.equal(changed(image(0, 255), image(1, 255)), 1);
  assert.throws(() => changed(image(0, 0), image(1, 0)));
  assert.throws(() => changed(image(0, 255), image(0, 255)));
  assert.throws(() => changed(image(0, 255), { ...image(1, 255), width: 2 }));
});
