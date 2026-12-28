// ZYD Crossfire - segment casting for thrown objects.
//
// Answers one question: does the straight segment `from -> to` meet a surface,
// and if so, where is it and which way does that surface face?
//
// This is deliberately a separate, additive module. ballistics.js (the hitscan
// resolver behind the working aim) is not touched by it: it is the module the
// user tuned by hand, and it stays exactly as is.
//
// The block half mirrors the resolver's rules so a thrown object obeys the same
// world as a bullet does:
//   - baked NanoBits blocks only stop it where they have real collision boxes,
//     so a throw flies through carved holes and bounces off carved walls;
//   - glass is solid;
//   - liquids and passable plants do not deflect anything.
import { sub, add, scale, normalize, length } from "../util/vec.js";
import { looksNano, readShapeBoxes, cubeEnter, cubeExit } from "./nano_shapes.js";
import { normalFromFace } from "./throw_physics.js";

const MAX_HOPS = 6;
const EPSILON = 0.001;
const AXES = ["x", "y", "z"];

/**
 * Ray against axis-aligned boxes, in the block's local 0..1 space. Returns the
 * entry distance and the outward normal of the face that was struck.
 */
function traceBoxesWithNormal(start, direction, boxes) {
  let best;
  for (const box of boxes) {
    const min = box.min.map((v) => v / 16);
    const max = box.max.map((v) => v / 16);

    let near = -Infinity;
    let far = Infinity;
    let axis = -1;
    let sign = 0;

    for (let i = 0; i < 3; i++) {
      const p = start[AXES[i]];
      const d = direction[AXES[i]];
      if (Math.abs(d) < 1e-9) {
        if (p < min[i] || p > max[i]) {
          near = Infinity; // parallel and outside this slab: no hit
          break;
        }
        continue;
      }
      let t1 = (min[i] - p) / d;
      let t2 = (max[i] - p) / d;
      let faceSign = -1; // entering through the min face
      if (t1 > t2) {
        const swap = t1;
        t1 = t2;
        t2 = swap;
        faceSign = 1; // entering through the max face
      }
      if (t1 > near) {
        near = t1;
        axis = i;
        sign = faceSign;
      }
      if (t2 < far) far = t2;
    }

    if (!Number.isFinite(near) || near > far || far < 0) continue;
    if (best && near >= best.distance) continue;

    let normal;
    if (near < 0) {
      // Already inside the box: push out against the dominant axis of travel.
      let dominant = 0;
      for (let i = 1; i < 3; i++) {
        if (Math.abs(direction[AXES[i]]) > Math.abs(direction[AXES[dominant]])) dominant = i;
      }
      normal = { x: 0, y: 0, z: 0 };
      normal[AXES[dominant]] = direction[AXES[dominant]] > 0 ? -1 : 1;
    } else {
      normal = { x: 0, y: 0, z: 0 };
      normal[AXES[axis]] = sign;
    }

    best = { distance: Math.max(near, 0), normal };
  }
  return best;
}

/**
 * Cast a segment through the world.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{x: number, y: number, z: number}} from
 * @param {{x: number, y: number, z: number}} to
 * @returns {{distance: number, normal: object, face?: string, block?: any, kind: string}|undefined}
 *   undefined when the segment meets nothing
 */
export function castSegment(dimension, from, to) {
  const delta = sub(to, from);
  const total = length(delta);
  if (total < 1e-6) return undefined;
  const direction = scale(delta, 1 / total);

  let cursor = from;
  let spent = 0;
  let remaining = total;

  for (let hop = 0; hop < MAX_HOPS && remaining > EPSILON; hop++) {
    let blockHit;
    try {
      blockHit = dimension.getBlockFromRay(cursor, direction, {
        maxDistance: remaining,
        includeLiquidBlocks: false,
        includePassableBlocks: false,
      });
    } catch {
      return undefined; // unloaded chunk: treat as clear, never crash a throw
    }
    if (!blockHit) return undefined;

    const block = blockHit.block;
    const local = sub(cursor, block.location);
    const boxes = readShapeBoxes(block);

    if (boxes) {
      const shape = traceBoxesWithNormal(local, direction, boxes);
      if (shape) {
        return {
          kind: "nano-solid",
          distance: spent + shape.distance,
          normal: shape.normal,
          face: blockHit.face,
          block,
        };
      }

      // Carved hole: step past this block and keep going.
      const exit = Math.max(cubeExit(local, direction), 0) + EPSILON;
      cursor = add(cursor, scale(direction, exit));
      spent += exit;
      remaining -= exit;
      continue;
    }

    const enter = Math.max(cubeEnter(local, direction), 0);
    return {
      kind: looksNano(block.typeId) ? "nano-unreadable" : "block",
      distance: spent + enter,
      normal: normalFromFace(blockHit.face) ?? normalize({ x: 0, y: 1, z: 0 }),
      face: blockHit.face,
      block,
    };
  }

  return undefined;
}
