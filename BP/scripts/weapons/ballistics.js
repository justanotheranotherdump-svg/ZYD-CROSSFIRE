// ZYD Crossfire - the shot resolver.
//
// One call answers the whole question: where does this shot stop, what does it
// hit, and did it pass through the carved holes of a NanoBits baked block?
//
// Nothing here applies damage. The debug tool calls this to *inspect* a shot;
// the real weapon will call the same function and then apply the result.
import { add, scale, normalize, sub, dot } from "../util/vec.js";
import {
  looksNano,
  readShapeBoxes,
  passesThrough,
  traceBoxes,
  cubeEnter,
  cubeExit,
} from "./nano_shapes.js";
import {
  readSurfaces,
  surfaceRole,
  coverInterval,
  firstUncovered,
} from "./nano_surfaces.js";

const MAX_HOPS = 24; // baked blocks one shot can cross
const EPSILON = 0.001;
// getHeadLocation() came out this far under the crosshair (measured in game
// while standing), so the shot starts this much higher.
const EYE_RAISE = 0.1;

/**
 * Resolves a hitscan shot for a player.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {number} range maximum distance in blocks
 * @param {object} [options] `penetration` is how many Projectile Pass blocks
 *   the bullet may punch through (99 = any number). Holes are always free.
 * @returns {object} { origin, direction, solidDistance, hit, nano, entity, hops, timing }
 */
export function resolveShot(player, range = 100, aim, { projectile = true, penetration = Infinity } = {}) {
  // One Projectile Pass roll per shot. 1 never passes (melee). 0 passes every
  // Projectile Pass block, which is what an unlimited gun (sniper) does.
  const passRoll = !projectile ? 1 : penetration >= 99 && penetration !== Infinity ? 0 : Math.random();
  const limit = penetration >= 99 ? Infinity : penetration;
  const pierced = []; // blocks the bullet punched through: { distance, block, face }
  const startedAt = Date.now();
  const dimension = player.dimension;
  const origin = add(player.getHeadLocation(), { x: 0, y: EYE_RAISE, z: 0 });
  const direction = normalize(aim ?? player.getViewDirection());

  // --- blocks --------------------------------------------------------------
  const blockPhaseStart = Date.now();
  let cursor = origin;
  let spent = 0; // distance already consumed by passed-through blocks
  let remaining = range;
  let solidDistance = range;
  let hit = { kind: "range" };
  let nano;
  let hops = 0;
  let settled = false; // true once the loop reached a real answer

  try {
    for (let i = 0; i < MAX_HOPS && remaining > 0; i++) {
      hops = i + 1;

      let blockHit;
      try {
        blockHit = dimension.getBlockFromRay(cursor, direction, {
          maxDistance: remaining,
          includeLiquidBlocks: false,
          includePassableBlocks: false,
        });
      } catch (error) {
        // Unloaded chunks and similar engine errors must not crash a shot.
        hit = { kind: "error", error: error?.name ?? String(error) };
        solidDistance = spent;
        settled = true;
        break;
      }

      if (!blockHit) {
        solidDistance = spent + remaining;
        hit = { kind: "range" };
        settled = true;
        break;
      }

      const block = blockHit.block;
      const local = sub(cursor, block.location);
      const enterDistance = Math.max(cubeEnter(local, direction), 0);
      const exitDistance = Math.max(cubeExit(local, direction), enterDistance + EPSILON);
      // Ask every block: baked NanoBits identifiers are generated per sculpture,
      // so the shape component is the only dependable marker.
      const boxes = readShapeBoxes(block);

      if (boxes) {
        const surfaces = readSurfaces(block);
        const solid = passesThrough(block, passRoll) ? [] : boxes;
        let near = surfaces.length
          ? traceSculpture(cursor, local, direction, solid, surfaces)
          : traceBoxes(local, direction, solid);
        // Would it have hit material here? Then going on means punching through.
        // Walk Through blocks (only they pass at roll 1) are free for every gun.
        const material = traceBoxes(local, direction, boxes);
        const punched = material !== undefined && (near === undefined || near > material + EPSILON) &&
          !passesThrough(block, 1);
        if (punched) {
          if (pierced.length < limit) pierced.push({ distance: spent + material, block, face: blockHit.face });
          else near = material; // no power left: it stops here
        }
        if (near !== undefined) {
          solidDistance = spent + near;
          hit = { kind: "nano-solid", block, face: blockHit.face, boxes: boxes.length };
          settled = true;
          break;
        }

        // The ray went through empty cells: continue from the far side.
        nano ??= { passedBlocks: 0, boxesProbed: 0, lastBlock: undefined, lastExit: undefined };
        nano.passedBlocks++;
        nano.boxesProbed += boxes.length;
        nano.lastBlock = block;

        const advance = exitDistance + EPSILON;
        cursor = add(cursor, scale(direction, advance));
        spent += advance;
        remaining -= advance;
        nano.lastExit = { ...cursor };
        continue;
      }

      solidDistance = spent + enterDistance;
      hit = {
        kind: looksNano(block.typeId) ? "nano-unreadable" : "block",
        block,
        face: blockHit.face,
        faceLocation: blockHit.faceLocation,
      };
      settled = true;
      break;
    }
  } catch (error) {
    // Reading a block in a chunk that is not loaded throws.
    hit = { kind: "error", error: error?.name ?? String(error) };
    solidDistance = spent;
    settled = true;
  }

  // The hop cap was reached while still passing through baked blocks. Stop the
  // shot at the last exit rather than reporting it as clear.
  if (!settled) {
    hit = { kind: "hop-cap" };
    solidDistance = spent;
  }
  const blockMs = Date.now() - blockPhaseStart;

  // --- entities ------------------------------------------------------------
  const entityPhaseStart = Date.now();
  let entity;
  try {
    const hits = dimension.getEntitiesFromRay(origin, direction, {
      maxDistance: Math.max(solidDistance, 0),
      ignoreBlockCollision: true,
    });
    for (const candidate of hits) {
      if (!candidate?.entity?.isValid) continue;
      if (candidate.entity.id === player.id) continue; // never hit yourself
      if (!entity || candidate.distance < entity.distance) {
        entity = { entity: candidate.entity, distance: candidate.distance };
      }
    }
  } catch {
    // Same unloaded-chunk tolerance as above; entity lookup is optional.
  }
  const entityMs = Date.now() - entityPhaseStart;

  return {
    origin,
    direction,
    range,
    solidDistance,
    hit,
    nano,
    pierced,
    entity,
    hops,
    timing: { blockMs, entityMs, totalMs: Date.now() - startedAt },
  };
}

/**
 * A shot at a baked block with Directional Collision Surfaces: pass surfaces
 * hide the boxes they cover, a Solid surface stops the bullet itself.
 */
function traceSculpture(cursor, local, direction, boxes, surfaces) {
  const covers = surfaces
    .filter((surface) => surfaceRole(surface, "ordinary").replacesVoxels)
    .map((surface) => coverInterval(cursor, direction, surface))
    .filter(Boolean);
  let best;
  const offer = (t) => {
    if (t !== undefined) best = Math.min(best ?? Infinity, t);
  };
  for (const box of boxes) {
    const enter = traceBoxes(local, direction, [box]);
    if (enter === undefined) continue;
    // Far side of this one box, to know how much of it the covers can hide.
    const exit = Math.min(...["x", "y", "z"].map((axis, i) =>
      Math.abs(direction[axis]) < 1e-9
        ? Infinity
        : ((direction[axis] > 0 ? box.max[i] : box.min[i]) / 16 - local[axis]) / direction[axis]));
    offer(firstUncovered(enter, exit, covers));
  }
  for (const surface of surfaces) {
    if (!surfaceRole(surface, "ordinary").collides) continue;
    const speed = dot(direction, surface.n);
    if (Math.abs(speed) < 1e-9) continue;
    const t = dot(sub(surface.centre, cursor), surface.n) / speed;
    if (t < 0) continue;
    const offset = sub(add(cursor, scale(direction, t)), surface.centre);
    if (Math.abs(dot(offset, surface.u)) <= surface.halfU && Math.abs(dot(offset, surface.v)) <= surface.halfV) offer(t);
  }
  return best;
}

/** Short human verdict for a resolved shot. */
export function verdictOf(result) {
  switch (result.hit.kind) {
    case "range":
      return "CLEAR - nothing solid in range";
    case "block":
      return "BLOCKED by a solid block";
    case "nano-solid":
      return "BLOCKED by a NanoBits cell";
    case "hop-cap":
      return "BLOCKED - too many baked blocks in a row";
    case "nano-unreadable":
      return "BLOCKED - NanoBits shapes unreadable";
    case "error":
      return `ERROR - ${result.hit.error}`;
    default:
      return "UNKNOWN";
  }
}

/** True when the shot travelled through carved NanoBits space. */
export const passedThroughNano = (result) => (result.nano?.passedBlocks ?? 0) > 0;
