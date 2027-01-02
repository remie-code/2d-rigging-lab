// @ts-check
/** 声の大きさと高さを測る。50msごとに約46msの音を見る（試算の part2.py / miccheck_f.py と同じ計算）。 */

export const SAMPLE_RATE = 16000;
export const HOP_SAMPLES = 800;
export const WINDOW_SAMPLES = 742;

const LAG_FROM = Math.trunc(SAMPLE_RATE / 600);
const LAG_TO = Math.trunc(SAMPLE_RATE / 70);
const HANN = Float64Array.from({ length: WINDOW_SAMPLES }, (_, i) =>
  0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW_SAMPLES - 1)));

/**
 * 大きさ（dBFS・下限 -100）。
 * @param {Int16Array} window
 */
export function levelOf(window) {
  let sum = 0;
  for (const value of window) sum += (value / 32768) ** 2;
  return 20 * Math.log10(Math.sqrt(sum / window.length) + 1e-5);
}

/**
 * 高さ（Hz）。声の高さと言えるほど繰り返していなければ null。
 * @param {Int16Array} window
 */
export function pitchOf(window) {
  let mean = 0;
  for (const value of window) mean += value;
  mean /= window.length;
  const s = new Float64Array(window.length);
  let energy = 0;
  for (let i = 0; i < s.length; i += 1) {
    s[i] = ((window[i] - mean) / 32768) * HANN[i];
    energy += s[i] * s[i];
  }
  let best = -Infinity;
  let bestLag = LAG_FROM;
  for (let lag = LAG_FROM; lag < LAG_TO; lag += 1) {
    let sum = 0;
    for (let i = lag; i < s.length; i += 1) sum += s[i] * s[i - lag];
    if (sum > best) {
      best = sum;
      bestLag = lag;
    }
  }
  const hz = SAMPLE_RATE / bestLag;
  return best / (energy + 1e-9) > 0.45 && hz > 80 && hz < 420 ? hz : null;
}
