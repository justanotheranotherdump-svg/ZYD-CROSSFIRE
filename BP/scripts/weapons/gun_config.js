// ==========================================================================
// ZYD Crossfire - GUN SETTINGS (HOW TO CONFIGURE)
//
// ZERO  = every setting with its neutral value. Read it, but don't edit it.
// TYPES = shared values per type. Editing one changes all weapons of that type.
// GUNS  = each weapon. What you write here overrides the type.
//
//   One weapon:  "zyd:sniper": weapon("sniper", { fireInterval: 40 }),
//
// TYPE vs SPECIAL WEAPON:
//   TYPES is only for a new weapon category (pistol, rifle, sniper, shotgun,
//   machine_gun, smg).
//   A SPECIAL WEAPON is a variant of a category we already have. Don't make a
//   new type for it. Add it under SPECIAL WEAPONS in GUNS and write only what
//   is different. Example: the marksman rifle is still a rifle.
//     "zyd:marksman_rifle": weapon("rifle", { fireMode: "single", ... }),
//
// Fire:   fireMode "single" | "burst" | "auto", fireInterval in ticks (20 = 1s)
// Scope:  scope true | false
//         scopeZooms [2]  or  [4, 8]  (levels, in order)
//         scopeMode "toggle": tap sneak = level 1, again = level 2, again = off
//         scopeMode "hold":   hold sneak = level 1 only, release = off
//         scopeBaseFov: set this to the FOV in your video settings
//         scopeCloseOnFire true: firing closes the scope
//         scopeReopenAfterFire false: you have to scope again yourself
// Recoil: shake, spread, spreadPerShot, maxSpread, spreadRecovery
// Air:    airSpread = spread (degrees) you START with while jumping/falling.
//         It still grows with spreadPerShot. 0 = off
// Spray:  spreadPattern "none" (random) | "ak47" | "m4a4" | "mp7" | "p90" | "ares" | "odin"
//         patternScale 1 = normal, 0.5 = half as big, 2 = double
//         patternJitter: random degrees on top, 0 = same spray every time
//         patternResetSeconds: time to get back to the first bullet
// Sneak:  sneakSpreadReduce works on random spread AND the pattern
//         scopedSneakSpreadReduce replaces it when scoped AND sneaking (0 = off)
// Marks:  markLimit, markSeconds, markFadeSeconds, markSize
// Penetration: penetration = how many Projectile Pass blocks (NanoBits) a
//         bullet goes through. 0 = none, 99 = any number.
//         penetrationDamageLoss = % damage lost for each block it went through.
//         Carved holes are free: any gun can shoot through them.
// Damage: out of 100 HP, per bullet (per pellet on shotguns). DEBUG ONLY.
//         damageNear (up to nearRange blocks), damageMid (up to midRange),
//         damageFar (beyond), damageLong (beyond longRange, 0 = off)
//         headMultiplier, legMultiplier
//         critChance is in percent (0.1 = 1 in 1000), critMultiplier
//         /scriptevent zyd:damage off | debug
//
// In game, while holding the weapon (cheats on):
//   /scriptevent zyd:gun                    list its settings
//   /scriptevent zyd:gun scopeZooms 2,4,8   change one until scripts reload
//
// New weapon: copy a file in BP/items, change its identifier and name, then
// add the same identifier under GUNS. Save, then rejoin the world.
// ==========================================================================
import { PATTERNS } from "./spray_patterns.js";

// Every setting a weapon can have. Types and weapons only list what differs.
const ZERO = {
  // ---- FIRE MODE ----
  fireMode: "single", // "single", "burst" or "auto"
  fireInterval: 1, // ticks between trigger pulls (20 ticks = 1 second)
  burstCount: 3, // rounds per pull in burst mode
  burstInterval: 2, // ticks between those rounds
  singleReduce: 40, // % less shake and spread in single mode
  burstReduce: 25, // % less shake and spread in burst mode

  // ---- SNEAKING ----
  sneakShakeReduce: 0, // % less camera shake while sneaking
  sneakSpreadReduce: 0, // % less spread while sneaking
  scopedSneakSpreadReduce: 0, // % less spread while scoped and sneaking, 0 = use sneakSpreadReduce

  // ---- DAMAGE (debug only, out of 100 HP) ----
  damageNear: 0,
  damageMid: 0,
  damageFar: 0,
  damageLong: 0, // 0 = off
  nearRange: 10,
  midRange: 25,
  longRange: 40,
  headMultiplier: 2,
  legMultiplier: 0.75,
  critChance: 0.1, // percent: 0.1 = 1 in 1000
  critMultiplier: 3,

  // ---- PENETRATION (NanoBits Projectile Pass blocks) ----
  penetration: 0, // blocks the bullet can go through, 99 = any number
  penetrationDamageLoss: 35, // % damage lost per block gone through

  // ---- BULLETS ----
  pellets: 1, // bullets per round
  trail: true,

  // ---- BULLET SPREAD ----
  spread: 0, // degrees, first shot
  spreadPerShot: 0, // degrees added by each round; lower = smoother
  maxSpread: 0,
  spreadRecovery: 0, // degrees per second after you stop
  pelletSpread: 0, // extra degrees for every pellet
  unscopedSpread: 0, // extra degrees when not scoped
  scopedAccurate: false, // no spread at all while scoped

  // ---- MID AIR ----
  airSpread: 0, // degrees to start with in mid air, 0 = off

  // ---- SPRAY PATTERN ----
  spreadPattern: "none", // "none" or a name from spray_patterns.js
  patternScale: 1, // size of the pattern
  patternJitter: 0, // random degrees added to the pattern
  patternResetSeconds: 0.5, // time to return to the first bullet

  // ---- CAMERA SHAKE ----
  shake: 0, // camera shake strength, 0 = off (max 4)
  shakeSeconds: 0.1,

  // ---- SCOPE ----
  scope: false,
  scopeMode: "hold", // "hold" sneak, or "toggle" by tapping sneak
  scopeZooms: [2], // zoom levels, e.g. [4, 8]
  scopeBaseFov: 70, // your normal FOV; used to work out each zoom
  scopeOverlay: true, // the square scope frame
  scopeCloseOnFire: false, // unscope on firing until ready to fire again
  scopeReopenAfterFire: true, // false = stays closed until you scope again

  // ---- MOVEMENT (1 = normal walking speed) ----
  moveSpeed: 1, // while holding the weapon; 0.7 = 30% slower
  scopeMoveSpeed: 0.6, // extra slowdown while scoped, on top of moveSpeed

  // ---- HIT MARKS (bullet marks on walls) ----
  markSeconds: 5, // hit mark lifetime, 0 = off
  markLimit: 10, // most marks on walls at once
  markFadeSeconds: 1, // fade out at the end of markSeconds
  markSize: 0.04, // half width in blocks
};

// ---- WEAPON TYPES: shared starting values --------------------------------
const TYPES = {
  pistol: { penetration: 0, airSpread: 3, fireInterval: 5, spread: 0.25, spreadPerShot: 0.35, maxSpread: 3, spreadRecovery: 10, shake: 0.12, sneakShakeReduce: 30, sneakSpreadReduce: 30 },
  rifle: { penetration: 1, airSpread: 3, spreadPattern: "ak47", fireMode: "auto", fireInterval: 3, spread: 0.3, spreadPerShot: 0.15, maxSpread: 5, spreadRecovery: 10, shake: 0.08, sneakShakeReduce: 40, sneakSpreadReduce: 40, patternScale: 0.12 },
  sniper: { penetration: 99, penetrationDamageLoss: 15, airSpread: 8, fireInterval: 30, singleReduce: 0, unscopedSpread: 12, scopedAccurate: true, shake: 0.5, shakeSeconds: 0.2, scope: true, scopeMode: "toggle", scopeZooms: [2], scopeCloseOnFire: true, scopeReopenAfterFire: false, moveSpeed: 0.8 },
  shotgun: { penetration: 0, airSpread: 3, fireInterval: 18, singleReduce: 0, pellets: 8, pelletSpread: 4, shake: 0.4, shakeSeconds: 0.2, sneakShakeReduce: 25, sneakSpreadReduce: 15 },
  machine_gun: { penetration: 2, penetrationDamageLoss: 25, airSpread: 3, spreadPattern: "odin", fireMode: "auto", fireInterval: 2, spread: 0.4, spreadPerShot: 0.08, maxSpread: 8, spreadRecovery: 8, shake: 0.07, sneakShakeReduce: 50, sneakSpreadReduce: 50, patternScale: 0.35, moveSpeed: 0.7, patternJitter: 0.35 },
  smg: { penetration: 0, airSpread: 3, spreadPattern: "mp7", fireMode: "auto", fireInterval: 2, spread: 0.2, spreadPerShot: 0.12, maxSpread: 6, spreadRecovery: 10, shake: 0.06, sneakShakeReduce: 40, sneakSpreadReduce: 40, patternScale: 0.35, moveSpeed: 0.95, patternJitter: 0.3 },
};

const weapon = (type, overrides = {}) => ({ ...ZERO, ...TYPES[type], ...overrides });

// ---- WEAPONS: anything listed here overrides the type --------------------
export const GUNS = {
  "zyd:pistol": weapon("pistol", { fireMode: "single", fireInterval: 3, damageNear: 13, damageMid: 12, damageFar: 10 }),
  "zyd:rifle": weapon("rifle", { damageNear: 18, damageMid: 18, damageFar: 16, patternScale: 0.25, patternJitter: 0.2 }),
  "zyd:sniper": weapon("sniper", { fireMode: "single", damageNear: 100, damageMid: 100, damageFar: 100, damageLong: 100 }),
  "zyd:shotgun": weapon("shotgun", { fireInterval: 40, fireMode: "single", damageNear: 15, damageMid: 8, damageFar: 3 }),
  "zyd:machine_gun": weapon("machine_gun", { damageNear: 14, damageMid: 14, damageFar: 12 }),
  "zyd:smg": weapon("smg", { damageNear: 12, damageMid: 10, damageFar: 7 }),

  // ---- SPECIAL WEAPONS: same type, different settings -------------------
  "zyd:burst_pistol": weapon("pistol", { fireMode: "burst", fireInterval: 14, damageNear: 11, damageMid: 10, damageFar: 8 }),
  "zyd:auto_pistol": weapon("pistol", { damageNear: 9, damageMid: 8, damageFar: 6, fireMode: "auto", fireInterval: 2, spreadPattern: "mp7", patternScale: 0.35, patternJitter: 0.35 }),
  "zyd:heavy_pistol": weapon("pistol", { penetration: 1, penetrationDamageLoss: 50, fireMode: "single", fireInterval: 6, damageNear: 26, damageMid: 24, damageFar: 20, spread: 0.2, spreadPerShot: 1.2, maxSpread: 4, spreadRecovery: 7, airSpread: 3, shake: 0.45, shakeSeconds: 0.15 }),
  "zyd:burst_rifle": weapon("rifle", { fireMode: "burst", fireInterval: 14, damageNear: 18, damageMid: 18, damageFar: 16, spreadPerShot: 0.2, spreadPattern: "m4a4", shake: 0.1, patternScale: 0.25, patternJitter: 0.2 }),
  "zyd:scoped_rifle": weapon("rifle", { damageNear: 18, damageMid: 18, damageFar: 17, fireInterval: 3, scopedSneakSpreadReduce: 80, spread: 0.2, spreadPerShot: 0.2, maxSpread: 6, spreadRecovery: 9, unscopedSpread: 0.6, airSpread: 3, patternScale: 0.25, patternJitter: 0.25, shake: 0.1, scope: true, scopeMode: "toggle", scopeZooms: [3] }),
  "zyd:marksman_rifle": weapon("rifle", { fireMode: "single", fireInterval: 4, damageNear: 27, damageMid: 27, damageFar: 26, singleReduce: 0, scopedSneakSpreadReduce: 80, spread: 0.1, spreadPerShot: 0.4, maxSpread: 2, spreadRecovery: 6, unscopedSpread: 2.5, airSpread: 3, spreadPattern: "none", shake: 0.25, scope: true, scopeMode: "toggle", scopeZooms: [4] }),
  "zyd:auto_shotgun": weapon("shotgun", { damageNear: 20, damageMid: 9, damageFar: 3, fireMode: "auto", fireInterval: 20, singleReduce: 40, sneakSpreadReduce: 20, pellets: 6, pelletSpread: 4.5, airSpread: 3, spreadPattern: "mp7", patternScale: 0.3, shake: 0.3, shakeSeconds: 0.15 }),
  "zyd:slug_shotgun": weapon("shotgun", { fireMode: "single", damageNear: 24, damageMid: 22, damageFar: 10, fireInterval: 40, sneakSpreadReduce: 40, pellets: 5, spread: 0.25, spreadPerShot: 0.8, maxSpread: 3, spreadRecovery: 5, pelletSpread: 0.8, airSpread: 3, shake: 0.45 }),
};

const LIMITS = {
  damageNear: [0, 1000],
  damageMid: [0, 1000],
  damageFar: [0, 1000],
  damageLong: [0, 1000],
  headMultiplier: [0, 10],
  legMultiplier: [0, 10],
  critChance: [0, 100],
  penetration: [0, 99],
  penetrationDamageLoss: [0, 100],
  critMultiplier: [1, 10],
  fireInterval: [1, 100],
  burstCount: [1, 10],
  burstInterval: [1, 20],
  pellets: [1, 20],
  shake: [0, 4],
  scopeBaseFov: [30, 110],
  markLimit: [0, 200],
  moveSpeed: [0.1, 2],
  scopeMoveSpeed: [0.1, 1],
  markSeconds: [0, 60],
  markFadeSeconds: [0, 60],
  markSize: [0.005, 0.5],
  airSpread: [0, 45],
  patternScale: [0, 5],
  patternJitter: [0, 10],
  patternResetSeconds: [0, 5],
  singleReduce: [0, 100],
  burstReduce: [0, 100],
  sneakShakeReduce: [0, 100],
  sneakSpreadReduce: [0, 100],
  scopedSneakSpreadReduce: [0, 95],
};
const CHOICES = { spreadPattern: ["none", ...Object.keys(PATTERNS)], fireMode: ["single", "burst", "auto"], scopeMode: ["hold", "toggle"] };

/** Ticks before the trigger works again; a burst has to finish first. */
export const triggerGap = (gun) =>
  gun.fireMode === "burst" ? Math.max(gun.fireInterval, (gun.burstCount - 1) * gun.burstInterval + 1) : gun.fireInterval;

/** Changes one setting until scripts reload. Returns the line to show. */
export function setGunValue(itemId, key, raw) {
  const settings = GUNS[itemId];
  if (!settings) return "§cHold a gun first.";
  if (!Object.hasOwn(settings, key)) return `§e${Object.entries(settings).map(([k, v]) => `${k}=${v}`).join(", ")}`;
  if (key === "scopeZooms") {
    const zooms = String(raw ?? "").split(",").map(Number);
    if (!zooms.every((z) => z >= 1 && z <= 10)) return "§cscopeZooms needs numbers from 1 to 10, e.g. 4,8";
    settings[key] = zooms;
  } else if (CHOICES[key]) {
    if (!CHOICES[key].includes(raw)) return `§c${key} needs ${CHOICES[key].join(" / ")}`;
    settings[key] = raw;
  } else if (typeof settings[key] === "boolean") {
    if (raw !== "true" && raw !== "false") return `§c${key} needs true or false`;
    settings[key] = raw === "true";
  } else {
    let value = Number(raw);
    if (raw === undefined || !Number.isFinite(value)) return `§c${key} needs a number`;
    const [low, high] = LIMITS[key] ?? [0, 180];
    value = Math.min(high, Math.max(low, value));
    if (["fireInterval", "burstCount", "burstInterval", "pellets", "markLimit", "penetration"].includes(key)) value = Math.round(value);
    settings[key] = value;
  }
  return `§a${key} = ${settings[key]}`;
}