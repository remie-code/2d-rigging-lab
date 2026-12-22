import test from "node:test";
import assert from "node:assert/strict";
import { createHabituation } from "./habituation.mjs";

function sequence(options) {
  const memory = createHabituation({ threshold: 16, similarityThreshold: 0.38, coefficient: 0.7, ...options });
  let index = 0;
  return (confirmedTick, values = [1]) => memory.confirm({
    index: index++, startTick: confirmedTick - 20, confirmedTick, strength: 20
  }, values === null ? null : Float32Array.from(values)).confirmed;
}

test("60 minutes at full contribution, linear recovery to zero at 90, then fresh on reappearance", () => {
  for (const age of [35999, 36000, 36001, 45000, 53999, 54000, 54001]) {
    const add = sequence();
    add(100);
    const next = add(100 + age);
    const weight = Math.min(1, Math.max(0, (54000 - age) / 18000));
    assert.equal(next.effectiveCount, 1 + weight);
    assert.equal(next.factor, 0.7 ** weight);
    assert.equal(next.retained, 20 * 0.7 ** weight >= 16);
    assert.equal(next.matchedIndex, age < 54000 ? 0 : null);
    assert.equal(next.groupIndex, age < 54000 ? 0 : 1);
    assert.equal(next.matches.length, age < 54000 ? 1 : 0);
  }
});

test("a skipped experience links a chain, with expired heads removed from references and counts", () => {
  const add = sequence();
  add(100, [1, 0]);
  const bridge = add(9100, [1, 1]);
  assert.equal(bridge.retained, false);
  const child = add(45100, [0, 1]);
  assert.equal(child.matchedIndex, 1);
  assert.equal(child.groupIndex, 0);
  assert.equal(child.count, 3);
  assert.equal(child.effectiveCount, 2.5);
  const after = add(54100, [0, 1]);
  assert.equal(after.matchedIndex, 2);
  assert.equal(after.groupIndex, 1);
  assert.equal(after.count, 3);
  assert.equal(after.effectiveCount, 2.5);
  assert.deepEqual(after.matches.map(m => m.index), [2, 1]);
  const fresh = add(63100, [1, 0]);
  assert.equal(fresh.groupIndex, 4);
  assert.equal(fresh.count, 1);
  assert.equal(fresh.matchedIndex, null);
});

test("repeated refreshes do not carry old counts or references across multiple expiry periods", () => {
  const add = sequence();
  for (let i = 0; i <= 12; i++) {
    const item = add(100 + i * 18000);
    assert.equal(item.count, Math.min(3, i + 1));
    assert.equal(item.effectiveCount, item.count);
    assert.equal(item.groupIndex, Math.max(0, i - 2));
    assert.equal(item.matchedIndex, i === 0 ? null : item.groupIndex);
  }
});

test("ties use the earliest positive match and unmatchable experiences cannot be referenced", () => {
  const add = sequence({ similarityThreshold: 0, coefficient: 0 });
  const first = add(100, [1, 0]);
  assert.equal(first.factor, 1);
  assert.equal(add(120, [-1, 0]).matchedIndex, null);
  assert.equal(add(140, [0, 1]).matchedIndex, null);
  assert.equal(add(160, null).retained, true);
  const both = add(180, [1, 1]);
  assert.equal(both.matches[0].similarity, 2 / 3);
  assert.equal(both.matchedIndex, 0);
  assert.equal(both.count, 2);
  assert.equal(both.factor, 0);
  assert.equal(both.retained, false);
  const other = add(200, [0, 1]);
  assert.equal(other.groupIndex, 2);
  assert.equal(other.count, 2);
});

test("only the five best matches are reported and every skipped member still counts", () => {
  const add = sequence({ similarityThreshold: 1 });
  for (let i = 0; i < 9; i++) add(100 + i * 20);
  const tenth = add(280);
  assert.deepEqual(tenth.matches.map(m => m.index), [0, 1, 2, 3, 4]);
  assert.equal(tenth.count, 10);
  assert.equal(tenth.factor, 0.7 ** 9);
});

test("unrounded similarity and adjusted strength include exact boundaries", () => {
  for (const limit of [2 / 3, 2 / 3 + Number.EPSILON]) {
    const add = sequence({ similarityThreshold: limit, coefficient: 0.8 });
    add(100);
    const item = add(120, [2]);
    assert.equal(item.matchedIndex, limit === 2 / 3 ? 0 : null);
    assert.equal(item.adjustedStrength, limit === 2 / 3 ? 16 : 20);
    assert.equal(item.retained, true);
  }
});
