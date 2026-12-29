// ZYD Crossfire - "who killed who" chat messages for player deaths.
// The death event does not say which weapon it was, so damage.js records
// every real hit here first.
import { system, world } from "@minecraft/server";

export const FEED_PROPERTY = "zyd:kill_feed"; // set in /zyd:gunmenu
const CREDIT_TICKS = 100; // a fall or lava death within 5s of a hit still counts
const ANNOUNCE_DUMMY = true; // lets you test the messages alone
// Names come from the item id (zyd:burst_rifle -> Burst Rifle). Override here.
const WEAPON_NAMES = {};

const lastHits = new Map(); // victim id -> hit

export const feedEnabled = () => world.getDynamicProperty(FEED_PROPERTY) ?? true;

export const weaponName = (itemId) =>
  WEAPON_NAMES[itemId] ?? itemId.replace("zyd:", "").split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

/** source: { kind: "gun" | "knife" | "blast" | "fire", weapon, headshot } */
export function recordHit(victim, owner, source) {
  if (!source) return;
  let ownerId, ownerName;
  try {
    ownerId = owner?.id;
    ownerName = owner?.name;
  } catch {
    // the attacker has left
  }
  lastHits.set(victim.id, { ...source, ownerId, ownerName, tick: system.currentTick });
}

/** Turns the vanilla death messages off while ours are on. */
export function applyDeathMessageRule() {
  world.gameRules.showDeathMessages = !feedEnabled();
}

const CAUSES = { fall: "fall damage", lava: "lava", void: "the void", drowning: "drowning", fire: "fire", fireTick: "fire", entityExplosion: "explosion", blockExplosion: "explosion" };
const VERBS = { knife: "was knifed by", blast: "was blown up by", fire: "burned to death by" };

function lineFor(victimId, victim, hit, damageSource) {
  const name = `§c${victim}§r`;
  if (hit?.ownerName) {
    const tag = `§7(${hit.weapon})`;
    if (hit.ownerId === victimId) return `${name} ${hit.kind === "fire" ? "burned themselves" : "blew themselves up"} ${tag}`;
    const verb = VERBS[hit.kind] ?? (hit.headshot ? "was headshot by" : "killed by");
    return `${name} ${verb} §e${hit.ownerName}§r ${tag}`;
  }
  const attacker = damageSource?.damagingEntity;
  try {
    if (attacker?.typeId === "minecraft:player" && attacker.id !== victimId) return `${name} killed by §e${attacker.name}`;
    if (attacker && attacker.typeId !== "minecraft:player") return `${name} died §7(mob)`;
  } catch {
    // the attacker is gone
  }
  const cause = CAUSES[damageSource?.cause];
  return cause ? `${name} died §7(${cause})` : `${name} died`;
}

export function startKillFeed() {
  system.run(applyDeathMessageRule);
  world.afterEvents.entityDie.subscribe(({ deadEntity, damageSource }) => {
    const id = deadEntity?.id;
    const recorded = lastHits.get(id);
    lastHits.delete(id);
    try {
      const isPlayer = deadEntity.typeId === "minecraft:player";
      const hit = recorded && system.currentTick - recorded.tick <= CREDIT_TICKS ? recorded : undefined;
      if (!isPlayer && !(ANNOUNCE_DUMMY && deadEntity.typeId === "zyd:dummy" && hit)) return;
      if (!feedEnabled()) return;
      world.sendMessage(lineFor(id, isPlayer ? deadEntity.name : "Dummy", hit, damageSource));
    } catch (error) {
      console.warn(`[ZYD Crossfire] kill feed: ${String(error)}`);
    }
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => lastHits.delete(playerId));
}
