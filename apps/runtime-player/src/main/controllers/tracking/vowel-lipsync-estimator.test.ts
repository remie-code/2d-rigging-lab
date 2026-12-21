import { describe, expect, it } from "vitest";

import {
  defaultVowelReferenceVectors as references,
  extractVowelFeatureVector,
  RuntimePlayerVowelLipsyncState,
  vowelLabels,
  type VowelFeatureVector
} from "./vowel-lipsync-estimator";
// Primary capture (2026-07-06). resolveJsonModule is enabled in tsconfig; the
// per-label blendshape means are the fixtures for the capture-replay test.
import vowelCaptures from "../../../../../../test_data/iFaceMocap/vowels/vowel-captures.json";

type CaptureBlendshape = { readonly mean: number };
type CaptureLabel = {
  readonly blendshapes: Readonly<Record<string, CaptureBlendshape>>;
};

const captureLabels = vowelCaptures.labels as Readonly<
  Record<string, CaptureLabel>
>;

function meanBlendshapes(label: string): Readonly<Record<string, number>> {
  const source = captureLabels[label];
  if (source === undefined) {
    throw new Error(`Missing capture label: ${label}`);
  }

  const blendshapes: Record<string, number> = {};
  for (const [name, value] of Object.entries(source.blendshapes)) {
    blendshapes[name] = value.mean;
  }

  return blendshapes;
}

const firstMs = 1000 / 60;
const rise = (ms: number) => 1 - Math.exp(-ms / 33);
const rest = { a: 0, i: 0, u: 0, e: 0, o: 0 };

function stream() {
  const state = new RuntimePlayerVowelLipsyncState();
  const read = (timestampMs: number, features: VowelFeatureVector, tracked = true) =>
    state.estimate({ features, references, timestampMs, tracked });
  return { state, read };
}

describe("tracking vowel response", () => {
  it("keeps the captured neutral closed and resolves every captured vowel", () => {
    const features = (label: string) =>
      extractVowelFeatureVector({ blendshapes: meanBlendshapes(label) });
    expect(stream().read(0, features("neutral"))).toEqual({ mouthOpen: 0, vowels: rest });
    for (const label of vowelLabels) {
      const { read } = stream();
      for (let t = 0; t < 200; t += 20) read(t, features(label));
      const { mouthOpen, vowels } = read(200, features(label));
      expect(mouthOpen).toBeGreaterThan(0.99);
      expect(vowels[label]).toBeGreaterThan(0.5);
      expect(Object.values(vowels).reduce((a, b) => a + b)).toBeCloseTo(mouthOpen, 12);
    }
  });

  it("preserves vowel ratios when calibration spacing scales uniformly", () => {
    const scaled = Object.fromEntries(Object.entries(references).map(([label, pose]) =>
      [label, Object.fromEntries(Object.entries(pose).map(([key, value]) => [key, value * 2]))]
    )) as unknown as typeof references;
    const original = stream().read(0, references.u);
    const result = stream().state.estimate({
      timestampMs: 0, tracked: true, features: scaled.u, references: scaled
    });
    expect(result.vowels.u).toBeCloseTo(original.vowels.u, 12);
  });

  it("smooths the old hard threshold across 0.09 to 0.21", () => {
    for (const [activity, gate] of [[0.09, 0], [0.12, 0.15625], [0.15, 0.5], [0.21, 1]] as const) {
      const features = { ...references.neutral, jawOpen: references.neutral.jawOpen + activity };
      const { mouthOpen } = stream().state.estimate({
        timestampMs: 0, tracked: true, features, references: { ...references, i: features }
      });
      expect(mouthOpen).toBeCloseTo(rise(firstMs) * gate, 12);
    }
  });

  it("keeps a pure vowel distinct when the other four references coincide", () => {
    const { a, neutral } = references;
    const input = { timestampMs: 0, tracked: true, features: a,
      references: { neutral, a, i: neutral, u: neutral, e: neutral, o: neutral } };
    const result = stream().state.estimate(input);
    expect(result.vowels).toEqual({ ...rest, a: rise(firstMs) });
  });

  it("filters biased poses once per observation and preserves opening at zero gains", () => {
    const input = { timestampMs: 5, tracked: true, references, features: references.a };
    const baseline = stream().state.estimate(input);
    const state = stream().state;
    const boosted = state.estimate({ ...input, strengthByVowel: { ...rest, a: 2, i: 1 } });
    expect(boosted.vowels.a / boosted.vowels.i).toBeCloseTo(2 * baseline.vowels.a / baseline.vowels.i, 12);
    expect(state.estimate(input)).toEqual(boosted);
    expect(stream().state.estimate({ ...input, strengthByVowel: rest }))
      .toEqual({ mouthOpen: baseline.mouthOpen, vowels: rest });
  });

  it("integrates elapsed observation time and ignores duplicate or older observations", () => {
    const { read } = stream();
    const first = read(100, references.a);
    expect(first.mouthOpen).toBeCloseTo(rise(firstMs), 12);
    expect(read(100, references.i)).toEqual(first);
    expect(read(90, references.i)).toEqual(first);
    for (const t of [100.5, 116, 144, 149, 181]) {
      expect(read(t, references.a).mouthOpen).toBeCloseTo(rise(firstMs + t - 100), 12);
    }
    const closing = read(214, references.neutral);
    expect(closing.mouthOpen).toBeCloseTo(rise(firstMs + 81) / Math.E, 12);
  });

  it("holds for 80ms, releases stale samples and gradually recovers after tracking loss", () => {
    const { read } = stream();
    const first = read(0, references.a);
    expect(read(30, references.i, false)).toEqual(first);
    expect(read(80, references.i, false)).toEqual(first);
    const released = read(220, references.i, false);
    expect(released.mouthOpen).toBeCloseTo(first.mouthOpen / Math.E, 12);
    const recovery = read(240, references.i);
    const rate = 1 - Math.exp(-20 / (33 + 50));
    expect(recovery.mouthOpen).toBeCloseTo(released.mouthOpen + rate * (1 - released.mouthOpen), 12);
    expect(read(340, references.neutral).mouthOpen).toBeCloseTo(recovery.mouthOpen * Math.exp(-100 / 33), 12);
  });

  it("accounts for radio silence on receipt without applying the entire gap to a new vowel", () => {
    const { read, state } = stream();
    const first = read(0, references.a);
    const resumed = read(5000, references.i);
    const step = 1 - Math.exp(-firstMs / (33 + 0.5 * (120 - firstMs)));
    expect(resumed.mouthOpen).toBeCloseTo(step, 12);
    expect(resumed.vowels.i).toBeGreaterThan(resumed.vowels.a);
    state.reset();
    expect(read(0, references.a)).toEqual(first);
  });

  it("averages both sides and uses the available side for partial tracking", () => {
    const features = extractVowelFeatureVector({
      blendshapes: { jawOpen: 0.5, mouthSmile_L: 0.2, mouthSmile_R: 0.4,
        mouthUpperUp_L: 0.8, mouthLowerDown_R: NaN }
    });
    expect(features.jawOpen).toBe(0.5);
    expect(features.mouthSmile).toBeCloseTo(0.3);
    expect(features.mouthUpperUp).toBe(0.8);
    expect(features.mouthLowerDown).toBe(0);
    expect(features.mouthFunnel).toBe(0);
  });
});
