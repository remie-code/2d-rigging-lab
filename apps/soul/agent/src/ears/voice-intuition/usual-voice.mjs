// @ts-check
/**
 * ひとりの「いつもの声」。話し声のうち大きいほうだけを覚え、そこからどれだけ跳ねたかを測る。
 * 手本は試算の ratio.py の causal()。先の音は見ない。
 *
 * 比べる相手は最近の声の窓なので、古い声は少しずつ抜け、いつもの声は最近の声へゆっくり移る。
 * 外へ出す記憶（snapshot）は大きさと高さの分布だけで、いつ何をどう話したかの並びは含まない。
 */

/** 話し声のうち、比べる相手にする大きいほうの割合。 */
export const LOUD_SHARE = 0.05;

const SPEECH_KEEP = 36000; // 大きい側の境目を決める話し声（30分）。
const LOUD_KEEP = 6000; // 比べる相手にする大きい声（5分）。
const SPEECH_MIN = 400; // 境目を決め始めるまでの話し声（20秒）。
const LOUD_MIN = 200; // 覚えたと言えるまでの大きい声（10秒）。
const PITCH_MIN = LOUD_MIN / 2;
const LOUD_LINE_EVERY = 20; // 境目を決め直す間隔（1秒）。
const RECENT = 6;
const REST = 40; // 印の後、次を出さない間（2秒）。
const LEVEL_SD_MIN = 1.5; // dB
const PITCH_SD_MIN = 2; // 半音

const LEVEL_BINS = 1000; // 0.1dB 刻み、-100〜0dBFS。
const PITCH_BINS = 400; // 0.1半音刻み、55Hzから。
const DATA_VERSION = 1;

/**
 * @typedef {Array<[bin: number, count: number]>} Histogram
 * @typedef {{ version: number; levels: Histogram; loud: Histogram; pitch: Histogram }} UsualVoiceData
 */

/**
 * 古いものから抜ける、長さの決まった列。
 * @param {number} capacity
 */
function createWindow(capacity) {
  const values = new Float64Array(capacity);
  let size = 0;
  let next = 0;
  return {
    size: () => size,
    /** 並び順は保証しない。 */
    values: () => values.subarray(0, size),
    /** @param {number} value @returns {number | null} 抜けた値 */
    push(value) {
      const dropped = size === capacity ? values[next] : null;
      values[next] = value;
      next = (next + 1) % capacity;
      if (size < capacity) size += 1;
      return dropped;
    }
  };
}

/** @param {ArrayLike<number>} sorted */
function middle(sorted) {
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** @param {Float64Array} values @param {(value: number) => number} [map] */
function spread(values, map = (value) => value) {
  let sum = 0;
  let squares = 0;
  for (const value of values) sum += map(value);
  const mean = sum / values.length;
  for (const value of values) squares += (map(value) - mean) ** 2;
  return { mean, sd: Math.sqrt(squares / values.length) };
}

/** @param {Float64Array} values @param {(value: number) => number} binOf @param {number} bins @returns {Histogram} */
function histogram(values, binOf, bins) {
  const counts = new Map();
  for (const value of values) {
    const bin = Math.min(bins - 1, Math.max(0, binOf(value)));
    counts.set(bin, (counts.get(bin) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => a[0] - b[0]);
}

/** @param {unknown} value @param {number} bins @param {number} capacity @returns {number[] | null} */
function expand(value, bins, capacity) {
  if (!Array.isArray(value) || value.length > bins) return null;
  /** @type {number[]} */
  const sorted = [];
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [bin, count] = pair;
    if (!Number.isInteger(bin) || bin < 0 || bin >= bins || !Number.isInteger(count) || count < 1 ||
      sorted.length + count > capacity) return null;
    for (let i = 0; i < count; i += 1) sorted.push(bin);
  }
  // 分布には順番がない。小さい値から順に戻すと小さい声から忘れるので、まんべんなく混ぜる。
  const n = sorted.length;
  const gcd = (/** @type {number} */ a, /** @type {number} */ b) => { while (b) [a, b] = [b, a % b]; return a; };
  let step = Math.max(1, Math.round(n * 0.618));
  while (gcd(step, n) > 1) step += 1;
  return sorted.map((_, i) => sorted[(i * step) % n]);
}

const levelBin = (/** @type {number} */ level) => Math.min(LEVEL_BINS - 1, Math.max(0, Math.trunc((level + 100) * 10)));
const loudBin = (/** @type {number} */ level) => Math.round((level + 100) * 10);
const pitchBin = (/** @type {number} */ hz) => Math.round(120 * Math.log2(hz / 55));
const semitone = (/** @type {number} */ hz) => 12 * Math.log2(hz);

/** @param {unknown} [data] 前に snapshot() で出したもの。読めない形なら最初から覚え直す。 */
export function createUsualVoice(data) {
  const speech = createWindow(SPEECH_KEEP);
  const loud = createWindow(LOUD_KEEP);
  const pitch = createWindow(LOUD_KEEP);
  const levelCounts = new Uint32Array(LEVEL_BINS);
  let loudLine = 0;
  let restUntil = -1;
  /** @type {Array<{ index: number; level: number; hz: number | null }>} */
  let recent = [];

  /** @param {number} bin */
  function pushSpeech(bin) {
    levelCounts[bin] += 1;
    const dropped = speech.push(bin);
    if (dropped !== null) levelCounts[dropped] -= 1;
  }

  function findLoudLine() {
    const wanted = LOUD_SHARE * speech.size();
    let bin = LEVEL_BINS - 1;
    for (let sum = levelCounts[bin]; sum < wanted && bin > 0; sum += levelCounts[bin]) bin -= 1;
    loudLine = bin / 10 - 100;
  }

  const saved = /** @type {any} */ (data);
  if (saved && typeof saved === "object" && saved.version === DATA_VERSION) {
    const levels = expand(saved.levels, LEVEL_BINS, SPEECH_KEEP);
    const louds = expand(saved.loud, LEVEL_BINS + 1, LOUD_KEEP);
    const pitches = expand(saved.pitch, PITCH_BINS, LOUD_KEEP);
    if (levels && louds && pitches && pitches.length <= louds.length && louds.length <= levels.length) {
      for (const bin of levels) pushSpeech(bin);
      for (const bin of louds) loud.push(bin / 10 - 100);
      for (const bin of pitches) pitch.push(55 * 2 ** (bin / 120));
      if (levels.length) findLoudLine();
    }
  }

  const ready = () => loud.size() >= LOUD_MIN && pitch.size() >= PITCH_MIN;

  /** @param {number} index */
  function score(index) {
    const near = recent.filter((r) => r.index > index - RECENT);
    const level = near.reduce((sum, r) => sum + r.level, 0) / near.length;
    const usual = spread(loud.values());
    const levelZ = (level - usual.mean) / Math.max(LEVEL_SD_MIN, usual.sd);
    const pitches = near.flatMap((r) => r.hz === null ? [] : [r.hz]).sort((a, b) => a - b);
    let pitchZ = 0;
    if (pitches.length >= 3) {
      const usualHz = middle(pitch.values().slice().sort());
      pitchZ = (semitone(middle(pitches)) - semitone(usualHz)) /
        Math.max(PITCH_SD_MIN, spread(pitch.values(), semitone).sd);
    }
    return (Math.max(levelZ, 0) + Math.max(pitchZ, 0)) / Math.SQRT2;
  }

  return {
    ready,
    /**
     * 話し声の1フレーム（50ms）を聞く。
     * @param {number} index 50msごとの通し番号 @param {number} level
     * @param {() => number | null} getPitch 大きい声のときだけ呼ぶ
     * @param {number} line この強さ以上で印
     * @returns {number | null} 印を付けるなら、その強さ
     */
    hear(index, level, getPitch, line) {
      pushSpeech(levelBin(level));
      if (index % LOUD_LINE_EVERY === 0) findLoudLine();
      if (speech.size() < SPEECH_MIN || level <= loudLine) return null;
      const hz = getPitch();
      recent.push({ index, level, hz });
      if (recent.length > RECENT) recent.shift();
      const strength = ready() ? score(index) : 0;
      loud.push(level);
      if (hz !== null) pitch.push(hz);
      if (strength < line || index <= restUntil) return null;
      restUntil = index + REST;
      return strength;
    },
    /** 音が途切れた。覚えた声はそのまま、直前の声だけ忘れる。 */
    breakOff() { recent = []; },
    /** @returns {UsualVoiceData} */
    snapshot: () => ({
      version: DATA_VERSION,
      levels: [...levelCounts].flatMap((count, bin) => count ? [[bin, count]] : []),
      loud: histogram(loud.values(), loudBin, LEVEL_BINS + 1),
      pitch: histogram(pitch.values(), pitchBin, PITCH_BINS)
    })
  };
}
