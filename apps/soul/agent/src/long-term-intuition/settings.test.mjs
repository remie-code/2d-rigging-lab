import assert from "node:assert/strict";
import test from "node:test";
import { normalizeLongTermIntuitionSettings, resolveLongTermIntuitionSettings } from "./settings.mjs";

test("初回は両方有効で、発生閾値0.70を場ごとに持つ", () => {
  const settings = normalizeLongTermIntuitionSettings();
  assert.deepEqual(settings, {
    stream: { enabled: true, threshold: 0.7 },
    discord: { enabled: true, threshold: 0.7 }
  });
  settings.stream.enabled = false;
  assert.equal(settings.discord.enabled, true);
  assert.equal(normalizeLongTermIntuitionSettings().stream.enabled, true);
});

test("明示 OFF、閾値の両端を保持し、ほかの場・廃止設定・自発発話を混ぜない", () => {
  const input = {
    stream: { enabled: false, threshold: 0 },
    discord: { enabled: true, threshold: 1 },
    memoryEnabled: false, selfFireEnabled: false, visualIntuition: { discord: false }
  };
  const settings = normalizeLongTermIntuitionSettings(input);
  assert.deepEqual(settings, { stream: input.stream, discord: input.discord });
  assert.deepEqual(normalizeLongTermIntuitionSettings(JSON.parse(JSON.stringify(settings))), settings);
  assert.deepEqual(resolveLongTermIntuitionSettings(input, { venue: "stream", memoryAvailable: true }),
    { ...input.stream, eligible: false, reason: "disabled" });
  assert.deepEqual(resolveLongTermIntuitionSettings(input, { venue: "discord", memoryAvailable: true }),
    { ...input.discord, eligible: true, reason: null });
});

test("閾値の不正値は補いつつ明示 OFF を保つ", () => {
  for (const threshold of [null, undefined, -0.01, 1.01, Infinity, NaN, "0.8", true, {}]) {
    const { discord } = normalizeLongTermIntuitionSettings({ discord: { enabled: false, threshold } });
    assert.deepEqual(discord, { enabled: false, threshold: 0.7 });
  }
});

test("現ロールの記憶が利用可能と確認できるまで停止し、保存値は変えない", () => {
  const settings = normalizeLongTermIntuitionSettings({ discord: { threshold: 0.75 } });
  for (const memoryAvailable of [false, undefined, null, "true", 1]) {
    assert.deepEqual(resolveLongTermIntuitionSettings(settings, { venue: "discord", memoryAvailable }),
      { enabled: true, threshold: 0.75, eligible: false, reason: "memory-unavailable" });
  }
  assert.deepEqual(settings.discord, { enabled: true, threshold: 0.75 });
  assert.throws(() => resolveLongTermIntuitionSettings(settings, { venue: "other", memoryAvailable: true }), TypeError);
});
