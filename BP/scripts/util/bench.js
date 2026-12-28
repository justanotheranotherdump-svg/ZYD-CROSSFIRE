// ZYD Crossfire - timing helpers for the debug tools.
//
// Date.now() has millisecond resolution, which is far too coarse for a single
// raycast (usually microseconds). So single-shot timings are reported in ms,
// while steady-state timings come from bench(), which runs the work many times
// and divides the total - that gives a meaningful microsecond average.

export const nowMs = () => Date.now();

/** Milliseconds elapsed since a nowMs() reading. */
export const elapsedMs = (startedAt) => Date.now() - startedAt;

/** Converts a millisecond total into an average of microseconds per run. */
export const toAvgUs = (totalMs, iterations) =>
  iterations > 0 ? (totalMs * 1000) / iterations : 0;

/**
 * Runs `fn` `iterations` times and reports the average cost.
 * `maxMs` is coarse (1 ms resolution) and only useful as a spike detector.
 */
export function bench(fn, iterations = 100) {
  const startedAt = Date.now();
  let maxMs = 0;
  for (let i = 0; i < iterations; i++) {
    const runStart = Date.now();
    fn(i);
    const runMs = Date.now() - runStart;
    if (runMs > maxMs) maxMs = runMs;
  }
  const totalMs = Date.now() - startedAt;
  return { iterations, totalMs, avgUs: toAvgUs(totalMs, iterations), maxMs };
}
