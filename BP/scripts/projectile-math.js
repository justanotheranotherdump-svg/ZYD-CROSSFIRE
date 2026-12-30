import { coverInterval, firstUncovered, rayRect, surfaceRole } from "./surface-math.js";
// Ray tests in block units (0..1). Boxes are collision boxes in 1/16 units.
const AXES = ["x", "y", "z"];

function slab(start, direction, min, max) {
  let near = -Infinity, far = Infinity;
  for (let i = 0; i < 3; i++) {
    const p = start[AXES[i]], d = direction[AXES[i]];
    if (Math.abs(d) < 1e-9) {
      if (p < min[i] || p > max[i]) return undefined;
      continue;
    }
    const a = (min[i] - p) / d, b = (max[i] - p) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far && far >= 0 ? { near, far } : undefined;
}

/** Distance to the first box on the ray, or undefined if it misses them all. */
export function traceBoxes(start, direction, boxes) {
  let best;
  for (const box of boxes) {
    const hit = slab(start, direction, box.min.map((v) => v / 16), box.max.map((v) => v / 16));
    if (hit) best = Math.min(best ?? Infinity, Math.max(hit.near, 0));
  }
  return best;
}

/** Distance at which the ray leaves the whole block. */
export function cubeExit(start, direction) {
  return slab(start, direction, [0, 0, 0], [1, 1, 1])?.far ?? 0;
}

/**
 * traceBoxes for a sculpture with Directional Collision Surfaces, for an ordinary
 * (not thrown) projectile: pass surfaces hide the voxels they cover, Solid
 * surfaces stop it. start is in block units, surfaces in pixels.
 */
export function traceSculpture(start, direction, boxes, surfaces) {
  const from = AXES.map((axis) => start[axis] * 16);
  const along = AXES.map((axis) => direction[axis]);
  const roles = surfaces.map((surface) => [surface, surfaceRole(surface, "ordinary")]);
  const covers = roles.filter(([, role]) => role.replacesVoxels)
    .map(([surface]) => coverInterval(from, along, surface)).filter(Boolean);
  let best;
  const offer = (pixels) => { if (pixels !== undefined) best = Math.min(best ?? Infinity, pixels / 16); };
  for (const box of boxes) {
    const hit = slab(start, direction, box.min.map((v) => v / 16), box.max.map((v) => v / 16));
    if (hit) offer(firstUncovered(Math.max(hit.near, 0) * 16, hit.far * 16, covers));
  }
  for (const [surface, role] of roles) if (role.collides) offer(rayRect(from, along, surface));
  return best;
}
