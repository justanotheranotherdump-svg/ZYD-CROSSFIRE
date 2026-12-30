// ZYD Crossfire - magazines and reloading for the test guns.
// Every gun has its own magazine and reserve. They stay with that gun when it
// is dropped or given away, and are saved with the world.
// Reload: automatic when the magazine is empty (also once you get ammo later),
// or the reload control (/zyd:gunmenu).
// /scriptevent zyd:ammo normal | infinite | infinite_mag | refill | give
import { playSelf } from "../feedback/sounds.js";
import { ItemStack, system, world } from "@minecraft/server";
import { AMMO, ammoItem } from "./ammo_config.js";
import { onControl } from "./controls.js";

const MODE_PROPERTY = "zyd:ammo_mode";
const GIVE_MAGAZINES = 4; // spare magazines from "give"
const ID = "zyd:gun_id"; // on the item: which saved ammo belongs to this gun
const SAVED = "zyd:gun_ammo:"; // world property prefix + gun id
const cache = new Map(); // gun id -> { mag, reserve }
const shown = new Map(); // player id -> gun id last seen in hand
const reloads = new Map(); // player id -> { player, itemId, gunId, start, end }
let timer;

const modeOf = (player) => player.getDynamicProperty(MODE_PROPERTY) ?? "normal";
const container = (player) => player.getComponent("minecraft:inventory")?.container;
const heldId = (player) => player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId;

/**
 * The id of the gun in hand, given one the first time it is seen. Ammo is saved
 * under this id in the world, so shooting never has to rewrite the held item
 * (which could interrupt holding the trigger).
 */
function gunIdOf(player) {
  const slot = container(player)?.getSlot(player.selectedSlotIndex);
  if (!slot?.hasItem() || !AMMO[slot.typeId]) return undefined;
  let id = slot.getDynamicProperty(ID);
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
    slot.setDynamicProperty(ID, id);
  }
  return id;
}

/** { mag, reserve } of one gun. A new gun is full. */
function stateOf(gunId, itemId) {
  let state = cache.get(gunId);
  if (state) return state;
  try {
    state = JSON.parse(world.getDynamicProperty(SAVED + gunId) ?? "null");
  } catch {
    state = undefined;
  }
  state ??= { mag: AMMO[itemId].mag, reserve: AMMO[itemId].reserve };
  cache.set(gunId, state);
  return state;
}

function save(gunId, state) {
  cache.set(gunId, state);
  world.setDynamicProperty(SAVED + gunId, JSON.stringify(state));
}

function spare(player, type) {
  const bag = container(player);
  let total = 0;
  for (let i = 0; bag && i < bag.size; i++) {
    const item = bag.getItem(i);
    if (item?.typeId === ammoItem(type)) total += item.amount;
  }
  return total;
}

function takeSpare(player, type, wanted) {
  const bag = container(player);
  let taken = 0;
  for (let i = 0; bag && i < bag.size && taken < wanted; i++) {
    const item = bag.getItem(i);
    if (item?.typeId !== ammoItem(type)) continue;
    const use = Math.min(item.amount, wanted - taken);
    if (use === item.amount) bag.setItem(i, undefined);
    else {
      item.amount -= use;
      bag.setItem(i, item);
    }
    taken += use;
  }
  return taken;
}

export function ammoText(player, itemId) {
  const gun = AMMO[itemId];
  const gunId = gun && gunIdOf(player);
  if (!gunId) return "";
  const mode = modeOf(player);
  const state = stateOf(gunId, itemId);
  const loaded = mode === "infinite_mag" ? "∞" : state.mag;
  if (mode !== "normal") return `§eAmmo §f${loaded}/∞`;
  // One total: the gun's own reserve plus the ammo items you carry. Only the
  // gun's own reserve goes with it when dropped; the items stay with you.
  return `§eAmmo §f${loaded}/${state.reserve + spare(player, gun.type)}`;
}

/** True when there is something to reload with. */
const hasSupply = (player, gun, state) => modeOf(player) !== "normal" || state.reserve > 0 || spare(player, gun.type) > 0;

const clickedAt = new Map(); // player id -> tick of the last empty click

export function startReload(player, itemId) {
  const gun = AMMO[itemId];
  const gunId = gun && heldId(player) === itemId ? gunIdOf(player) : undefined;
  if (!gunId || reloads.get(player.id)?.gunId === gunId) return;
  const state = stateOf(gunId, itemId);
  if (modeOf(player) === "infinite_mag" || state.mag >= gun.mag) return;
  if (!hasSupply(player, gun, state)) {
    // Held automatic fire asks every few ticks; click at most twice a second.
    if (system.currentTick - (clickedAt.get(player.id) ?? -10) >= 10) {
      clickedAt.set(player.id, system.currentTick);
      playSelf(player, "empty");
    }
    player.onScreenDisplay.setActionBar(`§cNo ammo left §8| ${ammoText(player, itemId)}`);
    return;
  }
  const start = system.currentTick;
  reloads.set(player.id, { player, itemId, gunId, start, end: start + Math.round(gun.reload * 20) });
  playSelf(player, "reloadStart");
  timer ??= system.runInterval(tick, 2);
}

/** True while the held gun is being reloaded. */
export const isReloading = (player, itemId) => reloads.get(player.id)?.itemId === itemId;

/** True when the gun may fire now. An empty magazine starts a reload. */
export function canFire(player, itemId) {
  if (!AMMO[itemId]) return true;
  const gunId = gunIdOf(player);
  if (!gunId || reloads.get(player.id)?.gunId === gunId) return false;
  if (modeOf(player) === "infinite_mag" || stateOf(gunId, itemId).mag > 0) return true;
  startReload(player, itemId);
  return false;
}

/** Uses one round. False when there is nothing to fire. */
export function useRound(player, itemId) {
  if (!canFire(player, itemId)) return false;
  if (!AMMO[itemId] || modeOf(player) === "infinite_mag") return true;
  const gunId = gunIdOf(player);
  const state = stateOf(gunId, itemId);
  save(gunId, { ...state, mag: state.mag - 1 });
  if (state.mag === 1) system.run(() => player.isValid && startReload(player, itemId));
  return true;
}

/** Fills the magazine from the gun's reserve, then from ammo items. */
function finish(player, itemId, gunId) {
  const gun = AMMO[itemId];
  const state = stateOf(gunId, itemId);
  let { mag, reserve } = state;
  const need = gun.mag - mag;
  if (modeOf(player) !== "normal") mag = gun.mag;
  else {
    const own = Math.min(need, reserve);
    reserve -= own;
    mag += own + takeSpare(player, gun.type, need - own);
  }
  save(gunId, { mag, reserve });
  playSelf(player, "reloadEnd");
  player.onScreenDisplay.setActionBar(`§aReloaded §8| ${ammoText(player, itemId)}`);
}

function tick() {
  for (const [id, reload] of reloads) {
    const { player, itemId, gunId, start, end } = reload;
    try {
      // Switching weapons or dying cancels the reload.
      if (!player.isValid || heldId(player) !== itemId || gunIdOf(player) !== gunId) {
        reloads.delete(id);
        continue;
      }
      if (system.currentTick >= end) {
        reloads.delete(id);
        finish(player, itemId, gunId);
        continue;
      }
      const done = Math.floor(((system.currentTick - start) / (end - start)) * 20);
      const left = ((end - system.currentTick) / 20).toFixed(1);
      player.onScreenDisplay.setActionBar(`§eReloading §a${"|".repeat(done)}§8${"|".repeat(20 - done)} §f${left}s`);
    } catch {
      reloads.delete(id);
    }
  }
  if (reloads.size === 0) {
    system.clearRun(timer);
    timer = undefined;
  }
}

/**
 * Shows a gun's ammo when you take it out, and reloads an empty gun by itself
 * as soon as there is ammo for it.
 */
function watchHeld() {
  for (const player of world.getAllPlayers()) {
    try {
      const gunId = gunIdOf(player);
      if (!gunId) {
        shown.delete(player.id);
        continue;
      }
      const itemId = heldId(player);
      if (shown.get(player.id) !== gunId) {
        shown.set(player.id, gunId);
        player.onScreenDisplay.setActionBar(ammoText(player, itemId));
      }
      const state = stateOf(gunId, itemId);
      if (state.mag === 0 && hasSupply(player, AMMO[itemId], state)) startReload(player, itemId);
    } catch {
      // player still loading or dying
    }
  }
}

function command(player, value) {
  if (value === "refill") {
    const itemId = heldId(player);
    const gunId = gunIdOf(player);
    if (!gunId) return "§cHold a gun first";
    save(gunId, { mag: AMMO[itemId].mag, reserve: AMMO[itemId].reserve });
    reloads.delete(player.id);
    return `§aRefilled §8| ${ammoText(player, itemId)}`;
  }
  if (value === "give") {
    const gun = AMMO[heldId(player)];
    if (!gun) return "§cHold a gun first";
    let left = gun.mag * GIVE_MAGAZINES;
    const total = left;
    while (left > 0) {
      container(player).addItem(new ItemStack(ammoItem(gun.type), Math.min(64, left)));
      left -= 64;
    }
    return `§aGiven ${total} ${gun.type.replace("_", " ")} rounds`;
  }
  if (!["normal", "infinite", "infinite_mag"].includes(value)) return "§cUse normal, infinite, infinite_mag, refill or give";
  player.setDynamicProperty(MODE_PROPERTY, value);
  reloads.delete(player.id);
  return `§aAmmo mode: ${value}`;
}

export function startAmmo() {
  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
      if (id !== "zyd:ammo" || sourceEntity?.typeId !== "minecraft:player") return;
      sourceEntity.sendMessage(command(sourceEntity, message.trim().toLowerCase()));
    },
    { namespaces: ["zyd"] }
  );
  onControl((player, action, itemId, repeat) => {
    if (action === "reload" && !repeat) startReload(player, itemId);
  });
  system.runInterval(watchHeld, 2);
  const forget = (id) => {
    shown.delete(id);
    reloads.delete(id);
  };
  world.afterEvents.playerLeave.subscribe(({ playerId }) => forget(playerId));
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => forget(deadEntity.id));
}