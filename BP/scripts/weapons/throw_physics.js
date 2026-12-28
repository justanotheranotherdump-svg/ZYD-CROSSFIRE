// ZYD Crossfire - throwable bounce physics.
//
// Pure math. No @minecraft imports and no world access, so a thrown object can
// be simulated against a fake floor in Node without a game to run it in.
//
// The engine has no rigid-body solver for block contacts: minecraft:projectile
// "bounces off mobs" only (see shouldBounceOnHit), and the JSON should_bounce
// enum is entity-only too. So the bounce is ours: gravity, a segment cast, a
// reflection about the surface normal, and a per-material restitution.
//
// Units are blocks and ticks, the same as the rest of the project. One tick is
// 1/20 s, so a gravity of 0.05 blocks/tick^2 is about 20 blocks/s^2.
import { add, sub, scale, dot, length } from "../util/vec.js";

/** Downward acceleration, blocks per tick squared. */
export const GRAVITY = 0.05;
/** Longest segment we will trust in one substep, in blocks. */
export const MAX_STEP = 0.35;
/** Substep ceiling; more than this a throw is not worth the tick budget. */
export const MAX_SUBSTEPS = 6;
/** Bounces before a throw gives up and is removed. */
export const MAX_BOUNCES = 8;
/** Ticks a throw lives, resting or not. 6 seconds. */
export const LIFETIME_TICKS = 120;
/** How much of the tangential speed survives a bounce. */
export const TANGENT_FRICTION = 0.72;
/** Below this normal speed a surface stops bouncing and starts rolling. */
export const REST_SPEED = 0.06;
/** Per tick damping while rolling on the ground. */
export const ROLL_FRICTION = 0.92;
/** Below this speed a rolling object is considered stopped. */
export const STOP_SPEED = 0.012;
/** Contacts allowed inside one substep (corner, carved voxel corner). */
export const MAX_CONTACTS = 3;
/** Ticks of stillness before the caller may remove the object. */
export const REST_TICKS = 40;
/** Tiny gap pushed between the surface and the object, in blocks. */
export const SURFACE_OFFSET = 0.001;

const ZERO = { x: 0, y: 0, z: 0 };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// --- surfaces ---------------------------------------------------------------

// Order matters: the first match wins, so the soft and the springy surfaces
// have to be tested before the generic stone rule.
const RESTITUTION_RULES = [
  [/honey/, 0.0],
  [/slime_block/, 0.9],
  [/wool|carpet|scaffolding/, 0.15],
  [/sand|gravel|dirt|grass|mud|clay|snow|soul|farmland|podzol|mycelium|moss/, 0.25],
  [/wood|plank|log|stem|bamboo|bookshelf|barrel|crafting/, 0.38],
  [/glass|leaves|ice/, 0.5],
  [/iron|copper|gold|diamond|netherite|anvil|amethyst|chain|bell/, 0.62],
  [/stone|deepslate|cobble|brick|concrete|andesite|diorite|granite|basalt|blackstone|tuff|calcite|obsidian|ore|quartz|terracotta/, 0.55],
];

/** Default bounce for anything the table does not name. */
export const DEFAULT_RESTITUTION = 0.42;

/**
 * How bouncy a block is. Accepts either a type id string or a Block.
 *
 * @param {string|{typeId?: string}|undefined} blockOrId
 * @returns {number} restitution in 0..1
 */
export function restitutionFor(blockOrId) {
  const raw = typeof blockOrId === "string" ? blockOrId : blockOrId?.typeId;
  const id = String(raw ?? "").replace(/^minecraft:/, "");
  for (const [pattern, value] of RESTITUTION_RULES) {
    if (pattern.test(id)) return value;
  }
  return DEFAULT_RESTITUTION;
}

/** Unit normal for a block face name, or undefined for an unknown face. */
export function normalFromFace(face) {
  switch (face) {
    case "up":
      return { x: 0, y: 1, z: 0 };
    case "down":
      return { x: 0, y: -1, z: 0 };
    case "north":
      return { x: 0, y: 0, z: -1 };
    case "south":
      return { x: 0, y: 0, z: 1 };
    case "east":
      return { x: 1, y: 0, z: 0 };
    case "west":
      return { x: -1, y: 0, z: 0 };
    default:
      return undefined;
  }
}

/** Face name closest to a normal, for reporting. */
export function faceFromNormal(normal) {
  if (Math.abs(normal.y) > 0.5) return normal.y > 0 ? "up" : "down";
  if (Math.abs(normal.x) > 0.5) return normal.x > 0 ? "east" : "west";
  return normal.z > 0 ? "south" : "north";
}

// --- motion -----------------------------------------------------------------

/**
 * Mirrors a velocity about a surface normal and loses energy.
 *
 * v' = (v - (v.n)n) * friction - e * (v.n) * n
 *
 * The normal is flipped when the velocity is already moving away from the
 * surface, so a cast that reports the wrong side still produces a sane bounce
 * instead of pulling the object through the wall.
 */
export function reflect(velocity, normal, restitution, friction = TANGENT_FRICTION) {
  let n = normal;
  let vn = dot(velocity, n);
  if (vn > 0) {
    n = scale(n, -1);
    vn = -vn;
  }
  const tangential = sub(velocity, scale(n, vn));
  const bounced = add(scale(tangential, friction), scale(n, -restitution * vn));
  return bounced;
}

/** How many substeps this tick needs so no segment is longer than maxStep. */
export function stepCount(speed, maxStep = MAX_STEP, maxSubsteps = MAX_SUBSTEPS) {
  if (!(speed > 0)) return 1;
  return clamp(Math.ceil(speed / maxStep), 1, maxSubsteps);
}

/**
 * One tick of a thrown object against a `cast` callback.
 *
 * `cast(from, to)` must return `{ distance, normal, block?, face? }` for the
 * first surface the segment meets, or undefined when it meets nothing.
 *
 * @param {{pos: object, vel: object, bounces?: number, resting?: number}} state mutated in place
 * @param {(from: object, to: object) => (object|undefined)} cast
 * @param {{gravity?: number, friction?: number, restitution?: (block: any) => number}} [options]
 * @returns {{bounces: number, lastHit: object|undefined, rested: boolean, expired: boolean}}
 */
export function simulateTick(state, cast, options = {}) {
  const gravity = options.gravity ?? GRAVITY;
  const friction = options.friction ?? TANGENT_FRICTION;
  const restitution = options.restitution ?? ((block) => restitutionFor(block));

  const events = { bounces: 0, lastHit: undefined, rested: false, expired: false };
  state.bounces ??= 0;
  state.resting ??= 0;

  const speed = length(state.vel) + gravity;
  const steps = stepCount(speed);
  const dt = 1 / steps;

  for (let i = 0; i < steps; i++) {
    // Semi-implicit Euler: gravity first, then travel the substep.
    state.vel = { x: state.vel.x, y: state.vel.y - gravity * dt, z: state.vel.z };

    // A substep can contain more than one contact: a throw into a corner, or
    // into a corner of a carved block. Re-spending the leftover time after
    // each bounce is what stops the collision from quietly eating energy.
    let timeLeft = dt;
    for (let contact = 0; contact <= MAX_CONTACTS && timeLeft > 1e-7; contact++) {
      const move = scale(state.vel, timeLeft);
      const segLen = length(move);
      if (segLen < 1e-6) {
        timeLeft = 0;
        break;
      }

      const target = add(state.pos, move);
      const hit = cast(state.pos, target);
      if (!hit || !hit.normal) {
        state.pos = target;
        timeLeft = 0;
        break;
      }

      // Stop on the surface instead of inside it, then reflect.
      const t = clamp(hit.distance / segLen, 0, 1);
      state.pos = add(add(state.pos, scale(move, t)), scale(hit.normal, SURFACE_OFFSET));

      const e = typeof restitution === "function" ? restitution(hit.block) : restitution;
      state.vel = reflect(state.vel, hit.normal, e, friction);
      state.bounces++;
      state.resting = 0;
      events.bounces++;
      events.lastHit = hit;

      // A gentle landing on a floor is rolling, not bouncing.
      if (hit.normal.y > 0.5 && Math.abs(state.vel.y) < REST_SPEED) {
        state.vel = {
          x: state.vel.x * ROLL_FRICTION,
          y: 0,
          z: state.vel.z * ROLL_FRICTION,
        };
        timeLeft = 0;
        break;
      }

      timeLeft -= timeLeft * t;
    }
  }

  // Rolling friction while on the ground, and the rest timer. This must not
  // touch a bounce that is still carrying the object upward.
  const onGround = events.lastHit ? events.lastHit.normal.y > 0.5 : state.resting > 0;
  if (onGround && Math.abs(state.vel.y) < REST_SPEED) {
    const horizontal = { x: state.vel.x * ROLL_FRICTION, y: 0, z: state.vel.z * ROLL_FRICTION };
    state.vel = horizontal;
    if (length(horizontal) < STOP_SPEED) {
      state.vel = { ...ZERO };
      state.resting++;
      if (state.resting >= REST_TICKS) events.rested = true;
    }
  }

  if (state.bounces > MAX_BOUNCES) events.expired = true;
  return events;
}

/** A fresh throw state. */
export function makeThrowState(pos, vel) {
  return { pos: { ...pos }, vel: { ...vel }, bounces: 0, resting: 0 };
}

export { ZERO };
