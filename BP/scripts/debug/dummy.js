// ZYD Crossfire - a newly spawned test dummy turns to face the nearest player.
import { system, world } from "@minecraft/server";
import { ARMOR_REDUCTION } from "../weapons/armor_config.js";

const SLOTS = [["head", "helmet"], ["chest", "chestplate"], ["legs", "leggings"], ["feet", "boots"]];

/**
 * /scriptevent zyd:dummy <set> [protection 0-4]
 * Looking at a dummy: changes that one. Otherwise: spawns one 3 blocks ahead.
 */
function spawnArmored(player, set, level) {
  if (set !== "none" && !Object.hasOwn(ARMOR_REDUCTION, set)) {
    player.sendMessage(`§cUse none, ${Object.keys(ARMOR_REDUCTION).join(", ")}`);
    return;
  }
  const [seen] = player.getEntitiesFromViewDirection({ maxDistance: 8, type: "zyd:dummy" });
  let dummy = seen?.entity;
  if (!dummy) {
    const view = player.getViewDirection();
    const flat = Math.hypot(view.x, view.z) || 1;
    const at = player.location;
    const spot = { x: at.x + (view.x / flat) * 3, y: at.y, z: at.z + (view.z / flat) * 3 };
    dummy = player.dimension.spawnEntity("zyd:dummy", spot);
  }
  const protection = set === "none" ? 0 : Math.min(4, Math.max(0, Math.trunc(level) || 0));
  dummy.setDynamicProperty("zyd:armor", set === "none" ? undefined : set);
  dummy.setDynamicProperty("zyd:protection", protection);
  for (const [slot, piece] of SLOTS) {
    try {
      dummy.runCommand(`replaceitem entity @s slot.armor.${slot} 0 ${set === "none" ? "air" : `${set}_${piece}`}`);
    } catch (error) {
      console.warn(`[ZYD Crossfire] dummy armor: ${String(error)}`);
    }
  }
  player.sendMessage(`§7Dummy armor: ${set}${protection ? `, Protection ${protection}` : ""}`);
}

/** /scriptevent zyd:dummy_god on|off - for the dummy you are looking at. */
function setGodMode(player, value) {
  if (value !== "on" && value !== "off") return player.sendMessage("§cUse on or off");
  const [seen] = player.getEntitiesFromViewDirection({ maxDistance: 8, type: "zyd:dummy" });
  if (!seen) return player.sendMessage("§cLook at a dummy first");
  seen.entity.triggerEvent(value === "on" ? "zyd:set_invulnerable" : "zyd:set_vulnerable");
  seen.entity.setDynamicProperty("zyd:god", value === "on");
  player.sendMessage(`§7Dummy god mode: ${value}`);
}

function faceNearestPlayer(dummy, announce) {
  if (!dummy.isValid) return;
  const at = dummy.location;
  const [player] = dummy.dimension.getPlayers({ location: at, closest: 1 });
  if (!player) return;
  let yaw = (Math.atan2(-(player.location.x - at.x), player.location.z - at.z) * 180) / Math.PI;
  if (yaw < 0) yaw += 360;
  dummy.teleport(at, { rotation: { x: 0, y: yaw } });
  if (announce) player.sendMessage(`§7Dummy turned to face you (yaw ${Math.round(yaw)})`);
}

const TAG_DISTANCE = 32; // blocks: how far away looking at a dummy shows its tag
const TAG_TICKS = 4;

/** The name tag is only filled in while a player is looking at the dummy. */
function updateTags() {
  const watched = new Set();
  const dimensions = new Map();
  for (const player of world.getAllPlayers()) {
    dimensions.set(player.dimension.id, player.dimension);
    try {
      // The first hit only; a wall in front also hides the tag.
      const [hit] = player.getEntitiesFromViewDirection({ maxDistance: TAG_DISTANCE });
      if (!hit) continue;
      const wall = player.getBlockFromViewDirection({ maxDistance: hit.distance });
      if (!wall) watched.add(hit.entity.id);
    } catch {
      // unloaded chunk
    }
  }
  for (const dimension of dimensions.values()) {
    for (const dummy of dimension.getEntities({ type: "zyd:dummy" })) {
      // Dummies placed before this setting existed start as invincible.
      if (dummy.getDynamicProperty("zyd:god") === undefined) {
        dummy.triggerEvent("zyd:set_invulnerable");
        dummy.setDynamicProperty("zyd:god", true);
      }
      const text = watched.has(dummy.id) ? (dummy.getDynamicProperty("zyd:label") ?? "Dummy §a100/100") : "";
      if (dummy.nameTag !== text) dummy.nameTag = text;
    }
  }
}

export function startDummy() {
  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
      if (sourceEntity?.typeId !== "minecraft:player") return;
      if (id === "zyd:dummy_god") return setGodMode(sourceEntity, message.trim().toLowerCase());
      if (id !== "zyd:dummy") return;
      try {
        const [set, level] = message.trim().toLowerCase().split(/\s+/);
        spawnArmored(sourceEntity, set || "none", Number(level));
      } catch (error) {
        sourceEntity.sendMessage(`§cCould not spawn the dummy: ${error?.message ?? error}`);
      }
    },
    { namespaces: ["zyd"] }
  );
  system.runInterval(updateTags, TAG_TICKS);
  world.afterEvents.entitySpawn.subscribe(({ entity }) => {
    if (!entity.isValid || entity.typeId !== "zyd:dummy") return;
    system.run(() => faceNearestPlayer(entity, true));
    system.runTimeout(() => faceNearestPlayer(entity, false), 10); // once more after it settles
  });
}
