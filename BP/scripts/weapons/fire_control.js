// ZYD Crossfire - hold to fire.
//
// Bedrock gives no "is the use button held right now" query for a custom item.
// What it does give is the start and the stop of the item's use, so this module
// turns that pair into a tick-quantised repeat:
//
//   startHoldFire() -> shot now, then one shot every `intervalTicks` - until
//                      stopHoldFire() is called.
//
// One shared ticker serves every player at once, and it is cleared the moment
// the last session ends, so an idle world runs no per-tick script at all. That
// is the same shape the real weapon will use: fire rate lives in ticks, one
// ticker while firing, nothing in between.
//
// A session also stops itself if the player dies, leaves, or - when the caller
// passes a `holding` predicate - stops holding the thing that started it. That
// last check is the safety net for a missed stop event, which the API docs
// explicitly warn can happen (teleporting across dimensions fires stop-use with
// no item at all).
import { system } from "@minecraft/server";

// One shot per tick is the engine's ceiling: the game only ticks 20 times a
// second, so 1 tick = 1200 rounds per minute and nothing can beat it without
// firing several shots inside one tick.
const DEFAULT_INTERVAL_TICKS = 1; // 1 tick = 1200 rounds per minute
const MIN_INTERVAL_TICKS = 1;
const MAX_INTERVAL_TICKS = 40; // slower than one shot every two seconds is a click

const sessions = new Map(); // player id -> session
let intervalTicks = DEFAULT_INTERVAL_TICKS;
let tickerId;

export const getHoldFireInterval = () => intervalTicks;

/** Sets the default cadence for new sessions; returns the clamped value. */
export function setHoldFireInterval(ticks) {
  const whole = Math.round(Number(ticks));
  if (Number.isFinite(whole)) {
    intervalTicks = Math.min(MAX_INTERVAL_TICKS, Math.max(MIN_INTERVAL_TICKS, whole));
  }
  return intervalTicks;
}

/** Rounds per minute for a tick interval (20 ticks per second). */
export const roundsPerMinute = (ticks = intervalTicks) =>
  Math.round((20 / Math.max(1, ticks)) * 60);

export const isFiring = (playerId) => sessions.has(playerId);
export const activeFireSessions = () => sessions.size;
export const isTicking = () => tickerId !== undefined;

/**
 * Begins firing for one player. The first shot goes out immediately so the
 * trigger feels instant even at slow cadences.
 *
 * @param player the shooter
 * @param fire called as fire(player) once per shot
 * @param options.intervalTicks override the shared cadence for this session
 * @param options.holding optional predicate; false ends the session
 * @returns true when the session started
 */
export function startHoldFire(player, fire, options = {}) {
  if (!player?.isValid || typeof fire !== "function") return false;

  const wanted = Math.round(Number(options.intervalTicks ?? intervalTicks));
  const interval = Number.isFinite(wanted)
    ? Math.min(MAX_INTERVAL_TICKS, Math.max(MIN_INTERVAL_TICKS, wanted))
    : intervalTicks;

  const session = {
    player,
    fire,
    interval,
    nextTick: system.currentTick + interval,
    holding: typeof options.holding === "function" ? options.holding : undefined,
  };

  // Replacing an existing session is normal: pressing again restarts the burst.
  sessions.set(player.id, session);
  ensureTicker();
  shoot(session);
  return true;
}

export function stopHoldFire(playerId) {
  if (playerId === undefined) return false;
  const removed = sessions.delete(playerId);
  if (sessions.size === 0) stopTicker();
  return removed;
}

export function stopAllHoldFire() {
  sessions.clear();
  stopTicker();
}

function shoot(session) {
  try {
    session.fire(session.player);
    return true;
  } catch {
    // A throwing callback must not repeat every tick; drop the session instead.
    sessions.delete(session.player.id);
    if (sessions.size === 0) stopTicker();
    return false;
  }
}

function ensureTicker() {
  if (tickerId !== undefined) return;
  tickerId = system.runInterval(runTick, 1);
}

function stopTicker() {
  if (tickerId === undefined) return;
  system.clearRun(tickerId);
  tickerId = undefined;
}

function runTick() {
  const now = system.currentTick;

  for (const [id, session] of sessions) {
    if (!session.player.isValid || (session.holding && !session.holding(session.player))) {
      sessions.delete(id);
      continue;
    }
    if (now < session.nextTick) continue;
    session.nextTick = now + session.interval;
    if (!shoot(session)) continue;
  }

  if (sessions.size === 0) stopTicker();
}
