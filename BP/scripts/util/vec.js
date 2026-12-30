// ZYD Crossfire - small vector helpers.
// Pure math, no @minecraft imports, so it stays cheap and reusable.

export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const length = (a) => Math.hypot(a.x, a.y, a.z);
export const distance = (a, b) => length(sub(a, b));

/** Unit vector, or the zero vector when the input has no length. */
export function normalize(a) {
  const len = length(a);
  return len > 1e-9 ? scale(a, 1 / len) : { x: 0, y: 0, z: 0 };
}

/** Position along a ray: origin + direction * t. */
export const along = (origin, direction, t) => add(origin, scale(direction, t));

/** Short readable vector, e.g. "(12.30, 68.62, -4.10)". */
export function fmtVec(v, digits = 2) {
  return `(${v.x.toFixed(digits)}, ${v.y.toFixed(digits)}, ${v.z.toFixed(digits)})`;
}

export const fmtNum = (v, digits = 2) => Number(v).toFixed(digits);
