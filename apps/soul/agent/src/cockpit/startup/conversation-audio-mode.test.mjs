import assert from "node:assert/strict";
import test from "node:test";
import { createConversationAudioMode } from "./conversation-audio-mode.mjs";

function setup(initialRequired = false) {
  let required = initialRequired;
  const mode = createConversationAudioMode(() => required);
  function change(next) {
    if (required === next) return;
    required = next;
    mode.onSessionRequiredChange(next);
  }
  return { mode, change };
}

test("conversation uses ephemeral mode only while required by the active venue", () => {
  const { mode, change } = setup();
  const persistent = mode.capture();
  assert.equal(persistent.ephemeral, false);
  assert.equal(mode.isStale(persistent), false);
  assert.equal(mode.isStale(null), false);

  change(true);
  assert.equal(mode.isStale(persistent), true);
  const ephemeral = mode.capture();
  assert.equal(ephemeral.ephemeral, true);
  change(true);
  assert.equal(mode.isStale(ephemeral), false);

  change(false);
  assert.equal(mode.isStale(ephemeral), true);
  assert.equal(mode.capture().ephemeral, false);
});

test("switching off and back on before the next Fire discards the earlier ephemeral conversation", () => {
  const { mode, change } = setup(true);
  const earlier = mode.capture();
  change(false);
  change(true);
  assert.equal(mode.isStale(earlier), true);
  assert.equal(mode.isStale(mode.capture()), false);
});

test("switching on and back off before the next Fire keeps a persistent conversation", () => {
  const { mode, change } = setup();
  const earlier = mode.capture();
  change(true);
  change(false);
  assert.equal(mode.isStale(earlier), false);
});
