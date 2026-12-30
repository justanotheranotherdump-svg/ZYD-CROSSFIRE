// ZYD Crossfire - ZYD NanoBits Directional Collision Surfaces (read only).
//
// DATA CONTRACT (version 1). A baked NanoBits block may carry, inside the
// parameters of its `zyd:projectile_shape` component:
//   data.surfaces = { version: 1, items: [
//     { id, c: [x,y,z], u: [x,y,z], v: [x,y,z], size: [width, height],
//       depth, mode: "inherit"|"solid"|"projectile_pass"|"walk_through",
//       bounce: boolean } ] }
// Lengths are pixels (1/16 block) from the block's low corner with the block
// facing North. u and v are unit vectors along width and height; the normal is
// u x v. `depth` is how far either side of the plane the surface replaces the
// block's cube collision. Every part of a chain that a surface touches carries
// a full copy of it, with the same id.
//
// Nothing here is specific to grenades: surfaceRole() decides per kind.
import { system } from "@minecraft/server";
import { add, sub, scale, dot, length } from "../util/vec.js";
import { looksNano, readShift } from "./nano_shapes.js";

const COMPONENT_ID = "zyd:projectile_shape";
const SURFACE_VERSION = 1;
const GRID_STEP = 2; // pixels per NanoBits Grid Placement step
/** A surface may reach this many blocks from a block that carries it. */
const SEARCH_REACH = 1;

const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const vector = ([x, y, z]) => ({ x, y, z });
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));

// --- geometry (world space, blocks) -----------------------------------------

/** Stored block-local surface -> world space for a block's facing and grid shift. */
export function toWorld(item, location, facing = "north", shift = [0, 0, 0]) {
  // Same turns as NanoBits surface-math.js placeSurface().
  const turn = ([x, y, z]) => {
    if (facing === "south") return [-x, y, -z];
    if (facing === "east") return [-z, y, x];
    if (facing === "west") return [z, y, -x];
    if (facing === "up") return [x, -z, y];
    if (facing === "down") return [x, z, -y];
    return [x, y, z];
  };
  const [cx, cy, cz] = turn(item.c.map((value) => value - 8)).map((value) => value + 8);
  const sx = shift[0] * GRID_STEP, sz = shift[2] * GRID_STEP;
  const [ox, oz] = facing === "south" ? [-sx, -sz] : facing === "east" ? [-sz, sx] : facing === "west" ? [sz, -sx] : [sx, sz];
  const u = vector(turn(item.u)), v = vector(turn(item.v));
  return {
    id: item.id,
    mode: item.mode,
    bounce: item.bounce === true,
    centre: {
      x: location.x + (cx + ox) / 16,
      y: location.y + (cy + shift[1] * GRID_STEP) / 16,
      z: location.z + (cz + oz) / 16,
    },
    u,
    v,
    n: cross(u, v),
    halfU: item.size[0] / 32,
    halfV: item.size[1] / 32,
    depth: (item.depth ?? 0) / 16,
  };
}

/**
 * What a surface means for one kind of projectile. Bedrock NanoBits blocks have
 * no parent behaviour preset yet, so "inherit" means Solid with voxel collision.
 */
export function surfaceRole(surface, kind, parentMode = "solid") {
  const mode = surface.mode === "inherit" ? parentMode : surface.mode;
  const passes = mode === "projectile_pass" || mode === "walk_through";
  if (kind === "throwable") {
    // Thrown objects are physical: only a Bounce surface replaces voxels for them,
    // so Projectile Pass / Walk Through carve holes for bullets only.
    return { collides: surface.bounce, replacesVoxels: surface.bounce };
  }
  return { collides: surface.mode === "solid", replacesVoxels: passes };
}

/** Where a ray is inside the cover slab of a surface: [near, far] or undefined. */
export function coverInterval(start, direction, surface) {
  if (!(surface.depth > 0)) return undefined;
  const offset = sub(start, surface.centre);
  let near = -Infinity;
  let far = Infinity;
  for (const [axis, half] of [[surface.u, surface.halfU], [surface.v, surface.halfV], [surface.n, surface.depth]]) {
    const p = dot(offset, axis);
    const d = dot(direction, axis);
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > half) return undefined;
      continue;
    }
    const a = (-half - p) / d;
    const b = (half - p) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near < far ? [near, far] : undefined;
}

/** First distance in [enter, exit] that no cover slab hides, or undefined. */
export function firstUncovered(enter, exit, intervals) {
  let t = Math.max(enter, 0);
  for (let moved = true; moved;) {
    moved = false;
    for (const [near, far] of intervals) {
      if (near <= t + 1e-9 && far > t + 1e-9) {
        t = far;
        moved = true;
      }
    }
  }
  // A slab ending exactly on a box face hides that face too.
  const hidden = t > Math.max(enter, 0) && t > exit - 1e-6;
  return t <= exit + 1e-9 && !hidden ? t : undefined;
}

/** Nearest point of the finite rectangle to p. */
export function closestPoint(p, surface) {
  const offset = sub(p, surface.centre);
  const a = clamp(dot(offset, surface.u), surface.halfU);
  const b = clamp(dot(offset, surface.v), surface.halfV);
  return add(surface.centre, add(scale(surface.u, a), scale(surface.v, b)));
}

/** First t >= 0 at which a ray is within `radius` of the segment a-b. */
function rayCapsule(origin, direction, a, b, radius) {
  const edge = sub(b, a);
  const size = length(edge);
  if (size < 1e-9) return raySphere(origin, direction, a, radius);
  const axis = scale(edge, 1 / size);
  const w = sub(origin, a);
  const dPerp = sub(direction, scale(axis, dot(direction, axis)));
  const wPerp = sub(w, scale(axis, dot(w, axis)));
  const qa = dot(dPerp, dPerp);
  if (qa < 1e-12) return undefined; // parallel: the end spheres cover it
  const qb = dot(dPerp, wPerp);
  const disc = qb * qb - qa * (dot(wPerp, wPerp) - radius * radius);
  if (disc < 0) return undefined;
  const t = (-qb - Math.sqrt(disc)) / qa;
  const along = dot(w, axis) + t * dot(direction, axis);
  return t >= 0 && along >= 0 && along <= size ? t : undefined;
}

function raySphere(origin, direction, centre, radius) {
  const w = sub(origin, centre);
  const b = dot(w, direction);
  const disc = b * b - (dot(w, w) - radius * radius);
  if (disc < 0) return undefined;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : undefined;
}

/**
 * A sphere of `radius` moving `total` blocks along unit `direction`, against one
 * finite two-sided rectangle: its face, its four edges and its corners. Exact
 * for any speed, so nothing tunnels through.
 * Returns { distance, normal, push } or undefined.
 */
export function sweepSphere(from, direction, total, radius, surface) {
  const start = sub(from, closestPoint(from, surface));
  const gap = length(start);
  const speed = dot(direction, surface.n);
  if (gap < radius - 1e-9) {
    // Already overlapping: only a contact if still moving further in.
    const normal = gap > 1e-6 ? scale(start, 1 / gap) : scale(surface.n, speed > 0 ? -1 : 1);
    return dot(direction, normal) < -1e-9 ? { distance: 0, normal, push: radius - gap + 0.002 } : undefined;
  }

  let best;
  const offer = (t, normal) => {
    if (t === undefined || t < 0 || t > total + 1e-9) return;
    if (dot(direction, normal) >= -1e-9) return; // moving away or along it
    if (!best || t < best.distance) best = { distance: t, normal, push: 0.002 };
  };

  const height = dot(sub(from, surface.centre), surface.n);
  if (height * speed < 0 && Math.abs(height) >= radius - 1e-9) {
    const t = (Math.abs(height) - radius) / Math.abs(speed);
    const offset = sub(add(from, scale(direction, t)), surface.centre);
    if (Math.abs(dot(offset, surface.u)) <= surface.halfU && Math.abs(dot(offset, surface.v)) <= surface.halfV) {
      offer(t, scale(surface.n, Math.sign(height)));
    }
  }

  const corner = (a, b) => add(surface.centre, add(scale(surface.u, a * surface.halfU), scale(surface.v, b * surface.halfV)));
  const points = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  for (let i = 0; i < 4; i++) {
    for (const t of [rayCapsule(from, direction, points[i], points[(i + 1) % 4], radius), raySphere(from, direction, points[i], radius)]) {
      if (t === undefined) continue;
      const centre = add(from, scale(direction, t));
      offer(t, scale(sub(centre, closestPoint(centre, surface)), 1 / radius));
    }
  }
  return best;
}

// --- reading blocks ----------------------------------------------------------

const parsed = new Map(); // component data text -> { state, items }
let cacheTick = -1;
const blockCache = new Map(); // block key -> world surfaces

function readData(text) {
  let entry = parsed.get(text);
  if (!entry) {
    entry = { state: undefined, items: [] };
    try {
      const data = JSON.parse(text);
      entry.state = data.state;
      if (data.surfaces?.version === SURFACE_VERSION) entry.items = data.surfaces.items;
    } catch {
      // unreadable: the block keeps its ordinary collision
    }
    if (parsed.size > 256) parsed.clear();
    parsed.set(text, entry);
  }
  return entry;
}

/** World-space surfaces carried by one block (empty for every other block). */
export function readSurfaces(block) {
  if (!looksNano(block?.typeId)) return [];
  try {
    const text = block.getComponent(COMPONENT_ID)?.customComponentParameters?.params?.data;
    if (typeof text !== "string" || !text.includes('"surfaces"')) return [];
    const { state, items } = readData(text);
    const facing = state ? block.permutation.getState(state) : "north";
    const shift = readShift(block);
    return items.map((item) => toWorld(item, block.location, facing, shift));
  } catch {
    return [];
  }
}

function surfacesAt(dimension, x, y, z) {
  const key = `${dimension.id}:${x},${y},${z}`;
  let found = blockCache.get(key);
  if (!found) {
    try {
      found = readSurfaces(dimension.getBlock({ x, y, z }));
    } catch {
      found = []; // unloaded or outside the world
    }
    blockCache.set(key, found);
  }
  return found;
}

/** Every surface that a body moving from `from` to `to` could touch. */
export function surfacesNear(dimension, from, to, radius) {
  // Blocks are looked at once per tick, however many casts ask.
  if (system.currentTick !== cacheTick) {
    cacheTick = system.currentTick;
    blockCache.clear();
  }
  const reach = radius + SEARCH_REACH;
  const range = (axis) => [Math.floor(Math.min(from[axis], to[axis]) - reach), Math.floor(Math.max(from[axis], to[axis]) + reach)];
  const [x0, x1] = range("x");
  const [y0, y1] = range("y");
  const [z0, z1] = range("z");
  const found = new Map();
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (const surface of surfacesAt(dimension, x, y, z)) {
          const { centre } = surface;
          // The same surface is carried by several chain parts.
          const key = `${surface.id}:${centre.x.toFixed(3)},${centre.y.toFixed(3)},${centre.z.toFixed(3)}`;
          if (!found.has(key)) found.set(key, { ...surface, block: { x, y, z } });
        }
      }
    }
  }
  return [...found.values()];
}
