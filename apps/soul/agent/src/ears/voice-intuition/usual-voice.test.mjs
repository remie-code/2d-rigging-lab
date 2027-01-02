// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUsualVoice } from "./usual-voice.mjs";
import { createUsualVoiceStore } from "./usual-voice-store.mjs";

/** 20分の合成した声（50msごと。5秒のうち4秒話し、途中から85秒ごとに0.4秒だけ跳ねる）。 */
function syntheticVoice() {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: 24000 }, (_, i) => {
    const jump = i > 6000 && i % 1700 < 8;
    const wobble = random() + random() + random() - 1.5;
    return {
      speaking: i % 100 < 80,
      level: -30 + wobble * 12 + (jump ? 16 + (i % 3) : 0),
      hz: random() < 0.3 ? null : 180 + (random() + random() - 1) * 60 + (jump ? 100 : 0)
    };
  });
}

/** @param {ReturnType<typeof createUsualVoice>} voice @param {ReturnType<typeof syntheticVoice>} frames @param {number} line */
function marksOf(voice, frames, line, offset = 0) {
  return frames.flatMap((f, i) =>
    f.speaking && voice.hear(i + offset, f.level, () => f.hz, line) !== null ? [i + offset] : []);
}

test("usual-voice: 印の時刻が試算の手本と一致する", () => {
  // 期待値は tmp/auditory-intuition/ratio.py の causal(db, p, .05, 線, 200, speech=speaking) に同じ列を渡した結果。
  const expected = {
    2.5: [6800, 8504, 10205, 11900, 13604, 15302, 17000, 18703, 20402, 22104, 23802],
    2: [6800, 8501, 10205, 11900, 13602, 15302, 17000, 18703, 20402, 22101, 23802],
    1.5: [5247, 6800, 8501, 10205, 11900, 13601, 15302, 17000, 18702, 20400, 22100, 23802]
  };
  for (const [line, marks] of Object.entries(expected)) {
    assert.deepEqual(marksOf(createUsualVoice(), syntheticVoice(), Number(line)), marks, `line ${line}`);
  }
});

test("usual-voice: 大きい声が10秒分たまるまで印を付けず、分布だけで続きから始められる", () => {
  const frames = syntheticVoice();
  const voice = createUsualVoice();
  let firstReady = -1;
  frames.slice(0, 12000).forEach((f, i) => {
    if (!f.speaking) return;
    const wasReady = voice.ready();
    if (voice.hear(i, f.level, () => f.hz, 0.01) !== null) assert.ok(wasReady);
    if (voice.ready() && firstReady < 0) firstReady = i;
  });
  assert.ok(firstReady > 400);

  const data = JSON.parse(JSON.stringify(voice.snapshot()));
  const restored = createUsualVoice(data);
  assert.equal(restored.ready(), true);
  assert.deepEqual(restored.snapshot(), data, "読み戻しても分布は変わらない");
  assert.deepEqual(marksOf(restored, frames.slice(12000), 2, 12000), [13602, 15302, 17000, 18703, 20402, 22101, 23802]);
});

test("usual-voice: 最近の声へゆっくり移る（読み戻した後も、大きい声と小さい声をまんべんなく忘れる）", () => {
  const data = { version: 1, levels: [[500, 18000], [700, 18000]], loud: [[700, 3000], [800, 3000]], pitch: [[170, 3000]] };
  const voice = createUsualVoice(data);
  for (let i = 0; i < 1500; i += 1) voice.hear(i, -10, () => 200, 99);
  const loud = new Map(voice.snapshot().loud);
  assert.equal(loud.get(900), 1500);
  for (const bin of [700, 800]) assert.ok(Math.abs((loud.get(bin) ?? 0) - 2250) < 30, `bin ${bin}: ${loud.get(bin)}`);
});

test("usual-voice: 壊れた記憶は使わず、最初から覚え直す", () => {
  const good = { version: 1, levels: [[500, 5000]], loud: [[700, 300]], pitch: [[170, 200]] };
  assert.equal(createUsualVoice(good).ready(), true);
  for (const bad of [null, 1, "x", [], {}, { ...good, version: 2 }, { ...good, levels: null }, { ...good, loud: [[700, -1]] },
    { ...good, loud: [[7000, 300]] }, { ...good, pitch: [[1.5, 200]] }, { ...good, levels: [[500, 1e12]] },
    { ...good, pitch: [[170, 400]] }]) {
    const voice = createUsualVoice(bad);
    assert.equal(voice.ready(), false);
    assert.deepEqual(voice.snapshot(), { version: 1, levels: [], loud: [], pitch: [] });
  }
});

test("usual-voice-store: 人ごとに分け、作り直しても読め、壊れたファイルは null", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "usual-voice-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createUsualVoiceStore({ dir });
  assert.equal(store.load("a"), null);
  const ids = ["a", "A", "x:1/../*"];
  const saves = ids.map((id, n) => store.save(id, { n }));
  assert.deepEqual(store.load("a"), { n: 0 }, "書き終わる前でも最新を返す");
  await Promise.all(saves);
  const again = createUsualVoiceStore({ dir });
  ids.forEach((id, n) => assert.deepEqual(again.load(id), { n }));

  await Promise.all([1, 2, 3].map((n) => store.save("a", { n })));
  assert.deepEqual(again.load("a"), { n: 3 }, "続けて渡したら最後の分が残る");
  const files = await readdir(dir);
  assert.equal(files.length, 3, "書きかけを残さない");
  for (const file of files) {
    assert.ok(!(await readFile(join(dir, file), "utf8")).includes("x:1"));
    await writeFile(join(dir, file), "{\"version\":1,");
  }
  for (const id of ids) assert.equal(again.load(id), null);
  await store.save("a", { n: 4 });
  assert.deepEqual(again.load("a"), { n: 4 }, "壊れた後も保存し直せる");
});
