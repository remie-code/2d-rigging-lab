// Local, read-only comparison against the three five-minute recordings.
// Run with node apps/soul/agent/scripts/verify-visual-intuition.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createVisualIntuition } from "../src/visual-intuition/visual-intuition.mjs";
import { buildExperiences } from "../../experiments/visual-intuition/experience.mjs";
import { applyHabituation } from "../../experiments/visual-intuition/habituation.mjs";

function verify(name, expected) {
  const root = new URL(`../../experiments/visual-intuition/tmp/${name}/`, import.meta.url);
  const load = file => readFileSync(new URL(file, root));
  const manifest = JSON.parse(load("manifest.json"));
  const analysis = JSON.parse(load("analysis.json"));
  const gray = load("frames.gray");
  const size = 320 * 180;
  assert.equal(manifest.name, name);
  assert.equal(manifest.stepMs, 100);
  assert.equal(manifest.ptsUs.length, 3000);
  assert.equal(analysis.frames.length, 3000);
  assert.equal(gray.length, size * 3000);

  const reference = applyHabituation(buildExperiences(analysis, 16), 0.38, 0.7);
  const live = createVisualIntuition();
  const starts = [], experiences = [];
  // The last exclusive deadline is valid even though no image exists there.
  for (let tick = 0; tick <= manifest.ptsUs.length; tick++) {
    const frame = manifest.ptsUs[tick] == null ? null : gray.subarray(tick * size, (tick + 1) * size);
    const { started, confirmed } = live.observe(tick, frame);
    if (started) {
      assert.equal(started.startTick, tick);
      starts.push(started);
    }
    if (confirmed) {
      assert.equal(confirmed.confirmedTick, tick);
      const { effectiveCount, ...item } = confirmed;
      assert.equal(effectiveCount, item.count);
      // Includes events and signed peaks, all five matches, group and direct
      // source, adjustment and decision, with no rounding or time tolerance.
      assert.deepEqual(item, reference.experiences[experiences.length]);
      experiences.push(item);
    }
  }
  const groups = [...reference.experiences];
  if (reference.pending) groups.push(reference.pending);
  assert.deepEqual(starts, groups.map(({ startTick, endTick }) => ({ startTick, endTick })));
  assert.equal(experiences.length, reference.experiences.length);
  const retained = experiences.filter(item => item.retained);
  const first = retained.filter(item => item.confirmedTick < 1500).length;
  const counts = [reference.events.length, experiences.length, first, retained.length - first];
  assert.deepEqual(counts, expected);
  console.log(name, {
    events: counts[0], confirmed: counts[1], retained: retained.length,
    first, second: counts[3], ...live.stats()
  });
}

verify("arknights", [70, 25, 12, 3]);
verify("elden", [99, 44, 15, 15]);
verify("endfield", [26, 14, 4, 6]);
