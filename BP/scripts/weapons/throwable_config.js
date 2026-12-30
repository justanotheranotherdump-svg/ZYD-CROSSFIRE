// ==========================================================================
// ZYD Crossfire - THROWABLE SETTINGS (all throwables are edited here)
//
// BASE       = settings every throwable has. What you write in THROWABLES
//              overrides it.
// speed      = blocks per tick (higher = throws farther)
// fuseSeconds= time from release to detonation
// preview    = red throw line while aiming; it stays until detonation
// cook       = fuse starts while you HOLD right-click; hold too long and it
//              detonates on you. /scriptevent zyd:cook on|off
// debug      = throw details (sneak while releasing for the full report)
// effect     = "explosion" | "flash" | "smoke" | "fire" | "measure"
// breakOnFloor = goes off as soon as it lands on a floor
// Colors are [red, green, blue] from 0 to 1. 1 block = 1 meter.
// Save, then rejoin the world.
// ==========================================================================

const BASE = {
  speed: 1.2,
  fuseSeconds: 3,
  preview: true,
  cook: false,
  debug: false,
  trailColor: [1, 0.1, 0.1], // throw line color
  trailFadeSeconds: 1, // line fade after detonation
};

const throwable = (settings) => ({ ...BASE, ...settings });

// Explosion circles. damage is out of 100 HP (DEBUG ONLY): inner and outer.
const BLAST = {
  holdSeconds: 1, // fully visible for this long
  fadeSeconds: 1, // then fades out over this long
  rings: [
    // largest first, so the smaller circle is drawn on top
    { radius: 4, damage: 60, transparency: 0.7, color: [1.0, 0.55, 0.05] }, // orange
    { radius: 2, damage: 120, transparency: 0.7, color: [1.0, 0.1, 0.05] }, // red
  ],
};

// Smoke sizes: each number multiplies the smoke "radius" below.
// With radius 4.5: small 3.2, normal 4.5, big 5.6, large 7, massive 9 blocks.
export const SMOKE_SIZES = { small: 0.7, normal: 1, big: 1.25, large: 1.55, massive: 2 };

// Shared by every smoke grenade; each one only picks its item, label and color.
const SMOKE = {
  effect: "smoke",
  fuseSeconds: 2,
  radius: 4.5, // blocks, at "normal" size
  size: "normal", // a name from SMOKE_SIZES; the /zyd:gunmenu setting overrides it
  durationSeconds: 20,
  fadeSeconds: 4, // fades away over the last seconds
  // style: "campfire" = vanilla campfire smoke look, stays in place like CS
  //        "vanilla"  = the real minecraft:campfire_smoke_particle (it rises)
  //        "zyd"      = the old ZYD cloud
  //        "soft"     = solid middle, soft see-through edges
  // The "Smoke style" menu in /zyd:gunmenu overrides this.
  style: "campfire",
  // ---- optional modes, both off by default ----
  solid: false, // "zyd" style only: true = hides everything behind it
  putsOutFire: false, // true = smoke removes molotov fire
  growSeconds: 1, // time to reach full size
  puffs: 16, // cloud puffs added each time; more = thicker but heavier
};

export const THROWABLES = {
  // ---- GRENADE (debug damage only) ----
  grenade: throwable({ item: "zyd:grenade", label: "Grenade", effect: "explosion", blast: BLAST }),

  // ---- FLASHBANG ----
  flashbang: throwable({
    item: "zyd:flashbang", label: "Flashbang", effect: "flash",
    fuseSeconds: 2,
    radius: 38, // blocks
    holdSeconds: 1.5, // fully white
    fadeSeconds: 2.5, // then fades out
    lookAwayMultiplier: 0.3, // shorter if you are not facing it (1 = same)
    color: [1, 1, 1],
  }),

  // ---- STUN GRENADE (real effects: dizzy and slowed) ----
  stun: throwable({
    item: "zyd:stun_grenade", label: "Stun", effect: "stun",
    fuseSeconds: 2,
    radius: 4, // blocks, also the size of the circle
    durationSeconds: 5, // shortened by a better helmet
    slownessLevel: 2,
    nauseaLevel: 20,
    blurScreen: true, // hazy overlay; how see-through it is: RP/ui/hud_screen.json "alpha"
    shake: 0.4, // camera shake strength
    circleColor: [1.0, 0.9, 0.1], // yellow
  }),

  // ---- SMOKE GRENADE ----
  smoke: throwable({ ...SMOKE, item: "zyd:smoke_grenade", label: "Smoke", color: [0.72, 0.74, 0.77] }),

  // ---- ANOTHER SMOKE COLOR ----
  // Each smoke grenade has its own color. To add one:
  //   1. copy BP/items/zyd_smoke_grenade.json and give it a new identifier
  //   2. add an entry here, e.g.
  //      smoke_red: throwable({ ...SMOKE, item: "zyd:smoke_grenade_red", label: "Red Smoke", color: [1, 0.24, 0.24] }),

  // ---- MOLOTOV (debug damage only, no real fire blocks) ----
  molotov: throwable({
    item: "zyd:molotov", label: "Molotov", effect: "fire",
    fuseSeconds: 5, // used only if it never lands
    breakOnFloor: true,
    radius: 3, // blocks
    durationSeconds: 7,
    burnDamage: 8, // out of 100 HP, each burn tick (DEBUG ONLY)
    burnTicks: 10, // ticks between burns, use a multiple of 5
    afterBurnSeconds: 2.5, // keeps burning this long after leaving the fire
    flames: 28, // flames added each time; more = thicker but heavier
    color: [1, 0.45, 0.05], // flame color
    circleColor: [1.0, 0.55, 0.05], // orange floor circle, shown while it burns
    circleTransparency: 0.7, // 0 = solid, 1 = invisible
  }),

  // ---- LOS THROW TOOL (throw line, debug info and throw distance) ----
  los_throw: throwable({ item: "zyd:los_throw", label: "LOS Throw", effect: "explosion", debug: true, measure: true, blast: BLAST }),
};

export const throwableByItem = (itemId) => Object.keys(THROWABLES).find((type) => THROWABLES[type].item === itemId);

/**
 * Changes the color of ONE smoke grenade type (the one held) until scripts
 * reload. Other smoke grenades keep theirs. Takes 0 to 255 values.
 */
export function setSmokeColor(text, itemId) {
  const config = THROWABLES[throwableByItem(itemId)];
  if (config?.effect !== "smoke") return "§cHold the smoke grenade you want to change";
  const rgb = String(text ?? "").trim().split(/[\s,]+/).map(Number);
  if (rgb.length !== 3 || !rgb.every((v) => v >= 0 && v <= 255)) return "§cUse 3 numbers from 0 to 255, e.g. 255 60 60";
  config.color = rgb.map((v) => v / 255);
  return `§a${config.label} color = ${rgb.join(" ")}`;
}

/** Turns the hold-to-cook timer on or off for every throwable. */
export function setCook(text) {
  const value = String(text ?? "").trim().toLowerCase();
  if (value !== "on" && value !== "off") return "§cUse on or off";
  for (const config of Object.values(THROWABLES)) config.cook = value === "on";
  return `§aCook timer ${value}`;
}
