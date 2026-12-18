import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { InputDelivery } from "../../../stage/three-d/input-delivery";
import type { ThreeDInputSample } from "../../../stage/three-d/three-d-runtime";
import { ThreeDTracking } from "./three-d-tracking";

const experiments = fileURLToPath(new URL("../../../../../../../experiments/", import.meta.url));
const recordings = join(experiments, "player-tracking-recorder/recordings");
const reference = join(experiments, "player-3d-runtime/local/dynamics-pendulum");
const required = process.env.STAGE3D_REQUIRE_RECORDINGS === "1";
const available = existsSync(join(recordings, "1.json")) && existsSync(join(reference, "input.csv"));

type Sent = ThreeDInputSample & { ageMs: number };
type Take = { index: number; frames: Array<{ ms: number; raw: string }> };

function readTake(segment: number, hashes: Record<string, string>): Take {
  const bytes = readFileSync(join(recordings, segment + ".json"));
  if (createHash("sha256").update(bytes).digest("hex") !== hashes[segment]) {
    throw new Error("Recording digest mismatch in segment " + segment);
  }
  const take: Take = JSON.parse(bytes.toString("utf8"));
  if (take.index !== segment - 1 || !take.frames.length) throw new Error("Unexpected recording order");
  return take;
}

// Keep recordings out of assertion diffs, even when the sender rejects a sample.
function matches(sample: Sent, segment: number, ms: number, row: number[], weightNames: string[]) {
  const weights = new Map(sample.weights.map(({ name, value }) => [name, value]));
  const expected = [segment, ms / 1000, Number(sample.tracked),
    ...[sample.headDeg, sample.positionM, sample.leftEyeDeg, sample.rightEyeDeg]
      .flatMap(({ x, y, z }) => [x, y, z]),
    ...weightNames.map(name => weights.get(name))];
  return sample.observedMs === ms && sample.ageMs === 0 && !sample.calibration.valid &&
    weights.size === weightNames.length && sample.weights.length === weights.size &&
    row.length === expected.length + 1 && expected.every((value, i) => value === row[i + 1]);
}

it.skipIf(!required && !available).each([false, true])("preserves recorded observations at the Stage write boundary (mirror %s)", async mirror => {
  const userDataPath = await mkdtemp(join(tmpdir(), "stage3d-replay-"));
  try {
    const hashes = JSON.parse(readFileSync(join(reference, "sources.json"), "utf8"));
    const rows = readFileSync(join(reference, "input.csv"), "utf8").trim().split(/\r?\n/);
    const weights = rows[0]!.split(",").slice(16);
    let count = 0;
    let tracked = 0;
    const recoveries = new Set<number>();
    for (let segment = 1; segment <= 7; segment++) {
      const take = readTake(segment, hashes);
      let now = 0;
      const tracker = new ThreeDTracking({ userDataPath, nowMs: () => now, getMotionMirror: () => mirror });
      await tracker.setProfile(null);
      const sent: Sent[] = [];
      const delivery = new InputDelivery(sample => sent.push(sample), () => now, 2000);
      const release = tracker.bind({
        sendInput: sample => delivery.submit(sample),
        discardPendingInput: () => delivery.discardPending()
      });
      try {
        for (const [index, frame] of take.frames.entries()) {
          now = frame.ms;
          tracker.observe(Buffer.from(frame.raw, "base64").toString("utf8"));
          const sample = sent[index];
          const previous = sent[index - 1];
          if (!sample || sample.motionMirror !== mirror ||
            !matches(sample, segment, now, rows[++count]!.split(",").map(Number), weights)
            || (previous && (now <= previous.observedMs || sample.sampleSeq <= previous.sampleSeq))) {
            throw new Error("Observation mismatch in segment " + segment + " at index " + index);
          }
          if (sample.tracked) {
            tracked++;
            if (previous?.tracked === false) recoveries.add(segment);
          }
          delivery.acknowledge(index + 1);
        }
        expect(sent.length).toBe(take.frames.length);
        if (segment === 3) expect(sent.some(sample => !sample.tracked)).toBe(true);
      } finally {
        delivery.suspend();
        release();
      }
      if (segment === 1) {
        tracker.bind({ sendInput() {}, discardPendingInput() {} });
        for (const [start, end, result] of [[0, 1000, "unavailable"], [1000, 2150, "ok"]] as const) {
          now = start;
          const pending = tracker.lookForward();
          for (const frame of take.frames) {
            if (frame.ms < start || frame.ms >= end) continue;
            now = frame.ms;
            tracker.observe(Buffer.from(frame.raw, "base64").toString("utf8"));
          }
          expect((await pending).result).toBe(result);
        }
      }
    }
    expect([count, tracked, rows.length - 1]).toEqual([5699, 5022, 5699]);
    expect([...recoveries]).toEqual(expect.arrayContaining([4, 7]));
  } finally {
    await rm(userDataPath, { recursive: true, force: true });
  }
}, 15000);
