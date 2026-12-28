// ZYD Crossfire - thrown objects with our own bounce physics.
//
// There is no snowball here and no engine projectile. The body is our own
// entity (zyd:throwable): no gravity, no collision, no AI, nothing that can
// fight us for control of its position. Every tick we integrate the motion,
// cast the segment it wants to travel, and teleport the body to the answer.
// The surface it struck, the restitution and the friction are all ours.
//
// This lives beside fire_control.js and follows the same shape: one shared
// ticker, sessions in a Map keyed by entity id, ticker cleared when the last
// session ends.
import { system, world } from "@minecraft/server";
import { add, scale, normalize, length } from "../util/vec.js";
import { castSegment } from "./segment_cast.js";
import {
  simulateTick,
  makeThrowState,
  faceFromNormal,
  LIFETIME_TICKS,
} from "./throw_physics.js";

export const THROWABLE_ENTITY = "zyd:throwable";
/** Refuse to run more than this many throws at once. */
export const MAX_LIVE = 8;
/** Default launch speed, blocks per tick. 0.95 is about 19 blocks/s. */
export const DEFAULT_SPEED = 0.95;
const MIN_SPEED = 0.1;
const MAX_SPEED = 3.0;
const SPAWN_AHEAD = 0.35;
const IMPACT_PARTICLE = "zyd:los_impact";

const live = new Map();
let ticker;
let tickCount = 0;

const stats = {
  thrown: 0,
  bounces: 0,
  lastFace: undefined,
  lastBlock: undefined,
  removed: 0,
  lastError: undefined,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// --- lifecycle --------------------------------------------------------------

function ensureTicker() {
  if (ticker !== undefined) return;
  ticker = system.runInterval(runTick, 1);
}

function stopTicker() {
  if (ticker === undefined) return;
  system.clearRun(ticker);
  ticker = undefined;
}

function despawn(session) {
  try {
    if (session.entity?.isValid) session.entity.remove();
  } catch {
    // already gone; nothing to do
  }
  stats.removed++;
}

function retire(session, reason) {
  live.delete(session.id);
  despawn(session);
  session.reason = reason;
}

// --- one tick ---------------------------------------------------------------

function impactFeedback(session, hit) {
  const dimension = session.dimension;
  try {
    dimension.spawnParticle(IMPACT_PARTICLE, add(session.state.pos, scale(hit.normal, 0.02)));
  } catch {
    // particles are cosmetic
  }
  try {
    dimension.playSound("dig.stone", session.state.pos, { pitch: 1.4, volume: 0.4 });
  } catch {
    // sound ids differ per version; never let it break a throw
  }
  stats.lastFace = faceFromNormal(hit.normal);
  stats.lastBlock = hit.block?.typeId;
}

function stepSession(session) {
  const events = simulateTick(session.state, session.cast);

  for (let i = 0; i < events.bounces; i++) stats.bounces++;
  if (events.lastHit) impactFeedback(session, events.lastHit);

  try {
    session.entity.teleport(session.state.pos);
  } catch {
    retire(session, "gone");
    return;
  }

  session.age++;
  if (events.rested) retire(session, "rested");
  else if (events.expired) retire(session, "bounced-out");
  else if (session.age > LIFETIME_TICKS) retire(session, "expired");
}

function runTick() {
  tickCount++;
  if (live.size === 0) {
    stopTicker();
    return;
  }

  for (const session of [...live.values()]) {
    if (!session.entity?.isValid) {
      live.delete(session.id);
      continue;
    }
    try {
      stepSession(session);
    } catch (error) {
      stats.lastError = String(error?.message ?? error);
      retire(session, "error");
    }
  }

  // A retire during the loop may have emptied everything.
  if (live.size === 0) stopTicker();
}

// --- public API -------------------------------------------------------------

/**
 * Throw our own object from the player's eyes along their view direction.
 *
 * @param {import("@minecraft/server").Player} player
 * @param {{speed?: number}} [options] speed in blocks per tick
 * @returns {{id: string, state: object}|{error: string}}
 */
export function throwObject(player, options = {}) {
  const speed = clamp(Number(options.speed ?? DEFAULT_SPEED) || DEFAULT_SPEED, MIN_SPEED, MAX_SPEED);
  const direction = normalize(player.getViewDirection());
  const origin = add(player.getHeadLocation(), scale(direction, SPAWN_AHEAD));

  // Oldest throw gives way when the cap is reached.
  if (live.size >= MAX_LIVE) {
    const oldest = [...live.values()].sort((a, b) => a.age - b.age).pop();
    if (oldest) retire(oldest, "evicted");
  }

  let entity;
  try {
    entity = player.dimension.spawnEntity(THROWABLE_ENTITY, origin);
  } catch (error) {
    stats.lastError = String(error?.message ?? error);
    return { error: `could not spawn ${THROWABLE_ENTITY}: ${stats.lastError}` };
  }

  const state = makeThrowState(origin, scale(direction, speed));
  const session = {
    id: entity.id,
    entity,
    dimension: player.dimension,
    throwerId: player.id,
    state,
    age: 0,
    // Bound once so the hot loop allocates nothing extra.
    cast: (from, to) => castSegment(player.dimension, from, to),
  };

  live.set(session.id, session);
  stats.thrown++;
  ensureTicker();
  return { id: session.id, state };
}

/** Stop one throw (by entity id). */
export function stopThrowable(id) {
  const session = live.get(id);
  if (!session) return false;
  retire(session, "stopped");
  if (live.size === 0) stopTicker();
  return true;
}

/** Stop every throw, optionally only in one dimension. */
export function clearThrowables(dimension) {
  for (const session of [...live.values()]) {
    if (dimension && session.dimension.id !== dimension.id) continue;
    retire(session, "cleared");
  }
  if (live.size === 0) stopTicker();
}

/**
 * Remove every throwable entity in the three vanilla dimensions, including ones
 * left behind by a previous session. A throwable has no lifetime of its own, so
 * a reload would otherwise leave bodies standing in the world forever.
 *
 * @returns {number} how many were removed
 */
export function purgeThrowables() {
  let removed = 0;
  for (const id of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
    try {
      for (const entity of world.getDimension(id).getEntities({ type: THROWABLE_ENTITY })) {
        try {
          entity.remove();
        } catch {
          // already gone
        }
        removed++;
      }
    } catch {
      // dimension unavailable / entity type unknown: nothing to purge
    }
  }
  stats.removed += removed;
  return removed;
}

export const activeThrowables = () => live.size;
export const isThrowTicking = () => ticker !== undefined;
export const getThrowableStats = () => ({ ...stats, live: live.size, ticks: tickCount });

/** Where the live throws are, for a debug readout. */
export function describeThrowables(limit = 3) {
  return [...live.values()]
    .sort((a, b) => a.age - b.age)
    .slice(0, limit)
    .map((session) => ({
      id: session.id.slice(0, 6),
      age: session.age,
      bounces: session.state.bounces,
      speed: length(session.state.vel),
      pos: { ...session.state.pos },
    }));
}
