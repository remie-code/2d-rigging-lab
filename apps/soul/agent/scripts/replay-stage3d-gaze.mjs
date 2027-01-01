// node apps/soul/agent/scripts/replay-stage3d-gaze.mjs
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createScreenGaze } from "../src/visual-intuition/screen-gaze.mjs";

const root = new URL("../../../../", import.meta.url);
const output = new URL("tmp/chappy-w4-d/inputs/", root);
await mkdir(output, { recursive: true });
for (const clip of [0, 1, 2]) {
  const input = new URL(`experiments/chappy-stage3d-motion/gaze/${clip}/scores.json`, root);
  const rows = JSON.parse(await readFile(input, "utf8"));
  if (!Array.isArray(rows) || rows.length !== 250) throw new Error(`Expected 25 seconds in clip ${clip}`);
  const gaze = createScreenGaze();
  const messages = [];
  for (const [tick, scores] of rows.entries()) {
    const target = gaze.observe(tick, scores);
    // Each clip starts an independent session. Replace bodyRevision on playback.
    if (target) messages.push({
      timeMs: tick * 100, op: "set", bodyRevision: 1, generation: 1, seq: messages.length + 1, ...target
    });
  }
  await writeFile(new URL(`gaze-${clip}.json`, output), JSON.stringify(messages) + "\n");
  console.log(`gaze-${clip}.json: ${messages.length} messages`);
}
