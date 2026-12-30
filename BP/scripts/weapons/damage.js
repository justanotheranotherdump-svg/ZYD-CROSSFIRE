// ZYD Crossfire - damage from guns, knife and throwables.
// Toggle: /scriptevent zyd:damage off | on | debug   (saved in the world)
//   off   = default. Players and mobs are not hurt.
//   on    = real damage. 100 = 20 health points (one full player bar).
//   debug = pretend HP out of 100, nobody is hurt.
// The test dummy shows the numbers in every mode.
import { EntityDamageCause, MolangVariableMap, system, world } from "@minecraft/server";
import { armorReduction, protectionReduction } from "./armor_config.js";
import { recordHit, weaponName } from "../feedback/kill_feed.js";

const MAX_HP = 100;
const RESET_TICKS = 40; // pretend HP refills 2 seconds after going down
const DUMMY = "zyd:dummy";
const targets = new Map(); // entity id -> { hp, bullets }
const HEALTH_PER_POINT = 0.2; // real health taken per 1 damage (100 -> 20)
const MODES = ["off", "on", "debug"];
const MODE_PROPERTY = "zyd:damage_mode";
const getMode = () => world.getDynamicProperty(MODE_PROPERTY) ?? "off";

export function setDamageMode(value) {
  const wanted = String(value ?? "").toLowerCase();
  if (MODES.includes(wanted)) world.setDynamicProperty(MODE_PROPERTY, wanted);
  else if (wanted) return "§cUse off, on or debug";
  const mode = getMode();
  return `§aZYD damage: ${mode}${mode === "on" ? "" : " §7(nobody is hurt; the dummy still shows hits)"}`;
}

/** HEAD, BODY or LEGS. Only players and the dummy have zones. */
function zoneOf(target, hitY) {
  const height = hitY - target.location.y;
  if (target.typeId === DUMMY) return height >= 1.5 ? "HEAD" : height < 0.75 ? "LEGS" : "BODY";
  if (target.typeId !== "minecraft:player") return "BODY";
  const eye = target.getHeadLocation().y - target.location.y; // lower when sneaking
  return height >= eye - 0.2 ? "HEAD" : height < eye * 0.47 ? "LEGS" : "BODY";
}

function damageAt(gun, distance) {
  if (gun.damageLong > 0 && distance > gun.longRange) return gun.damageLong;
  if (distance <= gun.nearRange) return gun.damageNear;
  return distance <= gun.midRange ? gun.damageMid : gun.damageFar;
}

const fresh = () => ({ hp: MAX_HP, bullets: 0 });
const hpText = (hp) => (hp > 0 ? `§a${hp}/100` : "§cDOWN");

/** The dummy also saves its state, so it survives a script reload. */
function stateOf(target) {
  const known = targets.get(target.id);
  if (known) return known;
  if (target.typeId === DUMMY) {
    try {
      const saved = JSON.parse(target.getDynamicProperty("zyd:state") ?? "null");
      if (saved?.hp > 0) return saved;
    } catch {
      // nothing usable saved
    }
  }
  return fresh();
}

/** Dummy name tag: HP on the first line, bullets and last hit below. */
function showOnDummy(dummy, state, last) {
  dummy.setDynamicProperty("zyd:state", JSON.stringify(state));
  dummy.setDynamicProperty("zyd:label", `Dummy ${hpText(state.hp)}\n§7Bullets: §f${state.bullets}${last ? ` §8| ${last}` : ""}`);
}

function resetLater(target) {
  system.runTimeout(() => {
    targets.delete(target.id);
    if (!target.isValid || target.typeId !== DUMMY) return;
    target.setDynamicProperty("zyd:state", undefined);
    target.setDynamicProperty("zyd:label", `Dummy ${hpText(MAX_HP)}`);
  }, RESET_TICKS);
}

/** Damage after armor and the Protection enchant. A hit never does less than 1. */
function reduced(target, zone, damage) {
  return damage * (1 - armorReduction(target, zone) / 100) * (1 - protectionReduction(target, zone) / 100);
}
const wholeDamage = (damage) => Math.max(1, Math.round(damage));

/** Players who cannot be hurt: creative, spectator, or PvP turned off. */
function protectedPlayer(target, owner) {
  if (target.typeId !== "minecraft:player") return false;
  if (["creative", "spectator"].includes(String(target.getGameMode()).toLowerCase())) return true;
  return !!owner && owner.id !== target.id && !world.gameRules.pvp;
}

function registers(target, owner) {
  if (target.typeId === "zyd:throwable" || !target.getComponent("minecraft:health")) return false;
  if (target.typeId === DUMMY) return true;
  const mode = getMode();
  return mode === "debug" || (mode === "on" && !protectedPlayer(target, owner));
}

/**
 * Takes real health. It is set directly, so fast guns are not swallowed by the
 * half-second hurt cooldown and vanilla armor is not counted a second time.
 * The killing hit goes through applyDamage so the attacker gets the kill.
 * Returns the health left, or undefined if the target is already dead.
 */
function hurt(target, amount, owner) {
  const health = target.getComponent("minecraft:health");
  if (!health || health.currentValue <= 0) return undefined;
  const left = health.currentValue - amount;
  if (left > 0) {
    health.setCurrentValue(left);
    target.dimension.playSound("game.player.hurt", target.location);
    return left;
  }
  const options = owner?.isValid
    ? { cause: EntityDamageCause.entityAttack, damagingEntity: owner }
    : { cause: EntityDamageCause.override };
  if (!target.applyDamage(10000, options)) target.kill();
  return 0;
}

/** Takes the pretend HP away and returns the line to show. */
function takeHit(target, damage, prefix, owner, source, bullets = 0) {
  if (target.typeId !== DUMMY && getMode() === "on") {
    recordHit(target, owner, source);
    const left = hurt(target, damage * HEALTH_PER_POINT, owner);
    if (left === undefined || left <= 0) return `${prefix} §c-${damage} §cDOWN`;
    return `${prefix} §c-${damage} §7HP §a${Math.ceil(left / HEALTH_PER_POINT)}`;
  }
  // A dummy with god mode off also loses real health (it has 100).
  if (target.typeId === DUMMY && getMode() === "on" && target.getDynamicProperty("zyd:god") === false) {
    recordHit(target, owner, source);
    system.run(() => target.isValid && hurt(target, damage, owner));
  }
  const before = stateOf(target);
  // Already down: it stays down until the reset.
  if (before.hp <= 0) return `${prefix} §cDOWN`;
  const state = { hp: Math.max(0, before.hp - damage), bullets: before.bullets + bullets };
  targets.set(target.id, state);
  if (target.typeId === DUMMY) showOnDummy(target, state, `${prefix} §c-${damage}`);
  if (state.hp <= 0) resetLater(target);
  return `${prefix} §c-${damage} §7HP ${hpText(state.hp)}`;
}

const nameOf = (target) => (target.typeId === DUMMY ? "Dummy" : (target.name ?? target.typeId.replace("minecraft:", "")));

const MOLOTOV = { kind: "fire", weapon: "Molotov" };
const burnedAt = new Map(); // entity id -> tick of the last burn

// Fire that stays on a target after it leaves the molotov.
const burning = new Map(); // entity id -> { target, until, damage, gap, owner }
let burnTimer;

function showFlames(target) {
  const molang = new MolangVariableMap();
  molang.setFloat("zyd_radius", 0.4);
  molang.setFloat("zyd_count", 6);
  molang.setFloat("zyd_r", 1);
  molang.setFloat("zyd_g", 0.45);
  molang.setFloat("zyd_b", 0.05);
  target.dimension.spawnParticle("zyd:fire", target.location, molang);
}

function burnTick() {
  for (const [id, burn] of burning) {
    const { target } = burn;
    try {
      if (system.currentTick >= burn.until || !target.isValid || stateOf(target).hp <= 0) {
        burning.delete(id);
        continue;
      }
      showFlames(target);
      // Same timer as the fire itself, so it never stacks with standing in it.
      if (system.currentTick - (burnedAt.get(id) ?? 0) < burn.gap) continue;
      burnedAt.set(id, system.currentTick);
      const damage = wholeDamage(reduced(target, "BURN", burn.damage));
      tell(burn.owner, [`§f${nameOf(target)} ${takeHit(target, damage, "§6Burn", burn.owner, MOLOTOV)}`]);
    } catch {
      burning.delete(id);
    }
  }
  if (burning.size === 0) {
    system.clearRun(burnTimer);
    burnTimer = undefined;
  }
}

function setBurning(target, ring, owner) {
  burning.set(target.id, { target, until: system.currentTick + ring.after, damage: ring.damage, gap: ring.gap, owner });
  burnTimer ??= system.runInterval(burnTick, 5);
}

export function clearBurns() {
  burning.clear();
}

/** Death puts the fire out. */
export function startBurnCleanup() {
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => burning.delete(deadEntity.id));
}

/** Everyone within reach of a point, measured to the closest part of the body. */
function targetsNear(dimension, position, radius, owner) {
  const found = [];
  for (const target of dimension.getEntities({ location: position, maxDistance: radius + 2 })) {
    try {
      if (!registers(target, owner)) continue;
      const feet = target.location;
      const y = Math.min(feet.y + 1.8, Math.max(feet.y, position.y));
      const distance = Math.hypot(feet.x - position.x, y - position.y, feet.z - position.z);
      if (distance <= radius) found.push({ target, distance, body: { x: feet.x, y: feet.y + 1, z: feet.z } });
    } catch {
      // entity without a readable body
    }
  }
  return found;
}

function tell(owner, lines) {
  if (owner?.isValid && lines.length) owner.onScreenDisplay.setActionBar(lines.join(" §8| "));
}

/** One knife hit on one target. */
export function meleeDamage(target, damage, label, owner) {
  if (!registers(target, owner)) return;
  tell(owner, [`§f${nameOf(target)} ${takeHit(target, wholeDamage(reduced(target, "BODY", damage)), `§6${label}`, owner, { kind: "knife", weapon: "Knife" })}`]);
}

/**
 * Grenade and fire damage (debug). rings: [{ radius, damage }]; the smallest
 * ring the target is inside wins. isBlocked(body) is true behind a wall.
 */
export function areaDamage(dimension, position, rings, owner, label, isBlocked, zone = "BODY") {
  const reach = Math.max(...rings.map((ring) => ring.radius));
  const lines = [];
  for (const { target, distance, body } of targetsNear(dimension, position, reach, owner)) {
    if (isBlocked?.(body)) continue;
    const ring = rings.filter((r) => distance <= r.radius).sort((a, b) => a.radius - b.radius)[0];
    if (ring.after) setBurning(target, ring, owner);
    // ring.gap: overlapping fires share one timer, so their damage never stacks.
    if (ring.gap) {
      if (system.currentTick - (burnedAt.get(target.id) ?? -ring.gap) < ring.gap) continue;
      burnedAt.set(target.id, system.currentTick);
    }
    lines.push(`§f${nameOf(target)} ${takeHit(target, wholeDamage(reduced(target, zone, ring.damage)), `§6${label}`, owner, zone === "BURN" ? MOLOTOV : { kind: "blast", weapon: label })}`);
  }
  tell(owner, lines);
}

/**
 * Flash and stun have no damage: say who was hit and for how long.
 * entries: [{ target, seconds, armor }]
 */
export function reportStatus(word, entries, owner) {
  const lines = entries.map(({ target, seconds, armor }) => {
    const info = `${seconds.toFixed(1)}s${armor ? ` §7(helmet -${armor}%)` : ""}`;
    if (target.typeId === DUMMY) {
      const label = `Dummy §f${word} ${info}`;
      target.setDynamicProperty("zyd:label", label);
      system.runTimeout(() => {
        // Only clear our own text, not a newer damage line.
        if (target.isValid && target.getDynamicProperty("zyd:label") === label) {
          const state = stateOf(target);
          if (targets.has(target.id) || state.hp < MAX_HP) showOnDummy(target, state);
          else target.setDynamicProperty("zyd:label", `Dummy ${hpText(MAX_HP)}`);
        }
      }, Math.ceil(seconds * 20));
    } else {
      target.onScreenDisplay?.setActionBar(`§f${word}`);
    }
    return `§f${nameOf(target)} ${word} ${info}`;
  });
  tell(owner, lines);
}

/** Takes the shot results of one round. Returns the text to show, or undefined. */
export function reportDamage(gun, results, owner, itemId) {
  const hits = new Map(); // entity id -> totals for this round
  for (const { entity, origin, direction, solidDistance, pierced = [] } of results) {
    if (!entity || entity.distance > solidDistance || !entity.entity.isValid) continue;
    const target = entity.entity;
    if (!registers(target, owner)) continue;
    const zone = zoneOf(target, origin.y + direction.y * entity.distance);
    const zoneScale = zone === "HEAD" ? gun.headMultiplier : zone === "LEGS" ? gun.legMultiplier : 1;
    const hit = hits.get(target.id) ?? { target, damage: 0, zones: {}, distance: entity.distance };
    const armor = armorReduction(target, zone);
    // Each block gone through before reaching the target takes some power away.
    const through = pierced.filter((p) => p.distance < entity.distance).length;
    const power = (1 - gun.penetrationDamageLoss / 100) ** through;
    hit.damage += reduced(target, zone, damageAt(gun, entity.distance) * zoneScale * power);
    hit.through = Math.max(hit.through ?? 0, through);
    hit.armor = Math.max(hit.armor ?? 0, armor);
    hit.zones[zone] = (hit.zones[zone] ?? 0) + 1;
    hits.set(target.id, hit);
  }

  const lines = [];
  for (const hit of hits.values()) {
    const crit = Math.random() * 100 < gun.critChance;
    const damage = wholeDamage(hit.damage * (crit ? gun.critMultiplier : 1));
    const zones = Object.entries(hit.zones)
      .map(([zone, count]) => (count > 1 ? `${zone} x${count}` : zone))
      .join(" ");
    const prefix = `${crit ? "§6§lCRIT! §r" : ""}§e${zones} §f${hit.distance.toFixed(1)}b${hit.armor ? ` §7(armor -${hit.armor}%)` : ""}${hit.through ? ` §d(through ${hit.through})` : ""}`;
    const bullets = Object.values(hit.zones).reduce((sum, count) => sum + count, 0);
    const text = takeHit(hit.target, damage, prefix, owner, { kind: "gun", weapon: weaponName(itemId), headshot: !!hit.zones.HEAD }, bullets);
    lines.push(text);
  }
  return lines.length ? lines.join(" §8| ") : undefined;
}
