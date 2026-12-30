// ZYD Crossfire - shots scatter more the longer you keep firing.
import { system } from "@minecraft/server";
import { add, scale, normalize } from "../util/vec.js";
import { lastShot } from "./spray_patterns.js";

const GRACE_TICKS = 2;
// Bullet spread, in degrees, while a stun grenade is in effect. It is pinned
// to this value: sneaking, fire mode and bloom no longer change the cone. A
// stunned player in mid air gets this added on top of the jump spread.
export const STUN_SPREAD = 4;
const states = new Map(); // player id + item id -> { spread, shot, tick }

/** Spread and pattern bullet number for this shot; also grows both. */
export function nextSpread(playerId, itemId, gun) {
  const key = `${playerId}|${itemId}`;
  const now = system.currentTick;
  const last = states.get(key);
  let spread = gun.spread;
  let shot = 0;
  if (last) {
    const idle = Math.max(0, now - last.tick - gun.fireInterval - GRACE_TICKS);
    spread = Math.max(gun.spread, last.spread - (gun.spreadRecovery * idle) / 20);
    const end = lastShot(gun.spreadPattern);
    const reset = gun.patternResetSeconds * 20;
    shot = idle === 0 ? last.shot : reset > 0 ? Math.max(0, Math.floor(Math.min(last.shot, end) - (end * idle) / reset)) : 0;
  }
  states.set(key, { spread: Math.min(Math.max(gun.spread, gun.maxSpread), spread + gun.spreadPerShot), shot: shot + 1, tick: now });
  return { spread, shot };
}

/** Tilts a direction right (yaw) and up (pitch) by the given degrees. */
export function offsetAim(direction, yaw, pitch) {
  if (!yaw && !pitch) return direction;
  const { right, up } = axes(direction);
  const tan = (degrees) => Math.tan((degrees * Math.PI) / 180);
  return normalize(add(direction, add(scale(right, tan(yaw)), scale(up, tan(pitch)))));
}

function axes(direction) {
  const flat = Math.hypot(direction.x, direction.z);
  const right = flat < 1e-6 ? { x: 1, y: 0, z: 0 } : { x: -direction.z / flat, y: 0, z: direction.x / flat };
  const up = {
    x: right.y * direction.z - right.z * direction.y,
    y: right.z * direction.x - right.x * direction.z,
    z: right.x * direction.y - right.y * direction.x,
  };
  return { right, up };
}

/** A random direction inside a cone of the given half angle. */
export function scatter(direction, degrees) {
  if (!(degrees > 0)) return direction;
  const { right, up } = axes(direction);
  const radius = Math.tan((degrees * Math.PI) / 180) * Math.sqrt(Math.random());
  const angle = Math.random() * Math.PI * 2;
  return normalize(add(direction, add(scale(right, radius * Math.cos(angle)), scale(up, radius * Math.sin(angle)))));
}
