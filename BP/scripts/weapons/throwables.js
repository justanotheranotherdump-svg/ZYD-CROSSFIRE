// ZYD Crossfire - thrown objects with script-controlled bounce physics.
//
// The entity intentionally has no engine gravity or block collision. We own
// the simulation: gravity, swept block casts, restitution, tangential friction,
// rolling and lifetime. The collision casts use fractional hit positions and a
// small cross-section sweep so the grenade cannot simply slip through a wall.
import { areaDamage } from "./damage.js";
import { playThrowable } from "../feedback/sounds.js";
import { system, world } from "@minecraft/server";
import { add, scale, normalize, length, distance } from "../util/vec.js";
import { castSegment } from "./segment_cast.js";
import { drawBlastIndicator } from "../feedback/blast_indicator.js";
import { flash, stun, startSmoke, startFire, clearSmokes } from "../feedback/throwable_effects.js";
import { THROWABLES } from "./throwable_config.js";
import {
  simulateTick,
  makeThrowState,
  faceFromNormal,
} from "./throw_physics.js";

export const THROWABLE_ENTITY = "zyd:throwable";
export const MAX_LIVE = 8;
export const DEFAULT_SPEED = 1.2;
export const PROJECTILE_RADIUS = 0.125;
/** Ticks to hold back impact effects, so they match the smoothed model. */
const FEEDBACK_DELAY_TICKS = 2;
const RESTING_PROPERTY = "zyd:resting";
const MIN_SPEED = 0.1;
const MAX_SPEED = 3.0;
const SPAWN_AHEAD = 0.35;
const SPAWN_CLEARANCE = 0.035;
const SURFACE_OFFSET = 0.002;
const IMPACT_PARTICLE = "zyd:los_impact";
const DETONATE_SURFACE_PARTICLE = "zyd:detonate_yellow";
const DETONATE_AIR_PARTICLE = "zyd:detonate_red";
/** A surface this close below the grenade counts as detonating on it. */
const SURFACE_CHECK_DISTANCE = 0.25;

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
const safeSpeed = (value) => clamp(Number.isFinite(Number(value)) ? Number(value) : DEFAULT_SPEED, MIN_SPEED, MAX_SPEED);

let throwSpeed = DEFAULT_SPEED;
export const getThrowSpeed = () => throwSpeed;
/** Speed used by new throws and by the preview. Resets when scripts reload. */
export function setThrowSpeed(value) {
  throwSpeed = safeSpeed(value);
  for (const config of Object.values(THROWABLES)) config.speed = throwSpeed;
  return throwSpeed;
}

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
    // already gone
  }
  stats.removed++;
}

function retire(session, reason) {
  live.delete(session.id);
  session.onEnd?.();
  despawn(session);
  session.reason = reason;
}

/** Compute a launch point that leaves the grenade outside a nearby wall. */
function getLaunch(player, speed = DEFAULT_SPEED, passRoll) {
  if (!player?.isValid) return { error: "player is not valid" };

  let direction;
  let head;
  try {
    direction = normalize(player.getViewDirection());
    head = player.getHeadLocation();
  } catch (error) {
    return { error: `could not read player aim: ${String(error?.message ?? error)}` };
  }

  if (length(direction) < 1e-6) return { error: "player aim direction is invalid" };

  const candidate = add(head, scale(direction, SPAWN_AHEAD));
  const obstruction = castSegment(player.dimension, head, candidate, { radius: PROJECTILE_RADIUS, projectile: "throwable", passRoll });
  let origin = candidate;

  if (obstruction) {
    const safeDistance = obstruction.distance - SPAWN_CLEARANCE;
    if (safeDistance <= 0.025) {
      return { error: "not enough room to throw; move away from the wall" };
    }
    origin = add(head, scale(direction, Math.min(SPAWN_AHEAD, safeDistance)));
  }

  return { origin, direction, velocity: scale(direction, safeSpeed(speed)) };
}

function impactFeedback(session, hit) {
  const dimension = session.dimension;
  const centre = { ...(session.contact ?? session.state.pos) };
  const surface = add(centre, scale(hit.normal, 0.02 - PROJECTILE_RADIUS));
  stats.lastFace = faceFromNormal(hit.normal);
  stats.lastBlock = hit.block?.typeId ?? hit.kind;

  system.runTimeout(() => {
    try {
      dimension.spawnParticle(IMPACT_PARTICLE, surface);
    } catch {
      // cosmetic only
    }
    try {
      dimension.playSound("dig.stone", surface, { pitch: 1.4, volume: 0.4 });
    } catch {
      // cosmetic only
    }
  }, FEEDBACK_DELAY_TICKS);
}

/** Show each thrower the time left on their grenade closest to disappearing. */
function showCountdowns() {
  const soonest = new Map();
  for (const session of live.values()) {
    const current = soonest.get(session.throwerId);
    if (!current || session.age > current.age) soonest.set(session.throwerId, session);
  }
  for (const session of soonest.values()) {
    const seconds = Math.max(0, (session.fuse - session.age) / 20);
    const color = seconds <= 1.5 ? "§c" : "§e";
    try {
      if (session.owner?.isValid) {
        const info = session.debug ? ` §7| bounces §f${session.state.bounces} §7| speed §f${length(session.state.vel).toFixed(2)}` : "";
        session.owner.onScreenDisplay.setActionBar(`${color}${session.label} ${seconds.toFixed(1)}s${info}`);
      }
    } catch {
      // A disconnected thrower must not interrupt the physics tick.
    }
  }
}

/** Short line after every debug throw; full report if you sneaked on release. */
function report(session, position) {
  const owner = session.owner;
  if (!owner?.isValid) return;
  const at = (p) => (p ? [p.x, p.y, p.z].map((v) => v.toFixed(1)).join(", ") : "-");
  const from = distance(owner.location, position).toFixed(1);
  const block = stats.lastBlock ?? "-";
  owner.onScreenDisplay.setActionBar(
    `§bThrow §f${from}b §7| §f${(session.age / 20).toFixed(1)}s §7| bounces §f${session.state.bounces} §7| §b${block}`
  );
  if (!session.fullReport) return;
  owner.sendMessage(
    [
      "§b---- ZYD LOS THROW DEBUG ----",
      `§7eye       §f${at(session.launch.origin)}`,
      `§7dir       §f${at(session.launch.direction)}`,
      `§7speed     §f${session.launch.speed.toFixed(2)} blocks/tick`,
      `§7time      §f${(session.age / 20).toFixed(1)}s (fuse ${(session.fuse / 20).toFixed(1)}s)`,
      `§7bounces   §f${session.state.bounces}`,
      `§7last face §f${stats.lastFace ?? "-"}`,
      `§7block     §f${block}`,
      `§7stop      §f${at(position)} (${from} blocks from you)`,
    ].join("\n")
  );
}

/** How far the throw went, measured flat from where it left your hand. */
function reportDistance(session, position) {
  const owner = session.owner;
  if (!owner?.isValid) return;
  const from = session.launch.origin;
  const far = Math.hypot(position.x - from.x, position.z - from.z);
  const height = position.y - from.y;
  const text =
    `§bThrow distance §f${far.toFixed(1)}m §7| height §f${height >= 0 ? "+" : ""}${height.toFixed(1)}m` +
    ` §7| time §f${(session.age / 20).toFixed(1)}s §7| bounces §f${session.state.bounces}`;
  owner.onScreenDisplay.setActionBar(text);
  owner.sendMessage(text);
}

function runEffects(type, dimension, position, onSurface, owner) {
  system.runTimeout(() => {
    try {
      const effect = THROWABLES[type].effect;
      if (effect === "flash") {
        playThrowable("flash", dimension, position);
        flash(dimension, position, owner);
      } else if (effect === "stun") {
        const config = THROWABLES[type];
        playThrowable("stun", dimension, position);
        drawBlastIndicator(type, dimension, position, {
          holdSeconds: 1,
          fadeSeconds: 1,
          rings: [{ radius: config.radius, transparency: 0.7, color: config.circleColor }],
        });
        stun(dimension, position, owner);
      } else if (effect === "smoke") {
        playThrowable("smoke", dimension, position);
        startSmoke(dimension, position, type);
      } else if (effect === "fire") {
        playThrowable("fire", dimension, position);
        startFire(dimension, position, owner);
      } else if (effect === "measure") {
        dimension.spawnParticle(IMPACT_PARTICLE, position);
        dimension.playSound("random.orb", position, { volume: 0.8, pitch: 1 });
      } else {
        dimension.spawnParticle(onSurface ? DETONATE_SURFACE_PARTICLE : DETONATE_AIR_PARTICLE, position);
        playThrowable("explosion", dimension, position);
        drawBlastIndicator(type, dimension, position);
        const behindWall = (body) => {
          const from = { x: position.x, y: position.y + 0.3, z: position.z };
          const wall = castSegment(dimension, from, body, { radius: 0 });
          return !!wall && wall.distance < Math.hypot(body.x - from.x, body.y - from.y, body.z - from.z) - 0.3;
        };
        areaDamage(dimension, position, THROWABLES[type].blast.rings, owner, THROWABLES[type].label, behindWall);
      }
    } catch (error) {
      console.warn(`[ZYD Crossfire] detonate: ${String(error)}`);
    }
  }, FEEDBACK_DELAY_TICKS);
}

/** What happens when the fuse ends depends on the throwable type. */
function detonate(session, events) {
  const position = { ...session.state.pos };
  const below = { x: position.x, y: position.y - SURFACE_CHECK_DISTANCE, z: position.z };
  const onSurface = session.state.grounded || !!events.contact || !!session.cast(position, below);
  if (session.debug) report(session, position);
  const config = THROWABLES[session.type];
  if (config.effect === "measure" || config.measure) reportDistance(session, position);
  session.onEnd?.();
  runEffects(session.type, session.dimension, position, onSurface, session.owner);
}

/** Cooked too long: it goes off in the thrower's hand. */
export function explodeAt(player, type) {
  runEffects(type, player.dimension, player.getHeadLocation(), false, player);
}

function stepSession(session) {
  const events = simulateTick(session.state, session.cast);

  if (events.lastHit?.kind === "raycast-error") {
    stats.lastError = "block raycast failed; grenade removed to prevent clipping";
    if (session.owner?.isValid) session.owner.onScreenDisplay.setActionBar("§eToo far - that chunk is not loaded");
    session.onEnd?.();
    retire(session, "collision-error");
    return;
  }

  stats.bounces += events.bounces;
  session.contact = events.contact;
  if (events.lastHit) impactFeedback(session, events.lastHit);

  try {
    // On a bounce tick, show the touch point. Showing only the position after
    // the rebound would make the model turn around in mid-air.
    session.entity.teleport(events.contact ?? session.state.pos);
  } catch {
    retire(session, "gone");
    return;
  }

  // Tumble while airborne, lie still once it has stopped bouncing.
  if (session.resting !== session.state.grounded) {
    try {
      session.entity.setProperty(RESTING_PROPERTY, session.state.grounded);
      session.resting = session.state.grounded;
    } catch (error) {
      stats.lastError = String(error?.message ?? error);
    }
  }

  session.age++;
  const landed = THROWABLES[session.type].breakOnFloor && events.lastHit?.normal?.y > 0.5;
  if (landed && events.contact) session.state.pos = { ...events.contact };
  if (landed || session.age >= session.fuse) {
    detonate(session, events);
    retire(session, "expired");
  }
}

function runTick() {
  tickCount++;
  if (live.size === 0) {
    stopTicker();
    return;
  }

  for (const session of [...live.values()]) {
    if (!session.entity?.isValid) {
      session.onEnd?.();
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

  if (tickCount % 2 === 0) showCountdowns();
  if (live.size === 0) stopTicker();
}

/**
 * Throw our own object from the player's eyes along their view direction.
 * @param {import("@minecraft/server").Player} player
 * @param {{speed?:number}} [options] speed in blocks per tick
 */
export function throwObject(player, options = {}) {
  const speed = safeSpeed(options.speed ?? throwSpeed);
  // One Projectile Pass roll for this throw, reused for every block it meets.
  const passRoll = Math.random();
  const launch = getLaunch(player, speed, passRoll);
  if (launch.error) return launch;

  if (live.size >= MAX_LIVE) {
    const oldest = [...live.values()].sort((a, b) => a.age - b.age).pop();
    if (oldest) retire(oldest, "evicted");
  }

  let entity;
  try {
    entity = player.dimension.spawnEntity(THROWABLE_ENTITY, launch.origin);
  } catch (error) {
    stats.lastError = String(error?.message ?? error);
    return { error: `could not spawn ${THROWABLE_ENTITY}: ${stats.lastError}` };
  }

  const state = makeThrowState(launch.origin, launch.velocity);
  const session = {
    id: entity.id,
    entity,
    dimension: player.dimension,
    throwerId: player.id,
    type: options.type ?? "grenade",
    label: THROWABLES[options.type ?? "grenade"].label,
    debug: THROWABLES[options.type ?? "grenade"].debug,
    fuse: options.fuseTicks ?? Math.round(THROWABLES[options.type ?? "grenade"].fuseSeconds * 20),
    launch: { origin: launch.origin, direction: launch.direction, speed },
    fullReport: options.fullReport,
    onEnd: options.onEnd,
    owner: player,
    state,
    age: 0,
    resting: false,
    // Swept cross-section: center plus four small offset rays.
    cast: (from, to) => castSegment(player.dimension, from, to, { radius: PROJECTILE_RADIUS, projectile: "throwable", passRoll }),
  };

  live.set(session.id, session);
  stats.thrown++;
  ensureTicker();
  return { id: session.id, state };
}

/** Predict the same ballistic path for the aiming preview, without spawning. */
export function predictThrowPath(player, options = {}) {
  const speed = safeSpeed(options.speed ?? throwSpeed);
  // The preview cannot know the roll: it passes only at a 100% Pass Chance.
  const passRoll = 0.999999;
  const launch = getLaunch(player, speed, passRoll);
  if (launch.error) return launch;

  const state = makeThrowState(launch.origin, launch.velocity);
  const points = [{ ...state.pos }];
  const maxTicks = clamp(Math.round(options.maxTicks ?? 48), 1, 400);
  // Preview uses the same step size and body radius as the live grenade, so the
  // two paths agree.
  const radius = Math.max(0, Math.min(Number(options.radius ?? PROJECTILE_RADIUS), PROJECTILE_RADIUS));
  const cast = (from, to) => castSegment(player.dimension, from, to, { radius, projectile: "throwable", passRoll });

  let firstImpact;

  for (let tick = 0; tick < maxTicks; tick++) {
    const events = simulateTick(state, cast, {
      recordPath: true,
    });
    if (Array.isArray(events.path)) {
      for (let i = 1; i < events.path.length; i++) {
        if (distance(points[points.length - 1], events.path[i]) > 0.025) {
          points.push({ ...events.path[i] });
        }
      }
    }
    firstImpact ??= events.contact;
    // Something that breaks on the floor ends its line there.
    if (options.breakOnFloor && events.lastHit?.normal?.y > 0.5) break;
    // Follow the path all the way to the detonation point.
    if (events.lastHit?.kind === "raycast-error") break;
  }

  return { points, bounces: state.bounces, origin: launch.origin, firstImpact };
}

export function stopThrowable(id) {
  const session = live.get(id);
  if (!session) return false;
  retire(session, "stopped");
  if (live.size === 0) stopTicker();
  return true;
}

export function clearThrowables(dimension) {
  clearSmokes();
  for (const session of [...live.values()]) {
    if (dimension && session.dimension.id !== dimension.id) continue;
    retire(session, "cleared");
  }
  if (live.size === 0) stopTicker();
}

/** Remove stray throwable entities left by an earlier script session. */
export function purgeThrowables() {
  let removed = 0;
  for (const id of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
    try {
      for (const entity of world.getDimension(id).getEntities({ type: THROWABLE_ENTITY })) {
        try { entity.remove(); } catch { /* already gone */ }
        removed++;
      }
    } catch {
      // dimension unavailable / entity type not loaded
    }
  }
  stats.removed += removed;
  return removed;
}

export const activeThrowables = () => live.size;
export const isThrowTicking = () => ticker !== undefined;
export const getThrowableStats = () => ({ ...stats, live: live.size, ticks: tickCount });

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
