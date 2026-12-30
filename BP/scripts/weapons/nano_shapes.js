// ZYD Crossfire - reads ZYD NanoBits baked-block collision shapes.
//
// Why this exists: a baked NanoBits block renders one sculpture inside a single
// block, but the game still collides (and therefore raycasts) against one full
// cube. A shotgun blast aimed at a carved hole would stop on thin air.
//
// NanoBits already publishes the real cell boxes through a script custom block
// component called `zyd:projectile_shape`; its parameters carry
// { state, shapes } where `shapes` holds one box list per facing. This module
// only READS that data - it never modifies the NanoBits pack.
//
// The slab maths below mirrors NanoBits' own projectile-math.js so both packs
// agree on where a box is. Box coordinates are in pixels (1/16 of a block).
import { system } from "@minecraft/server";

const COMPONENT_ID = "zyd:projectile_shape";
const GRID_STEP = 2; // pixels per block-state step (same as NanoBits grid-math)
const SHIFT_ZERO = 8; // state value that means "not shifted"
const AXES = ["x", "y", "z"];
// Short TTL: a sculpture edit invalidates cached boxes, so keep the window small
// (2 seconds) while still removing the JSON parse cost from repeated shots.
const CACHE_TTL_TICKS = 40;

/**
 * Human hint only - NanoBits bakes blocks with generated identifiers such as
 * `zyd:baked_dc_thin_windowus_p3`, so detection never relies on this. The
 * presence of the shape component is what marks a block as shape-aware.
 */
export const looksNano = (typeId) =>
  typeof typeId === "string" &&
  (typeId.startsWith("zyd:baked") || typeId.includes("chiseled_block"));

const cache = new Map(); // block key -> { boxes, tick }
const cacheStats = { hits: 0, misses: 0 };

export const getNanoCacheStats = () => ({ ...cacheStats });

/** Block state name NanoBits uses to store one axis of the grid shift. */
const shiftStateName = (typeId, axis) =>
  `zyd:${axis}_${typeId.slice("zyd:baked_".length)}`;

/** Reads the block's grid shift in state steps; 0,0,0 when absent. */
export function readShift(block) {
  return AXES.map((axis) => {
    try {
      const value = block.permutation.getState(shiftStateName(block.typeId, axis));
      return (typeof value === "number" ? value : SHIFT_ZERO) - SHIFT_ZERO;
    } catch {
      return 0;
    }
  });
}

/** Horizontal offset from sculpture axes to world axes (NanoBits grid-math). */
function rotateXZ(x, z, facing) {
  if (facing === "south") return [-x, -z];
  if (facing === "east") return [-z, x];
  if (facing === "west") return [z, -x];
  return [x, z];
}

/** Moves boxes by a pixel offset and clips them to the block volume. */
function shiftBoxes(boxes, offset) {
  return boxes
    .map(({ min, max }) => ({
      min: min.map((v, i) => Math.max(0, v + offset[i])),
      max: max.map((v, i) => Math.min(16, v + offset[i])),
    }))
    .filter(({ min, max }) => min.every((v, i) => v < max[i]));
}

/**
 * The real collision boxes of a baked block, in pixels, or undefined when the
 * block carries no shape component (every ordinary block) or the cross-pack
 * read failed. This is also the detection step: baked block identifiers are
 * generated per sculpture, so the component is the only stable marker.
 * Results are cached per block position for a few seconds.
 */
export function readShapeBoxes(block) {
  // The type is part of the key: if a block is replaced at the same position,
  // the cached boxes must not survive it.
  const key = `${block.dimension.id}:${block.location.x},${block.location.y},${block.location.z}:${block.typeId}`;
  const tick = system.currentTick;
  const cached = cache.get(key);
  if (cached && tick - cached.tick < CACHE_TTL_TICKS) {
    cacheStats.hits++;
    return cached.boxes;
  }

  cacheStats.misses++;
  let boxes;
  try {
    // Cross-pack read: NanoBits registers this component, we only consume it.
    const params = block.getComponent(COMPONENT_ID)?.customComponentParameters?.params;
    const data = params?.data;
    if (typeof data === "string" && data.length > 0) {
      const parsed = JSON.parse(data);
      const { state, shapes } = parsed ?? {};
      const facing = state ? block.permutation.getState(state) : "north";
      const set = shapes?.[facing];
      if (Array.isArray(set) && set.length > 0) {
        const shift = readShift(block);
        if (shift.every((steps) => steps === 0)) {
          boxes = set;
        } else {
          const [shiftX, shiftZ] = rotateXZ(
            shift[0] * GRID_STEP,
            shift[2] * GRID_STEP,
            facing
          );
          boxes = shiftBoxes(set, [shiftX, shift[1] * GRID_STEP, shiftZ]);
        }
      }
    }
  } catch {
    boxes = undefined; // unreadable block/component: behave as a solid block
  }

  if (boxes && boxes.length > 0) cache.set(key, { boxes, tick });
  else cache.delete(key);
  return boxes;
}

/**
 * Block Behavior "Projectile Pass" (NanoBits): does a projectile with this
 * roll (0..1, one per projectile) go through the block's voxels? Players are
 * not affected, and holes always let projectiles through.
 */
export function passesThrough(block, roll) {
  try {
    const data = block?.getComponent(COMPONENT_ID)?.customComponentParameters?.params?.data;
    if (!data?.includes('"behavior"')) return false;
    const { behavior, passChance } = JSON.parse(data);
    if (behavior === "walk_through") return true;
    return behavior === "projectile_pass" && roll * 100 < passChance;
  } catch {
    return false; // unreadable: behave as a solid block
  }
}

// --- ray against boxes, in block-local units (0..1) -------------------------

function slab(start, direction, min, max) {
  let near = -Infinity;
  let far = Infinity;
  for (let i = 0; i < 3; i++) {
    const p = start[AXES[i]];
    const d = direction[AXES[i]];
    if (Math.abs(d) < 1e-9) {
      if (p < min[i] || p > max[i]) return undefined;
      continue;
    }
    const a = (min[i] - p) / d;
    const b = (max[i] - p) / d;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far && far >= 0 ? { near, far } : undefined;
}

/** Distance to the first box hit by the ray, or undefined if it misses them. */
export function traceBoxes(start, direction, boxes) {
  let best;
  for (const box of boxes) {
    const hit = slab(
      start,
      direction,
      box.min.map((v) => v / 16),
      box.max.map((v) => v / 16)
    );
    if (hit) best = Math.min(best ?? Infinity, Math.max(hit.near, 0));
  }
  return best;
}

/** Distance at which the ray enters the block cube. */
export const cubeEnter = (start, direction) =>
  slab(start, direction, [0, 0, 0], [1, 1, 1])?.near ?? 0;

/** Distance at which the ray leaves the block cube. */
export const cubeExit = (start, direction) =>
  slab(start, direction, [0, 0, 0], [1, 1, 1])?.far ?? 0;
