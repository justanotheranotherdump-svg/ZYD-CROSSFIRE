// ZYD Crossfire - one priority line for the action bar.
//
// Why this exists: the ammo HUD rewrites the action bar every 2 ticks and the
// throw countdown rewrites it every tick. A damage line written once (burn
// damage lands every 10 ticks) was replaced before anyone could read it, which
// is why burning "stopped telling" while flash still looked like it worked -
// flash also draws a screen overlay, so the effect was visible even when the
// text was not.
//
// sayBar writes the line and holds the bar for a moment. The continuous HUD
// writers ask barLocked() first and skip their update while the hold is active,
// so an important line stays readable and the HUD comes back by itself.
import { system } from "@minecraft/server";

/** Ticks the bar keeps the last important line. 12 ticks = 0.6 s. */
export const LOCK_TICKS = 12;

const lockedUntil = new Map(); // player id -> tick the hold ends

function prune(tick) {
  if (lockedUntil.size < 64) return;
  for (const [id, until] of lockedUntil) {
    if (until <= tick) lockedUntil.delete(id);
  }
}

/**
 * Shows a line nobody may overwrite for a moment.
 * @returns {boolean} false when the player is gone or the write failed
 */
export function sayBar(player, text, ticks = LOCK_TICKS) {
  if (!player?.isValid) return false;
  try {
    player.onScreenDisplay.setActionBar(text);
    const tick = system.currentTick;
    lockedUntil.set(player.id, tick + ticks);
    prune(tick);
    return true;
  } catch {
    return false;
  }
}

/** True while an important line owns the bar; HUD writers must skip. */
export const barLocked = (playerId) => (lockedUntil.get(playerId) ?? -1) > system.currentTick;

/** Let the HUD write again immediately (used when a player leaves). */
export const releaseBar = (playerId) => lockedUntil.delete(playerId);
