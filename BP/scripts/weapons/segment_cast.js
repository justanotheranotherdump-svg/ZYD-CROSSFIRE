// ZYD Crossfire - segment casting for thrown objects.
//
// The stable Script API raycast may quantize its legacy range checks. Our
// physics integrator deliberately moves in fractional-block substeps, so a
// raycast whose maxDistance is itself a fraction can miss the next block.
// We therefore query at least one whole block ahead. For ordinary vanilla
// blocks, the exact face plane is reconstructed from the reported Direction
// plus the integer block position; this avoids depending on legacy fractional
// faceLocation distance precision. It does not require beta usePreciseRaycast.
//
// Baked NanoBits blocks are the one exception to ordinary block collision:
// their engine collision is a full cube, while their real shape is a set of
// smaller boxes published by zyd:projectile_shape. We read those boxes and
// pass through only their actual empty spaces.
import { sub, add, scale, normalize, length, dot } from "../util/vec.js";
import { looksNano, readShapeBoxes, passesThrough, cubeEnter, cubeExit } from "./nano_shapes.js";
import { normalFromFace } from "./throw_physics.js";
import { distanceFromBlockFace } from "./block_face.js";
import {
  readSurfaces,
  surfacesNear,
  surfaceRole,
  coverInterval,
  firstUncovered,
  sweepSphere,
} from "./nano_surfaces.js";

const MAX_HOPS = 24;
const EPSILON = 0.001;
const AXES = ["x", "y", "z"];

// `covers` are ray intervals where a Directional Collision Surface replaces the
// boxes; a box is only hit where the ray is inside it and outside all of them.
function traceBoxesWithNormal(start, direction, boxes, covers = []) {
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
          near = Infinity;
          break;
        }
        continue;
      }
      let t1 = (min[i] - p) / d;
      let t2 = (max[i] - p) / d;
      let faceSign = -1;
      if (t1 > t2) {
        const swap = t1;
        t1 = t2;
        t2 = swap;
        faceSign = 1;
      }
      if (t1 > near) {
        near = t1;
        axis = i;
        sign = faceSign;
      }
      if (t2 < far) far = t2;
    }

    if (!Number.isFinite(near) || near > far || far < 0) continue;
    const entry = covers.length ? firstUncovered(near, far, covers) : Math.max(near, 0);
    if (entry === undefined) continue;
    if (best && entry >= best.distance) continue;

    let normal;
    if (near < 0 || entry > near + 1e-9) {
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

    best = { distance: entry, normal };
  }
  return best;
}

function finiteVector(value) {
  return value && Number.isFinite(value.x) && Number.isFinite(value.y) && Number.isFinite(value.z);
}

/**
 * Cast one parallel ray through the requested segment. The API query is given
 * a whole-block look-ahead; the actual fractional hit distance is reconstructed
 * from BlockRaycastHit.faceLocation and checked against the requested segment.
 */
function castOne(dimension, from, direction, total, kind, passRoll) {
  let cursor = from;
  let spent = 0;
  let remaining = total;

  for (let hop = 0; hop < MAX_HOPS && remaining > EPSILON; hop++) {
    let blockHit;
    try {
      // maxDistance is intentionally rounded UP to a whole block. A short
      // 0.1-0.3 block substep must still let the engine search for its first hit.
      const queryDistance = Math.max(1, Math.ceil(remaining + EPSILON));
      blockHit = dimension.getBlockFromRay(cursor, direction, {
        maxDistance: queryDistance,
        includeLiquidBlocks: false,
        includePassableBlocks: false,
      });
    } catch {
      // Fail closed: an unavailable raycast must never be interpreted as a
      // clear segment, otherwise the throwable can silently pass through walls.
      return {
        kind: "raycast-error",
        distance: spent,
        normal: scale(direction, -1),
        block: undefined,
      };
    }

    if (!blockHit) return undefined;

    const block = blockHit.block;
    if (!block) return undefined;
    const local = sub(cursor, block.location);
    let boxes = readShapeBoxes(block);
    // A thrown object that rolled a pass ignores this block's voxels.
    if (boxes && passRoll !== undefined && passesThrough(block, passRoll)) boxes = [];

    if (boxes) {
      const covers = kind
        ? readSurfaces(block)
          .filter((surface) => surfaceRole(surface, kind).replacesVoxels)
          .map((surface) => coverInterval(cursor, direction, surface))
          .filter(Boolean)
        : [];
      const shape = traceBoxesWithNormal(local, direction, boxes, covers);
      if (shape) {
        const distance = spent + shape.distance;
        if (distance > total + EPSILON) return undefined;
        return {
          kind: "nano-solid",
          distance: Math.max(0, distance),
          normal: shape.normal,
          face: blockHit.face,
          block,
        };
      }

      // The ray crossed the NanoBits block's empty space. Step just beyond its
      // cube and continue looking for a later block on the same segment.
      const exit = Math.max(cubeExit(local, direction), 0);
      const advance = exit + EPSILON;
      if (!Number.isFinite(advance) || advance <= EPSILON || advance >= remaining) return undefined;
      cursor = add(cursor, scale(direction, advance));
      spent += advance;
      remaining -= advance;
      continue;
    }

    // Vanilla blocks use the face plane for an exact fractional distance.
    // The stable raycast may quantize its legacy distance/faceLocation result;
    // a full cube's face plane is known from block.location and blockHit.face.
    // Interior faceLocation coordinates are retained for partial vanilla
    // shapes (for example, the top of a slab at local Y=0.5).
    const faceHit = distanceFromBlockFace(blockHit, cursor, direction);
    let hitDistance = faceHit?.distance;
    let hitNormal = faceHit?.normal;

    // Defensive fallback for older runtimes or unusual collision geometry.
    if (!Number.isFinite(hitDistance) || hitDistance < -EPSILON) {
      if (finiteVector(blockHit.faceLocation)) {
        const worldHit = add(block.location, blockHit.faceLocation);
        hitDistance = dot(sub(worldHit, cursor), direction);
      }
      if (!Number.isFinite(hitDistance) || hitDistance < -EPSILON) {
        hitDistance = Math.max(0, cubeEnter(local, direction));
      }
    }
    if (!hitNormal) {
      hitNormal = normalFromFace(blockHit.face) ?? normalize({ x: 0, y: 1, z: 0 });
    }

    const distance = spent + hitDistance;
    if (distance < -EPSILON || distance > total + EPSILON) return undefined;

    return {
      kind: looksNano(block.typeId) ? "nano-unreadable" : "block",
      distance: Math.max(0, distance),
      normal: hitNormal,
      face: blockHit.face,
      block,
    };
  }

  return undefined;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function sweepOffsets(direction, radius) {
  if (!(radius > 0)) return [{ x: 0, y: 0, z: 0 }];

  const reference = Math.abs(direction.y) < 0.9
    ? { x: 0, y: 1, z: 0 }
    : { x: 1, y: 0, z: 0 };
  const side = normalize(cross(direction, reference));
  const up = normalize(cross(side, direction));
  return [
    { x: 0, y: 0, z: 0 },
    scale(side, radius),
    scale(side, -radius),
    scale(up, radius),
    scale(up, -radius),
  ];
}

/**
 * Cast a swept segment. A small five-ray cross-section approximates the
 * throwable's 0.25-block collision body rather than testing only its centre.
 *
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{x:number,y:number,z:number}} from
 * @param {{x:number,y:number,z:number}} to
 * @param {{radius?:number, projectile?:"throwable", passRoll?:number}} [options] `passRoll`
 *   (0..1) lets the object go through Projectile Pass blocks. `projectile`
 *   turns on NanoBits Directional Collision Surfaces; without it they are ignored.
 */
export function castSegment(dimension, from, to, options = {}) {
  const delta = sub(to, from);
  const total = length(delta);
  if (total < 1e-6) return undefined;

  const direction = scale(delta, 1 / total);
  const radius = Math.max(0, Math.min(Number(options.radius ?? 0), 0.25));
  const offsets = sweepOffsets(direction, radius);
  const kind = options.projectile;
  let best;

  for (const offset of offsets) {
    const rayOrigin = add(from, offset);
    const isCentre = offset === offsets[0];
    // The centre ray looks past the end of the segment, because the body's
    // surface reaches a wall or floor before its centre does.
    const reach = isCentre ? total + radius * 4 : total;
    const hit = castOne(dimension, rayOrigin, direction, reach, kind, options.passRoll);
    if (!hit) continue;

    // A cast failure is not a clear path. Return it immediately so the caller
    // can retire the throw rather than letting it travel through an unchecked
    // segment.
    if (hit.kind === "raycast-error") return hit;

    // The hit distance belongs to this parallel offset ray. Translate that
    // contact into a safe centre position for the grenade. If the offset was
    // toward the surface, the centre is already farther out; if it was away
    // from the surface, push the centre farther out to preserve the radius.
    hit.surfacePush = Math.max(
      EPSILON,
      radius + dot(offset, hit.normal) + 0.002
    );

    if (isCentre && radius > 0) {
      // Move the contact back to where a body of this radius first touches.
      const incidence = Math.max(1e-6, -dot(direction, hit.normal));
      const centreDistance = hit.distance;
      const contact = centreDistance - radius / incidence;
      if (contact > total + EPSILON) continue;
      hit.distance = Math.max(0, contact);
      hit.surfacePush = contact >= 0
        ? 0.002
        : Math.max(EPSILON, radius - centreDistance * incidence + 0.002);
    }

    if (!best || hit.distance < best.distance) best = hit;
  }

  if (!kind) return best;

  // Surfaces are swept as a true sphere against the finite rectangle. At the
  // same distance the surface wins over whatever else is there.
  for (const surface of surfacesNear(dimension, from, to, radius)) {
    if (!surfaceRole(surface, kind).collides) continue;
    const hit = sweepSphere(from, direction, total, radius, surface);
    if (!hit || (best && hit.distance > best.distance + (best.surface ? 0 : 0.002))) continue;
    let block;
    try {
      block = dimension.getBlock(surface.block); // decides how bouncy it is
    } catch {
      block = undefined;
    }
    best = {
      kind: "nano-surface",
      surface: true,
      surfaceId: surface.id,
      distance: hit.distance,
      normal: hit.normal,
      surfacePush: hit.push,
      block,
    };
  }

  return best;
}
