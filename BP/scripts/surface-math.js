// ZYD NanoBits - Directional Collision Surface maths, shared by the Baker and the game.
// No @minecraft/* imports. Data contract: docs/collision-surfaces.md.
//
// Two forms of a surface:
//   source (editor, registry): { id, at, rot, size, depth, mode, bounce }
//     Pixels (1/16 block) in the editor's view axes: X right, Y up, Z toward the
//     front. Origin: low left back corner of the anchor at [0,0,0].
//   baked (block component data): { id, c, u, v, size, depth, mode, bounce }
//     Pixels from the block's low corner, Minecraft axes, block facing North.
//     u and v are unit vectors along width and height; the normal is u x v.

export const SURFACE_VERSION = 1;
export const SURFACE_MODES = ["inherit", "solid", "projectile_pass", "walk_through"];
export const DEFAULT_DEPTH = 4;
export const MAX_DEPTH = 32;
export const MAX_SIZE = 256;
/** How far (pixels) a surface may stick out of the baked blocks and still be found in game. */
export const MAX_OVERHANG = 8;
/** Projectile radius (pixels) used when deciding which parts need a surface. */
const PART_MARGIN = 2;
const GRID_STEP = 2; // pixels per Grid Placement state step (grid-math.js)

export const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const round = (value) => Math.round(value * 1e6) / 1e6 || 0;
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

/** Checks a source list and fills in defaults. Throws on bad data. */
export function normalizeSurfaces(value) {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : value.items;
  if (!Array.isArray(value) && value.version !== SURFACE_VERSION) throw new Error(`unsupported collision surface version ${value.version}`);
  if (!Array.isArray(items)) throw new Error("collision surfaces must be a list");
  const ids = new Set();
  return items.map((s, i) => {
    const fail = (why) => { throw new Error(`Collision surface ${i + 1}: ${why}`); };
    if (!s || typeof s.id !== "string" || !/^[a-z0-9_]{1,32}$/i.test(s.id)) fail("bad id");
    if (ids.has(s.id)) fail("duplicate id");
    ids.add(s.id);
    if (!finite3(s.at) || !s.at.every((v) => Math.abs(v) <= 4096)) fail("bad position");
    if (!finite3(s.rot)) fail("bad rotation");
    if (!Array.isArray(s.size) || s.size.length !== 2 || !s.size.every((v) => Number.isFinite(v) && v > 0 && v <= MAX_SIZE)) fail(`width and height must be 0 to ${MAX_SIZE} pixels`);
    const depth = s.depth ?? DEFAULT_DEPTH;
    if (!Number.isFinite(depth) || depth < 0 || depth > MAX_DEPTH) fail(`cover depth must be 0 to ${MAX_DEPTH} pixels`);
    const mode = s.mode ?? "inherit";
    if (!SURFACE_MODES.includes(mode)) fail("unknown collision behavior");
    return { id: s.id, at: [...s.at], rot: [...s.rot], size: [...s.size], depth, mode, bounce: s.bounce === true };
  });
}

/** Rotation matrix applied to a vector: about X, then Y, then Z (degrees). */
export function rotateEuler(vector, [rx, ry, rz]) {
  let [x, y, z] = vector;
  const turn = (a, b, degrees) => {
    const t = degrees * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    return [a * c - b * s, a * s + b * c];
  };
  [y, z] = turn(y, z, rx);
  [z, x] = turn(z, x, ry);
  [x, y] = turn(x, y, rz);
  return [x, y, z];
}

/** Width, height and normal directions in view axes. Unrotated = a floor facing up. */
export function viewBasis(rot) {
  const u = rotateEuler([1, 0, 0], rot), v = rotateEuler([0, 0, -1], rot);
  return { u, v, n: cross3(u, v) };
}

/** Source surface -> baked surface, local to the part at [right, up, back]. */
export function toBaked(source, partAt = [0, 0, 0]) {
  const { u, v } = viewBasis(source.rot);
  // View -> model is a half turn about the vertical axis through anchor [0,0,0].
  const flip = ([x, y, z]) => [-x, y, -z];
  const centre = [16 - source.at[0], source.at[1], 16 - source.at[2]];
  const [right, up, back] = partAt;
  return {
    id: source.id,
    c: sub3(centre, [-16 * right, 16 * up, 16 * back]).map(round),
    u: flip(u).map(round),
    v: flip(v).map(round),
    size: [...source.size],
    depth: source.depth,
    mode: source.mode,
    bounce: source.bounce
  };
}

export function corners({ c, u, v, size }, grow = 0) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
    add3(c, add3(scale3(u, a * (size[0] / 2 + grow)), scale3(v, b * (size[1] / 2 + grow)))));
}

/** Does the surface's cover slab touch the block cube (grown by the projectile radius)? */
export function touchesBlock(surface) {
  const { c, u, v, size, depth } = surface;
  const axes = [u, v, cross3(u, v)];
  const half = [size[0] / 2, size[1] / 2, depth];
  const world = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const tests = [...world, ...axes, ...world.flatMap((w) => axes.map((a) => cross3(w, a)))];
  const gap = sub3(c, [8, 8, 8]);
  return tests.every((axis) => {
    if (dot3(axis, axis) < 1e-9) return true;
    const box = axis.reduce((sum, value) => sum + Math.abs(value) * (8 + PART_MARGIN), 0);
    const slab = axes.reduce((sum, a, i) => sum + Math.abs(dot3(a, axis)) * half[i], 0);
    return Math.abs(dot3(gap, axis)) < box + slab - 1e-6;
  });
}

/**
 * Splits a design's surfaces between its parts. A part gets a whole copy of each
 * surface that touches its cube. Throws if a surface touches no part or reaches
 * further outside the blocks than the game can find it.
 */
export function assignSurfaces(value, parts = [{ at: [0, 0, 0] }]) {
  const sources = normalizeSurfaces(value);
  const result = parts.map(() => []);
  // Bounds of all parts in baked pixels, relative to part 0's frame.
  const lows = [0, 1, 2].map((k) => Math.min(...parts.map((p) => 16 * [-p.at[0], p.at[1], p.at[2]][k])));
  const highs = [0, 1, 2].map((k) => Math.max(...parts.map((p) => 16 * [-p.at[0], p.at[1], p.at[2]][k])) + 16);
  sources.forEach((source, n) => {
    let used = false;
    parts.forEach((part, i) => {
      const baked = toBaked(source, part.at);
      if (touchesBlock(baked)) { result[i].push(baked); used = true; }
    });
    if (!used) throw new Error(`Collision surface ${n + 1} does not touch any block of this design. Move it or delete it.`);
    const outside = corners(toBaked(source)).some((p) => p.some((value, k) => value < lows[k] - MAX_OVERHANG - 1e-6 || value > highs[k] + MAX_OVERHANG + 1e-6));
    if (outside) throw new Error(`Collision surface ${n + 1} reaches more than ${MAX_OVERHANG} pixels outside the blocks. Make it smaller or move it.`);
  });
  return result;
}

/** A baked surface as it stands in a placed block: facing state plus Grid Placement shift (in steps). */
export function placeSurface(surface, facing = "north", shift = [0, 0, 0]) {
  const turn = ([x, y, z]) => {
    if (facing === "south") return [-x, y, -z];
    if (facing === "east") return [-z, y, x];
    if (facing === "west") return [z, y, -x];
    if (facing === "up") return [x, -z, y];
    if (facing === "down") return [x, z, -y];
    return [x, y, z];
  };
  const centre = add3(turn(sub3(surface.c, [8, 8, 8])), [8, 8, 8]);
  // The shift is stored in the sculpture's axes; turn it like grid-math rotateXZ.
  const sx = shift[0] * GRID_STEP, sz = shift[2] * GRID_STEP;
  const [x, z] = facing === "south" ? [-sx, -sz] : facing === "east" ? [-sz, sx] : facing === "west" ? [sz, -sx] : [sx, sz];
  return { ...surface, c: add3(centre, [x, shift[1] * GRID_STEP, z]), u: turn(surface.u), v: turn(surface.v) };
}

/** What a surface means for one kind of projectile ("throwable" or "ordinary"). */
export function surfaceRole(surface, kind, parentMode = "solid") {
  const mode = surface.mode === "inherit" ? parentMode : surface.mode;
  const passes = mode === "projectile_pass" || mode === "walk_through";
  if (kind === "throwable") {
    // Bounce ON beats every mode. OFF: throwables follow the mode, on voxels only.
    return { collides: surface.bounce, replacesVoxels: surface.bounce || passes };
  }
  // An explicit Solid surface is a collider of its own; inherit leaves the voxels alone.
  return { collides: surface.mode === "solid", replacesVoxels: passes };
}

/** Where a ray is inside the cover slab of a placed surface: [near, far] or undefined. */
export function coverInterval(start, direction, surface) {
  const { c, u, v, size, depth } = surface;
  if (!(depth > 0)) return undefined;
  const axes = [u, v, cross3(u, v)];
  const half = [size[0] / 2, size[1] / 2, depth];
  const offset = sub3(start, c);
  let near = -Infinity, far = Infinity;
  for (let i = 0; i < 3; i++) {
    const p = dot3(offset, axes[i]), d = dot3(direction, axes[i]);
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > half[i]) return undefined;
      continue;
    }
    const a = (-half[i] - p) / d, b = (half[i] - p) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near < far ? [near, far] : undefined;
}

/**
 * First distance along a ray that is inside [enter, exit] (a voxel box) but not
 * inside any covering slab. undefined when the slabs hide the whole stretch.
 */
export function firstUncovered(enter, exit, intervals) {
  let t = Math.max(enter, 0);
  for (let moved = true; moved;) {
    moved = false;
    for (const [near, far] of intervals) {
      if (near <= t + 1e-9 && far > t + 1e-9) { t = far; moved = true; }
    }
  }
  // A slab ending exactly on a box face hides that face too.
  const hidden = t > Math.max(enter, 0) && t > exit - 1e-6;
  return t <= exit + 1e-9 && !hidden ? t : undefined;
}

/** Ray (zero radius) against a placed finite surface. Distance or undefined. */
export function rayRect(start, direction, surface) {
  const { c, u, v, size } = surface;
  const n = cross3(u, v);
  const speed = dot3(direction, n);
  if (Math.abs(speed) < 1e-9) return undefined;
  const t = dot3(sub3(c, start), n) / speed;
  if (t < 0) return undefined;
  const local = sub3(add3(start, scale3(direction, t)), c);
  return Math.abs(dot3(local, u)) <= size[0] / 2 && Math.abs(dot3(local, v)) <= size[1] / 2 ? t : undefined;
}
