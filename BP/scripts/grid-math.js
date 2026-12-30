// ZYD NanoBits - Grid Placement maths, shared by the Baker and the game.
// Lengths are pixels (1/16 block). No @minecraft/* imports.
export const GRID_STEP = 2;          // pixels per state step
export const GRID_STEPS = [2, 4];    // pixels between positions a block can use
export const GRID_AXES = ["x", "y", "z"];
const TAG = "zyd:grid_";
const ZERO = 8;                      // state value that means "not shifted"

/** Block state name for one axis (unique per block). */
export const gridState = (typeId, axis) => `zyd:${axis}_${typeId.slice("zyd:baked_".length)}`;
export const stateValue = (steps) => steps + ZERO;
export const readShift = (permutation) => GRID_AXES.map(
  (axis) => (permutation.getState(gridState(permutation.type.id, axis)) ?? ZERO) - ZERO);

/** Tag that stores the sculpture's bounds (facing North) and step size. */
export const gridTag = (min, max, step = GRID_STEP) => `${TAG}${[...min, ...max, step].join("_")}`;
export function readGridBox(tags) {
  const tag = tags.find((t) => t.startsWith(TAG));
  if (!tag) return undefined;
  const v = tag.slice(TAG.length).split("_").map(Number);
  return { min: v.slice(0, 3), max: v.slice(3, 6), step: v[6] ?? GRID_STEP };
}

/** Allowed positions [lowest, highest], in steps, for bounds lo..hi on one axis. */
export function shiftRange(lo, hi, axis) {
  // Stay inside the block space...
  let low = Math.ceil(-lo / GRID_STEP);
  let high = Math.floor((16 - hi) / GRID_STEP);
  // ...but wider than half a block may go sideways until its centre is on the edge.
  if (axis !== "y" && hi - lo > 8) {
    const centre = (lo + hi) / 2;
    low = Math.min(low, Math.ceil(-centre / GRID_STEP));
    high = Math.max(high, Math.floor((16 - centre) / GRID_STEP));
  }
  return [low, high];
}

/**
 * The positions a block can actually use, in 2-pixel steps. Coarser step sizes
 * skip positions, but keep "not shifted" and every position that touches a
 * face of the block space, so a sculpture never floats just above the floor.
 */
export function shiftSteps(lo, hi, axis, step = GRID_STEP) {
  const [low, high] = shiftRange(lo, hi, axis);
  const flush = [Math.ceil(-lo / GRID_STEP), Math.floor((16 - hi) / GRID_STEP)];
  const keep = new Set([0, low, high, ...flush].map((steps) => steps || 0));
  const stride = step / GRID_STEP;
  const all = Array.from({ length: high - low + 1 }, (_, n) => low + n);
  return all.filter((steps) => steps % stride === 0 || keep.has(steps));
}

/** Turns a horizontal offset from the sculpture's axes into world axes. */
export function rotateXZ(x, z, facing) {
  if (facing === "south") return [-x, -z];
  if (facing === "east") return [-z, x];
  if (facing === "west") return [z, -x];
  return [x, z];
}

/** Where the bounds end up in the world, relative to the block's low corner. */
export function worldBox(box, shift, facing) {
  const corner = (c) => {
    const [x, z] = rotateXZ(c[0] + shift[0] * GRID_STEP - 8, c[2] + shift[2] * GRID_STEP - 8, facing);
    return [x + 8, c[1] + shift[1] * GRID_STEP, z + 8];
  };
  const a = corner(box.min), b = corner(box.max);
  return { min: a.map((v, i) => Math.min(v, b[i])), max: a.map((v, i) => Math.max(v, b[i])) };
}

// face -> [axis, side of the clicked block the new block is on]
export const FACE_NORMALS = {
  Up: [1, 1], Down: [1, -1], East: [0, 1], West: [0, -1], South: [2, 1], North: [2, -1]
};

/**
 * Steps (in the sculpture's axes) that put it where the player aims.
 * `point` is the crosshair hit, in blocks from the new block's low corner;
 * without it only the clicked face is used.
 */
export function aimShift(box, facing, face, point) {
  const world = worldBox(box, [0, 0, 0], facing);
  const [faceAxis, side] = FACE_NORMALS[face] ?? [1, 1];
  const wanted = [0, 1, 2].map((i) => {
    const lo = world.min[i], hi = world.max[i];
    if (i === faceAxis) { // sit flush against the clicked face
      return side > 0 ? Math.ceil(-lo / GRID_STEP) : Math.floor((16 - hi) / GRID_STEP);
    }
    return point ? (point[i] * 16 - (lo + hi) / 2) / GRID_STEP : 0; // exact; rounded below
  });
  const back = { east: "west", west: "east" }[facing] ?? facing;
  const [x, z] = rotateXZ(wanted[0], wanted[2], back);
  // The nearest position this block has.
  return [x, wanted[1], z].map((steps, i) => shiftSteps(box.min[i], box.max[i], GRID_AXES[i], box.step)
    .reduce((best, next) => (Math.abs(next - steps) < Math.abs(best - steps) ? next : best)) || 0);
}

/** Collision boxes moved by a world offset in pixels and cut to the block space. */
export function shiftBoxes(boxes, offset) {
  return boxes.map(({ min, max }) => ({
    min: min.map((v, i) => Math.max(0, v + offset[i])),
    max: max.map((v, i) => Math.min(16, v + offset[i]))
  })).filter(({ min, max }) => min.every((v, i) => v < max[i]));
}
