import { beforeAll, expect, it } from "vitest";
import {
  neutralAttentionValues, neutralFocusValues, neutralParticipationValues, type NeutralContext
} from "../control-channel/neutral-context";
import { neutralMotionWeight } from "../control-channel/neutral-motion-assets";
import {
  evidence, loadDistribution, modelFile, withPlayer,
  type Distribution, type Pair, type Player, type Sample, type Start
} from "./contextual-neutral-endurance.fixture";

let distribution: Distribution;
beforeAll(async () => {
  distribution = await loadDistribution();
  const { neutral, speech } = distribution;
  expect(neutral.motions).toHaveLength(19);
  expect(speech.catalog.pairs).toHaveLength(63);
  expect(new Set(speech.catalog.pairs.map(pair => pair.clipId)).size).toBe(52);
}, 20_000);

const game = { attention: "game", focus: "focused", participation: "listening" } as const;
const partner = { attention: "partner", focus: "normal", participation: "listening" } as const;
const expressions = ["param_shared_laughter", "param_startled", "param_wry_smile"];
const vowels = ["a", "i", "u", "e", "o"].map(v => "param_mouth_vowel_" + v);
const angles = ["face_angle_x", "face_angle_y", "face_angle_z", "body_angle_x", "body_angle_z"].map(v => "param_" + v);

function verifyHandoff(before: Sample, after: Sample) {
  // At 1 ms only the carried velocity should be apparent. Fixed lids and
  // fixed gaze are intentionally instantaneous and do not participate here.
  for (const id of angles) {
    expect(Math.abs(after.pose[id]! - before.pose[id]!), id + " at " + after.time).toBeLessThan(0.03);
  }
  expect(Math.abs(after.y - before.y)).toBeLessThan(0.03);
  expect(Math.abs(after.scale - before.scale)).toBeLessThan(0.0001);
}

async function play(player: Player, pair: Pair) {
  expect(await player.command({ op: "play", pair, time: player.time }), pair.clipId).toBe("accepted");
  const resolved = distribution.speech.resolve(pair.performanceId, pair.attentionTargetId);
  if ("reason" in resolved) throw new Error(resolved.reason);
  return resolved.clip;
}

function verifyClosedMouthAndRelease(sample: Sample) {
  for (const id of ["param_mouth_open", ...vowels, "param_mouth_smile", ...expressions]) {
    expect(sample.pose[id] ?? 0, id + " at " + sample.time).toBe(0);
  }
}

it("plays all 52 distributed clips for all 63 Soul selections and returns to the new context", async () => {
  const seed = 137;
  await withPlayer(distribution, seed, async player => {
    await player.connect();
    await player.set(game);
    player.advance(10_000);
    const results = [];
    for (const [index, pair] of distribution.speech.catalog.pairs.entries()) {
      const context = index % 2 === 0 ? partner : game;
      const before = player.sample;
      const startCount = player.starts.length;
      await player.set(context);
      const clip = await play(player, pair);
      const activeVowels = new Set<string>();
      const visible = new Set<string>();
      let maxStageTravel = 0;
      const fixed = Object.entries(clip.fixed ?? {});
      const inspect = ({ time, pose, y }: Sample) => {
        for (const [id, value] of fixed) {
          if (pose[id] !== value) throw new Error(`${pair.clipId} fixed ${id} at ${time}`);
        }
        let total = 0;
        for (const id of vowels) {
          const value = pose[id] ?? 0;
          total += value;
          if (value > 0.05) activeVowels.add(id);
        }
        if (Math.abs(total - (pose.param_mouth_open ?? 0)) > 1e-9) throw new Error("Lip sync mismatch at " + time);
        for (const id of expressions) if ((pose[id] ?? 0) > 0.01) visible.add(id);
        maxStageTravel = Math.max(maxStageTravel, Math.abs(y - before.y));
      };
      verifyHandoff(before, player.advance(1, inspect));
      const overlap = player.advance(299, inspect);
      expect(overlap.pose.param_mouth_open).toBeGreaterThan(0.4);
      expect(overlap.pose.param_mouth_smile).toBeCloseTo(0.8);
      player.advance(700, inspect);
      expect(activeVowels).toEqual(new Set(vowels));
      expect(await player.command({ op: "finish", interrupted: false })).toBe(pair.clipId);
      // The last non-rest yaw key is an absolute target before the eased
      // hand-off. An accepted but ignored play cannot pass this check.
      const [at, goal] = clip.tracks!.param_face_angle_x!.at(-2)!;
      const actual = player.advance(at - 1000, inspect).pose.param_face_angle_x!;
      expect(actual, pair.clipId).toBeCloseTo(goal, 7);
      const last = player.advance(clip.durationMs - at - 1, inspect);
      expect(visible, pair.clipId).toEqual(new Set(expressions.filter(id => clip.tracks?.[id]?.some(([, v]) => v > 0.01))));
      expect(maxStageTravel, pair.clipId).toBeGreaterThan(0.1);
      expect(player.starts).toHaveLength(startCount);
      verifyHandoff(last, player.advance(1));
      expect(player.starts).toHaveLength(startCount + 1);
      const resumed = player.starts.at(-1)!;
      expect(resumed).toMatchObject({ time: player.time, asset: { mode: "sustained" }, context, generation: 1 });
      const settled = player.advance(resumed.asset.clip.durationMs + 500);
      verifyClosedMouthAndRelease(settled);
      const settledYaw = settled.pose.param_face_angle_x!;
      if (context === partner) expect(settledYaw).toBeLessThan(-10);
      else expect(Math.abs(settledYaw)).toBeLessThan(9);
      results.push({ ...pair, at, goal, actual, maxStageTravel, expressions: [...visible], resumed: resumed.asset.id, settledYaw });
    }
    await player.close();
    await evidence("catalog", { seed, frames: player.frames, elapsedMs: player.time, results });
  });
}, 60_000);

it("interrupts moving poses, a temporary gesture and consecutive performances without integrating offsets", async () => {
  const seed = 844;
  await withPlayer(distribution, seed, async player => {
    await player.connect();
    await player.set(partner);
    player.advance(1800);
    const first = player.starts.at(-1)!;
    expect(first.asset.mode).toBe("sustained");
    expect(player.time - first.time).toBeLessThan(first.asset.clip.durationMs);
    const pairs = distribution.speech.catalog.pairs;
    const recoil = pairs.find(pair => pair.performanceId === "startled-recoil" && pair.attentionTargetId === "game")!;
    const bursts = [];
    for (const group of [pairs, Array<Pair>(80).fill(recoil)]) {
      const count = player.starts.length;
      const bounds = new Bounds();
      const tail = new Bounds();
      const started = player.time;
      for (const [index, pair] of group.entries()) {
        const before = player.sample;
        await play(player, pair);
        verifyHandoff(before, player.advance(1));
        const during = player.advance(649, sample => bounds.record(sample));
        expect(during.pose.param_mouth_open).toBeGreaterThan(0.2);
        expect(during.pose.param_mouth_smile).toBeCloseTo(0.8);
        if (pair === recoil) {
          expect(during.pose.param_startled).toBeGreaterThan(0.85);
          if (index >= group.length - 20) tail.record(during);
        }
        expect(await player.command({ op: "finish", interrupted: true })).toBe(pair.clipId);
      }
      expect(player.starts).toHaveLength(count);
      const released = player.advance(400);
      for (const id of ["param_mouth_open", ...vowels, ...expressions]) expect(released.pose[id] ?? 0).toBe(0);
      const after = player.advance(3600);
      verifyClosedMouthAndRelease(after);
      if (group === pairs) expect(after.pose.param_face_angle_x).toBeLessThan(-10);
      else expect(Math.abs(after.pose.param_face_angle_x!)).toBeLessThan(9);
      expect(player.starts.length).toBeGreaterThan(count);
      bursts.push({ started, plays: group.length, bounds, ...(group !== pairs && { tail }) });
      checkAccumulation(bounds);
      // Same interruption point 80 times. The last 20 poses must settle
      // well inside the hard stops, including both relative Stage axes.
      if (group !== pairs) {
        for (const [id, range] of Object.entries(tail.ranges)) {
          expect(range.max - range.min, id).toBeLessThan(id === "stageScale" ? 0.001 : 0.1);
        }
      }
      if (group === pairs) {
        const deadline = player.time + 180_000;
        while (player.starts.at(-1)?.asset.mode !== "temporary" && player.time < deadline) player.advance(100);
        const gesture = player.starts.at(-1)!;
        expect(gesture.asset.mode).toBe("temporary");
        player.advance(500);
        expect(player.time - gesture.time).toBeLessThan(gesture.asset.clip.durationMs);
        await player.set(game);
      }
    }
    await player.close();
    await evidence("interruptions", { seed, frames: player.frames, elapsedMs: player.time, bursts });
  });
}, 60_000);

class Bounds {
  readonly ranges: Record<string, { min: number; max: number }> = {};
  record({ pose, y, scale }: Sample) {
    for (const id of angles) this.add(id, pose[id]!);
    this.add("stageY", y);
    this.add("stageScale", scale);
  }
  private add(id: string, value: number) {
    const range = this.ranges[id] ??= { min: Infinity, max: -Infinity };
    range.min = Math.min(value, range.min);
    range.max = Math.max(value, range.max);
  }
}

function checkAccumulation(bounds: Bounds) {
  // These are r844 regression limits for these inputs. They leave margin
  // beyond the authored Stage extremes (-17..19 px, 0.943..1.054) but
  // catch cumulative offsets long before the generic Stage clamps.
  for (const [id, range] of Object.entries(bounds.ranges)) {
    const limit = id === "stageY" ? 40 : id === "stageScale" ? 0.12 : id.includes("body") ? 10 : 30;
    const centre = id === "stageScale" ? 1 : 0;
    expect(Math.max(Math.abs(range.max - centre), Math.abs(range.min - centre)), id).toBeLessThan(limit);
  }
}

function checkSpacing(starts: Start[]) {
  const ready = new Map<string, number>();
  let temporary: string | undefined;
  let repeats = 0;
  let minRepeatMs = Infinity;
  const lastTime = new Map<string, number>();
  const counts: Record<string, number> = {};
  for (const { asset, context, time } of starts) {
    const eligible = (item: typeof asset) =>
      neutralMotionWeight(item, context) > 0 && time >= (ready.get(item.id) ?? 0);
    expect(eligible(asset), asset.id + " at " + time).toBe(true);
    counts[asset.id] = (counts[asset.id] ?? 0) + 1;
    if (asset.mode === "temporary") {
      if (asset.id === temporary) {
        repeats++;
        expect(distribution.neutral.motions.some(item =>
          item.mode === "temporary" && item.id !== temporary && eligible(item))).toBe(false);
      }
      temporary = asset.id;
      minRepeatMs = Math.min(minRepeatMs, time - (lastTime.get(asset.id) ?? -Infinity));
      lastTime.set(asset.id, time);
    }
    ready.set(asset.id, time + Math.max(asset.cooldownMs, asset.mode === "temporary" ? 30_000 : 0));
  }
  return { counts, repeats, minRepeatMs };
}

it.runIf(modelFile)("measures solitary playback, all 36 contexts and solitary recovery continuously on r844", async () => {
  const seed = 20261213;
  expect(distribution.payload.summary.packageRevision).toBe(844);
  await withPlayer(distribution, seed, async player => {
    const standalone: NeutralContext = { attention: "none", focus: "normal", participation: "neither" };
    const bounds = new Bounds();
    let temporaryReturns = 0;
    let temporaryHandovers = 0;
    let last: Start | undefined;
    let returnTo: Sample | undefined;
    let held: Start | undefined;
    const blocks: Array<Awaited<ReturnType<typeof observe>>> = [];
    async function observe(duration: number, context?: NeutralContext) {
      if (context) await player.set(context);
      const from = player.time;
      const previous = player.starts.length;
      let longestRestMs = 0;
      let restFrames = 0;
      let closedFrames = 0;
      let longestFixedGazeMs = 0;
      let longestGazeHoldMs = 0;
      let gazeHold: { from: number; to: number; posture: string; x: number; y: number } | undefined;
      let previousGaze: Sample | undefined;
      let gazeAcrossBlinks: { time: number; posture: string; x: number; y: number } | undefined;
      let restYaw = 0;
      let restScale = 0;
      const firstFrame = player.frames;
      player.advance(duration, sample => {
        const { time, pose } = sample;
        bounds.record(sample);
        if (pose.param_mouth_open || pose.param_mouth_smile) throw new Error("Mouth activated in silence at " + time);
        const latest = player.starts.at(-1);
        if (latest !== last && latest) {
          if (returnTo && held && last) {
            // The next pose can start during the 400 ms release. In this
            // case test the hand-off point, not a return to the old posture.
            const sinceEnd = time - last.time - last.asset.clip.durationMs;
            expect(sinceEnd).toBeGreaterThanOrEqual(0);
            expect(sinceEnd).toBeLessThan(417);
            expect(latest.asset.mode).toBe("sustained");
            temporaryHandovers++;
          }
          last = latest;
          if (latest.asset.mode === "sustained") held = latest;
          returnTo = latest.asset.mode === "temporary" ? sample : undefined;
        }
        if (!held || !latest) return;
        const open = Math.max(pose.param_eye_left_open!, pose.param_eye_right_open!);
        const x = pose.param_eyeball_x!;
        const y = pose.param_eyeball_y!;
        if (!Number.isFinite(open + x + y)) throw new Error("Missing eye output at " + time);
        if (open <= 0.04) {
          closedFrames++;
          if (x !== 0 || y !== 0) throw new Error("Visible gaze through closed lids at " + time);
        }
        if (open < 0.35) previousGaze = undefined;
        else if (previousGaze && previousGaze.pose.param_eyeball_x === x && previousGaze.pose.param_eyeball_y === y) {
          longestFixedGazeMs = Math.max(longestFixedGazeMs, time - previousGaze.time);
        } else previousGaze = sample;
        if (open >= 0.35) {
          if (gazeAcrossBlinks && gazeAcrossBlinks.x === x && gazeAcrossBlinks.y === y) {
            if (time - gazeAcrossBlinks.time > longestGazeHoldMs) {
              longestGazeHoldMs = time - gazeAcrossBlinks.time;
              gazeHold = { from: gazeAcrossBlinks.time, to: time, posture: gazeAcrossBlinks.posture, x, y };
            }
          } else gazeAcrossBlinks = { time, posture: held.asset.id, x, y };
        }
        const resting = time - latest.time - latest.asset.clip.durationMs - 400;
        if (resting < 0) return;
        if (returnTo) {
          expect(sample.y).toBeCloseTo(returnTo.y, 8);
          expect(sample.scale).toBeCloseTo(returnTo.scale, 8);
          temporaryReturns++;
          returnTo = undefined;
        }
        const target = held.asset.clip.tracks!.param_face_angle_x!.at(-1)![1];
        if (Math.abs(pose.param_face_angle_x! - target) > 4) throw new Error("Lost posture at " + time);
        restFrames++;
        longestRestMs = Math.max(longestRestMs, Math.min(time - from, resting));
        restYaw += pose.param_face_angle_x!;
        restScale += sample.scale;
      });
      const starts = player.starts.slice(previous);
      const frames = player.frames - firstFrame;
      const stats = {
        from, duration, context: context ?? "standalone", frames, closedFrames,
        sustained: starts.filter(s => s.asset.mode === "sustained").length,
        temporary: starts.filter(s => s.asset.mode === "temporary").length,
        longestRestMs, longestFixedGazeMs, longestGazeHoldMs, gazeHold, restFraction: restFrames / frames,
        meanRestYaw: restYaw / restFrames, meanRestScale: restScale / restFrames
      };
      expect(stats.closedFrames).toBeGreaterThan(0);
      expect(stats.longestRestMs).toBeGreaterThan(8000);
      expect(stats.restFraction).toBeGreaterThan(0.5);
      for (const start of starts) {
        expect(start.context).toEqual(context ?? standalone);
        expect(start.generation).toBe(context ? 1 : undefined);
      }
      if (!context) {
        expect(stats.sustained).toBeGreaterThan(1);
        expect(stats.temporary).toBeGreaterThan(1);
        expect(Math.abs(stats.meanRestYaw)).toBeLessThan(6);
      }
      return stats;
    }
    blocks.push(await observe(600_000));
    held = undefined;
    await player.connect();
    for (const participation of neutralParticipationValues) {
      for (const focus of neutralFocusValues) {
        for (const attention of neutralAttentionValues) {
          blocks.push(await observe(180_000, { attention, focus, participation }));
        }
      }
    }
    const temporaryCount = (focus: NeutralContext["focus"]) =>
      blocks.reduce((sum, block) => sum + (typeof block.context === "object" && block.context.focus === focus
        ? block.temporary : 0), 0);
    expect(temporaryCount("focused")).toBeLessThan(temporaryCount("normal"));
    // Long uninterrupted listening and a loading break. In the equal-length
    // matrix only two short blocks allow the low-weight change-sides posture.
    blocks.push(await observe(900_000, partner));
    blocks.push(await observe(900_000, { ...standalone, focus: "relaxed" }));
    await player.close();
    held = undefined;
    blocks.push(await observe(600_000));
    const spacing = checkSpacing(player.starts);
    checkAccumulation(bounds);
    // A new posture can start on the last frame still showing the previous
    // gaze. Cross-check the attribution against the actual start log.
    const sustained = player.starts.filter(start => start.asset.mode === "sustained");
    expect(blocks.map(({ gazeHold }) => gazeHold?.posture)).toEqual(blocks.map(({ gazeHold }) => {
      if (!gazeHold) throw new Error("Missing sustained gaze interval");
      return sustained.filter(start => start.time <= gazeHold.from).at(-1)!.asset.id;
    }));
    expect(Object.keys(spacing.counts).sort()).toEqual(distribution.neutral.motions.map(m => m.id).sort());
    expect(temporaryReturns).toBeGreaterThan(100);
    expect(temporaryReturns + temporaryHandovers).toBe(blocks.reduce((sum, block) => sum + block.temporary, 0));
    await evidence("endurance", {
      seed, frames: player.frames, elapsedMs: player.time, bounds, ...spacing,
      temporaryReturns, temporaryHandovers, blocks,
      starts: player.starts.map(({ time, asset }) => [time, asset.id])
    });
  });
}, 180_000);
