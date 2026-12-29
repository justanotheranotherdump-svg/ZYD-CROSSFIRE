// ZYD Crossfire - scoping. "hold": hold sneak (first level).
// "toggle": tap sneak to step through the levels, then off.
import { system, world } from "@minecraft/server";
import { GUNS } from "../weapons/gun_config.js";
import { updateMovement, forgetMovement } from "./movement.js";
import { hasStunScreen, isStunned } from "./stun_screen.js";
import { getControls, onControl } from "../weapons/controls.js";
import { isReloading } from "../weapons/ammo.js";
import { sendMarker } from "./screen_title.js";

// Color codes only, so the title draws no text. RP/ui/hud_screen.json matches ON.
const ON = "§0§1§2";
const OFF = "§r§r";
const scoped = new Map(); // player id -> "fov|overlay"
const closed = new Map(); // player id -> { itemId, until }
const toggled = new Map(); // player id -> { itemId, level }
const wasSneaking = new Set();
const needsRepress = new Set(); // hold mode: release sneak before scoping again
const hazed = new Set(); // players whose title is used by the stun screen

/** Keeps this gun unscoped for the given ticks. */
export function closeScope(player, itemId, ticks) {
  closed.set(player.id, { itemId, until: system.currentTick + ticks });
  if (GUNS[itemId]?.scopeReopenAfterFire === false) {
    toggled.delete(player.id);
    if (player.isSneaking) needsRepress.add(player.id);
  }
}

// Scope on attack or interact has no release, so it always works as a toggle.
const toggles = (player, gun) => gun.scopeMode === "toggle" || getControls(player).scope !== "sneak";

/** The next zoom level, then off. */
function cycle(player, itemId, gun) {
  const level = (toggled.get(player.id)?.level ?? -1) + 1;
  if (level < gun.scopeZooms.length) toggled.set(player.id, { itemId, level });
  else toggled.delete(player.id);
}

/** True when this gun counts as scoped right now. */
export function isScoped(player, itemId) {
  const gun = GUNS[itemId];
  if (!gun?.scope || isStunned(player.id) || isReloading(player, itemId)) return false;
  const wait = closed.get(player.id);
  if (gun.scopeCloseOnFire && wait?.itemId === itemId && system.currentTick < wait.until) return false;
  return toggles(player, gun) ? toggled.get(player.id)?.itemId === itemId : player.isSneaking && !needsRepress.has(player.id);
}

/** Field of view that magnifies scopeBaseFov by the given zoom. */
function zoomFov(baseFov, zoom) {
  const half = (baseFov * Math.PI) / 360;
  return Math.round((Math.atan(Math.tan(half) / zoom) * 3600) / Math.PI) / 10;
}

function applyZoom(player, fov, zoom) {
  let note = `§bScope x${zoom} §7(FOV ${fov})`;
  try {
    player.camera.setFov({ fov });
  } catch {
    player.camera.setFov({ fov: 30 });
    note = `§cThe game refused x${zoom} (FOV ${fov}); using FOV 30`;
  }
  player.onScreenDisplay.setActionBar(note);
}

function show(player, text) {
  if (hasStunScreen(player.id)) return;
  sendMarker(player, text);
}

function update(player) {
  // After a stun, send the scope overlay again.
  if (hasStunScreen(player.id)) hazed.add(player.id);
  else if (hazed.delete(player.id)) scoped.delete(player.id);

  const itemId = player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId;
  const gun = GUNS[itemId];

  // Switching items drops a toggled scope. A new sneak press flips it.
  if (toggled.has(player.id) && toggled.get(player.id).itemId !== itemId) toggled.delete(player.id);
  const sneaking = player.isSneaking && getControls(player).scope === "sneak";
  // A stun closes the scope, and it stays closed until the stun is over.
  const stunned = isStunned(player.id);
  // Reloading closes the scope too, and it stays closed until the reload is done.
  const reloading = isReloading(player, itemId);
  if (stunned || reloading) toggled.delete(player.id);
  // A sneak pressed while the weapon is not ready is thrown away, not queued.
  const wait = closed.get(player.id);
  const notReady = stunned || reloading || (!!gun?.scopeCloseOnFire && wait?.itemId === itemId && system.currentTick < wait.until);
  if (notReady && sneaking) needsRepress.add(player.id);
  if (sneaking && !notReady && !wasSneaking.has(player.id) && gun?.scope && gun.scopeMode === "toggle") cycle(player, itemId, gun);
  if (sneaking) wasSneaking.add(player.id);
  else {
    wasSneaking.delete(player.id);
    needsRepress.delete(player.id);
  }

  const active = isScoped(player, itemId);
  updateMovement(player, gun, active);
  const level = gun && toggles(player, gun) ? (toggled.get(player.id)?.level ?? 0) : 0;
  const zoom = active ? (gun.scopeZooms[level] ?? gun.scopeZooms[0]) : 0;
  const fov = active ? zoomFov(gun.scopeBaseFov, zoom) : 0;
  const state = fov ? `${fov}|${gun.scopeOverlay}` : "";
  if (state === (scoped.get(player.id) ?? "")) return;
  if (fov) {
    applyZoom(player, fov, zoom);
    show(player, gun.scopeOverlay ? ON : OFF);
    scoped.set(player.id, state);
  } else {
    player.camera.setFov();
    show(player, OFF);
    scoped.delete(player.id);
  }
}

export function startScope() {
  onControl((player, action, itemId, repeat) => {
    const gun = GUNS[itemId];
    // Sneak is already read every tick in update().
    if (action !== "scope" || repeat || !gun.scope || getControls(player).scope === "sneak") return;
    const wait = closed.get(player.id);
    const busy = gun.scopeCloseOnFire && wait?.itemId === itemId && system.currentTick < wait.until;
    if (!busy && !isStunned(player.id) && !isReloading(player, itemId)) cycle(player, itemId, gun);
  });
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      try {
        update(player);
      } catch (error) {
        console.warn(`[ZYD Crossfire] scope: ${String(error)}`);
      }
    }
  }, 1);
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    scoped.delete(playerId);
    closed.delete(playerId);
    toggled.delete(playerId);
    wasSneaking.delete(playerId);
    needsRepress.delete(playerId);
    forgetMovement(playerId);
  });
}
