// ZYD Crossfire - test knife. Left-click: fast and weak. Right-click: heavy.
// Damage is DEBUG only, like the guns. Armor and Protection reduce it.
// All knife settings are below, in this script only.
import { system, world } from "@minecraft/server";
import { meleeDamage } from "./damage.js";
import { resolveShot } from "./ballistics.js";
import { addKnifeMark } from "../feedback/hit_marks.js";
import { KNIFE_SOUNDS, playAt } from "../feedback/sounds.js";

// ---- EDIT HERE ------------------------------------------------------------
// cooldown in ticks. mark: angle on screen (degrees), length and half width (blocks).
const LIGHT = { damage: 35, cooldown: 8, label: "Slash", angles: [35, 145], length: 0.7, width: 0.022 };
const HEAVY = { damage: 100, cooldown: 25, label: "Stab", angles: [80], length: 0.35, width: 0.045 };

const REACH = 2; // blocks from your eyes, both attacks
const MARKS = { markSeconds: 5, markLimit: 5 }; // seconds a mark stays (0 = off), most at once
// ---------------------------------------------------------------------------

const KNIFE = "zyd:knife";
const readyAt = new Map(); // player id -> tick the next attack is allowed
const swings = new Map(); // player id -> light slashes so far, to alternate the angle

const holding = (player) => player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId === KNIFE;

function attack(player, move) {
  if (system.currentTick < (readyAt.get(player.id) ?? 0)) return;
  readyAt.set(player.id, system.currentTick + move.cooldown);
  playAt(player.dimension, player.location, move === HEAVY ? KNIFE_SOUNDS.heavy : KNIFE_SOUNDS.light);
  const result = resolveShot(player, REACH, undefined, { projectile: false });
  if (result.hit.kind === "error") return;
  const { entity, solidDistance } = result;
  // A block in front of the target stops the knife.
  if (entity && entity.distance <= solidDistance) {
    playAt(player.dimension, entity.entity.location, KNIFE_SOUNDS.hit);
    meleeDamage(entity.entity, move.damage, move.label, player);
    return;
  }
  const count = swings.get(player.id) ?? 0;
  swings.set(player.id, count + 1);
  addKnifeMark(player, result, { ...move, angle: move.angles[count % move.angles.length] }, MARKS);
}

export function startKnife() {
  // The swing is used instead of entityHitEntity, so both attacks use our reach.
  world.afterEvents.playerSwingStart.subscribe(({ player, heldItemStack, swingSource }) => {
    if (heldItemStack?.typeId !== KNIFE) return;
    if (swingSource === "Attack" || swingSource === "Mine") attack(player, LIGHT);
  });
  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    if (itemStack.typeId === KNIFE && holding(source)) attack(source, HEAVY);
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    readyAt.delete(playerId);
    swings.delete(playerId);
  });
}
