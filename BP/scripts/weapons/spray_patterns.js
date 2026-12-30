// ZYD Crossfire - spray patterns, hand-traced from CS2 and Valorant charts.
// Each point is [bullet number, degrees right (+) or left (-), degrees up].
// Bullets between two points are filled in automatically.
// To add a pattern: add it here, then use its name in gun_config.js.
export const PATTERNS = {
  ak47: { loopFrom: 14, points: [[0, 0, 0], [2, 0, 0.7], [8, -0.5, 6], [10, 0, 6.8], [14, 2.4, 7.2], [17, 2.6, 7.4], [21, -1.2, 7.6], [24, -2.4, 7.5], [29, 1.2, 7.8]] },
  m4a4: { loopFrom: 14, points: [[0, 0, 0], [2, 0, 0.5], [8, 0.2, 4.5], [10, -0.4, 5.2], [14, -1.8, 5.6], [18, -1.6, 5.8], [22, 1.4, 6], [26, 2, 5.9], [29, 1, 6.1]] },
  mp7: { loopFrom: 13, points: [[0, 0, 0], [3, 0.1, 1], [9, -0.5, 4], [13, -1, 4.4], [18, 0.8, 4.8], [23, 1.6, 4.6], [29, -0.3, 5]] },
  p90: { loopFrom: 18, points: [[0, 0, 0], [3, 0, 0.8], [10, 0.6, 3.6], [18, -1.4, 4.2], [26, 1.2, 4.6], [34, -1.2, 4.4], [42, 1, 4.8], [49, -0.5, 4.6]] },
  ares: { loopFrom: 17, points: [[0, 0, 0], [3, 0, 0.8], [6, 0.6, 1.7], [9, -0.2, 2.4], [13, -1, 3], [17, -0.7, 3.5], [20, 0.2, 3.5], [24, 1.3, 4.1], [29, 0.9, 4.2]] },
  odin: { loopFrom: 15, points: [[0, 0, 0], [3, 0, 1], [7, 0.5, 2.6], [11, 0.8, 4.2], [15, 0.5, 6], [18, -0.6, 6.3], [22, -1.5, 6.4], [26, -1.1, 5.8], [29, -0.3, 6.1]] },
};

export const lastShot = (name) => PATTERNS[name]?.points.at(-1)[0] ?? 0;

/** Where bullet number "shot" (0 = first) lands, in degrees from the crosshair. */
export function patternOffset(name, shot) {
  const pattern = PATTERNS[name];
  if (!pattern) return { yaw: 0, pitch: 0 };
  const end = lastShot(name);
  // Past the end, sweep back and forth over the last part of the pattern.
  if (shot > end) {
    const length = end - pattern.loopFrom;
    const step = (shot - end) % (length * 2);
    shot = step <= length ? end - step : pattern.loopFrom + step - length;
  }
  const next = pattern.points.findIndex((point) => point[0] >= shot);
  const [s1, y1, p1] = pattern.points[next];
  if (next === 0) return { yaw: y1, pitch: p1 };
  const [s0, y0, p0] = pattern.points[next - 1];
  const t = (shot - s0) / (s1 - s0);
  return { yaw: y0 + (y1 - y0) * t, pitch: p0 + (p1 - p0) * t };
}
