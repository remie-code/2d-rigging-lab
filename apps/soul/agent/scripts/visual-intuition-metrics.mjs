// All times in milliseconds. Nearest rank, including the maximum for p95
// when a run has fewer than 20 samples. Never turn an absent sample into 0.
export function distribution(values) {
  const sorted = Array.from(values).sort((a, b) => a - b);
  const count = sorted.length;
  if (!count) return { count };
  const quantile = q => sorted[Math.ceil(count * q) - 1];
  return {
    count, mean: sorted.reduce((sum, value) => sum + value, 0) / count,
    p50: quantile(0.50), p95: quantile(0.95), p99: quantile(0.99), max: sorted.at(-1)
  };
}

export function memory() {
  const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage();
  return { rss, heapUsed, external, arrayBuffers };
}

export function cpuMs(initial) {
  const delta = process.cpuUsage(initial);
  return (delta.user + delta.system) / 1000;
}
