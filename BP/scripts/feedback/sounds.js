// ZYD Crossfire - weapon sounds. EDIT THE TABLES BELOW to change any sound.
// volume: up to 1 = loudness. Above 1 is NOT louder, it only carries farther
// (volume 4 = about 64 blocks). pitch: lower = deeper.
import { world } from "@minecraft/server";

export const RANGE_PROPERTY = "zyd:sound_range"; // set in /zyd:gunmenu
export const RANGE_LIMITS = [16, 64];
export const DEFAULT_RANGE = 35; // blocks a gunshot carries

const range = () => world.getDynamicProperty(RANGE_PROPERTY) ?? DEFAULT_RANGE;

// A layer without "volume" carries to the gunshot range.
const bow = (pitch, ...extra) => [{ id: "random.bow", pitch }, ...extra];
const PISTOL = bow(1.35);
const RIFLE = bow(1.2);
const SHOTGUN = bow(0.85, { id: "random.explode", pitch: 1.6 });

export const GUN_SOUNDS = {
  "zyd:pistol": PISTOL,
  "zyd:auto_pistol": PISTOL,
  "zyd:burst_pistol": PISTOL,
  "zyd:heavy_pistol": bow(1.1, { id: "random.bowhit", pitch: 0.9, volume: 0.6 }),
  "zyd:smg": bow(1.4),
  "zyd:rifle": RIFLE,
  "zyd:burst_rifle": RIFLE,
  "zyd:scoped_rifle": RIFLE,
  "zyd:marksman_rifle": RIFLE,
  "zyd:machine_gun": bow(1.1),
  "zyd:shotgun": SHOTGUN,
  "zyd:auto_shotgun": SHOTGUN,
  "zyd:slug_shotgun": SHOTGUN,
  "zyd:sniper": bow(0.8, { id: "firework.large_blast", pitch: 0.7 }),
};
const DEFAULT_GUN = RIFLE; // a new gun that is not in the table yet

// Bullet landing on a block. Keep the volume below the gunshot (1 or more).
export const IMPACT = { id: "dig.stone", volume: 0.6, pitch: 1.6, maxPerShot: 3 };
// Bullet flying past: heard by players within "radius" blocks of its path.
export const PASS_BY = { id: "item.trident.throw", volume: 0.5, pitch: 1.8, radius: 4 };

export const KNIFE_SOUNDS = {
  light: { id: "game.player.attack.strong", volume: 1, pitch: 1.3 },
  heavy: { id: "game.player.attack.strong", volume: 1, pitch: 0.8 },
  hit: { id: "item.trident.hit", volume: 1, pitch: 1 },
};

// Only the player holding the gun hears these.
export const SELF_SOUNDS = {
  reloadStart: { id: "random.click", volume: 1, pitch: 0.8 },
  reloadEnd: { id: "crossbow.loading.end", volume: 1, pitch: 1 },
  empty: { id: "random.click", volume: 1, pitch: 1 },
  throw: { id: "random.bow", volume: 0.65, pitch: 0.6 },
};

const BOOM = [
  { id: "random.explode", volume: 4, pitch: 1.0 },
  { id: "random.explode", volume: 4, pitch: 0.6 },
];
export const THROWABLE_SOUNDS = {
  explosion: BOOM,
  flash: [{ id: "firework.large_blast", volume: 4, pitch: 1.4 }],
  stun: [{ id: "random.explode", volume: 4, pitch: 1.8 }],
  smoke: [{ id: "random.fizz", volume: 2, pitch: 0.6 }],
  fire: [{ id: "random.glass", volume: 2, pitch: 0.9 }],
};

/** Plays one sound in the world. Sound must never break the weapon. */
export function playAt(dimension, position, { id, volume, pitch }) {
  try {
    dimension.playSound(id, position, { volume, pitch });
  } catch {
    // unloaded chunk
  }
}

export function playSelf(player, key) {
  const { id, volume, pitch } = SELF_SOUNDS[key];
  try {
    player.playSound(id, { volume, pitch });
  } catch {
    // cosmetic
  }
}

export function playThrowable(effect, dimension, position) {
  for (const layer of THROWABLE_SOUNDS[effect] ?? []) playAt(dimension, position, layer);
}

/** Closest point to "point" on the line from start, going "length" blocks. */
function closestOnPath(start, direction, length, point) {
  const along = (point.x - start.x) * direction.x + (point.y - start.y) * direction.y + (point.z - start.z) * direction.z;
  const t = Math.max(0, Math.min(length, along));
  return { x: start.x + direction.x * t, y: start.y + direction.y * t, z: start.z + direction.z * t };
}

/** One round fired. results: the resolveShot result of every bullet. */
export function playShot(shooter, itemId, results) {
  const dimension = shooter.dimension;
  const muzzle = shooter.getHeadLocation();
  const carry = range() / 16;
  for (const layer of GUN_SOUNDS[itemId] ?? DEFAULT_GUN) {
    playAt(dimension, muzzle, { ...layer, volume: layer.volume ?? carry });
  }
  if (!results.length) return;

  let impacts = 0;
  for (const { origin, direction, solidDistance, hit, entity } of results) {
    if (impacts >= IMPACT.maxPerShot) break;
    if (hit.kind === "range" || (entity && entity.distance <= solidDistance)) continue;
    impacts++;
    playAt(dimension, {
      x: origin.x + direction.x * solidDistance,
      y: origin.y + direction.y * solidDistance,
      z: origin.z + direction.z * solidDistance,
    }, IMPACT);
  }

  const { origin, direction, solidDistance, entity } = results[0];
  const length = entity ? Math.min(entity.distance, solidDistance) : solidDistance;
  for (const player of dimension.getPlayers()) {
    try {
      if (player.id === shooter.id) continue;
      const head = player.getHeadLocation();
      const near = closestOnPath(origin, direction, length, head);
      if (Math.hypot(head.x - near.x, head.y - near.y, head.z - near.z) > PASS_BY.radius) continue;
      // Right next to the muzzle the gunshot already covers it.
      if (Math.hypot(near.x - origin.x, near.y - origin.y, near.z - origin.z) < PASS_BY.radius) continue;
      player.playSound(PASS_BY.id, { location: near, volume: PASS_BY.volume, pitch: PASS_BY.pitch });
    } catch {
      // cosmetic
    }
  }
}
