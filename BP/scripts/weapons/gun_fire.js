// ZYD Crossfire - firing the guns: trigger input, fire modes, spread, recoil.
import { system, world } from "@minecraft/server";
import { GUNS, triggerGap } from "./gun_config.js";
import { resolveShot } from "./ballistics.js";
import { nextSpread, offsetAim, scatter } from "./gun_spread.js";
import { patternOffset } from "./spray_patterns.js";
import { reportDamage } from "./damage.js";
import { canFire, useRound, ammoText } from "./ammo.js";
import { getControls, isReloadCombo, onControl } from "./controls.js";
import { startHoldFire, stopHoldFire } from "./fire_control.js";
import { drawLineOfSight } from "../feedback/los_tracer.js";
import { addHitMark } from "../feedback/hit_marks.js";
import { closeScope, isScoped } from "../feedback/scope.js";
import { actionBarLine } from "../feedback/shot_text.js";
import { playShot } from "../feedback/sounds.js";
import { isStunned } from "../feedback/stun_screen.js";

const RANGE = 100; // blocks
// Spread in degrees while a stun grenade is in effect. Grounded: exactly this.
// Mid air: the jump spread plus this. Lives here so this file stays self-contained.
const STUN_SPREAD = 4;
const lastShotTick = new Map(); // player id -> tick

/** Pulls the trigger of the held gun, if this button is the shoot button. */
export function pullTrigger(player, { repeat = false, button = "interact" } = {}) {
  if (!player?.isValid) return;
  const itemId = heldItem(player)?.typeId;
  const gun = GUNS[itemId];
  if (!gun || getControls(player).shoot !== button) return;
  // Sneak + this button is the reload control. Held automatic fire is not cut off.
  if (!repeat && isReloadCombo(player, button)) return;
  // Several events land on one click, and the fire rate limits the rest.
  const tick = system.currentTick;
  if (tick - (lastShotTick.get(player.id) ?? -100) < triggerGap(gun)) return;
  lastShotTick.set(player.id, tick);
  try {
    fireGun(player, itemId, gun);
  } catch (error) {
    player.onScreenDisplay.setActionBar(`§cShot failed: ${error?.name ?? "Error"}`);
  }
}

/** One trigger pull of a gun: a single round or a burst. */
function fireGun(player, itemId, gun) {
  if (!canFire(player, itemId)) return; // empty or reloading
  const scoped = isScoped(player, itemId); // read before firing closes it
  if (gun.scopeCloseOnFire) closeScope(player, itemId, triggerGap(gun));
  fireRound(player, itemId, gun, scoped);
  const rounds = gun.fireMode === "burst" ? gun.burstCount : 1;
  for (let i = 1; i < rounds; i++) {
    system.runTimeout(() => {
      // Switching items cancels the rest of the burst.
      if (player.isValid && heldItem(player)?.typeId === itemId) fireRound(player, itemId, gun, scoped);
    }, i * gun.burstInterval);
  }
}

function fireRound(player, itemId, gun, scoped) {
  if (!useRound(player, itemId)) return;
  const reduce = (percent) => 1 - percent / 100;
  const mode = reduce(gun.fireMode === "single" ? gun.singleReduce : gun.fireMode === "burst" ? gun.burstReduce : 0);
  const sneaking = player.isSneaking;
  const sneakReduce = scoped && gun.scopedSneakSpreadReduce > 0 ? gun.scopedSneakSpreadReduce : gun.sneakSpreadReduce;
  const stance = sneaking ? reduce(sneakReduce) : 1;
  const { spread: bloom, shot } = nextSpread(player.id, itemId, gun);
  const airborne = gun.airSpread > 0 && !player.isOnGround;
  const accurate = scoped && gun.scopedAccurate && !airborne;
  const usePattern = gun.spreadPattern !== "none";
  const unscoped = scoped ? 0 : gun.unscopedSpread;
  let spread;
  if (airborne) {
    // Starts at airSpread, then grows like normal. No sneak or mode reduction.
    spread = gun.airSpread + Math.max(0, bloom - gun.spread) + unscoped;
  } else if (accurate) {
    spread = 0;
  } else {
    // With a pattern, the only randomness is patternJitter.
    spread = ((usePattern ? gun.patternJitter : bloom * mode) + unscoped) * stance;
  }
  // Stunned by a stun grenade: the cone is pinned, so crouching, fire mode and
  // bloom stop mattering until the stun is over. In mid air the stun stacks on
  // top of the jump penalty instead of replacing it.
  if (isStunned(player.id)) spread = airborne ? spread + STUN_SPREAD : STUN_SPREAD;
  const pelletSpread = accurate ? 0 : gun.pelletSpread * stance;
  const shake = gun.shake * mode * (sneaking ? reduce(gun.sneakShakeReduce) : 1);
  const offset = patternOffset(gun.spreadPattern, shot);
  const size = gun.patternScale * mode * (airborne ? 1 : stance);
  const view = offsetAim(player.getViewDirection(), offset.yaw * size, offset.pitch * size);
  let result;
  const results = [];
  for (let i = 0; i < gun.pellets; i++) {
    result = resolveShot(player, RANGE, scatter(view, spread + pelletSpread), { penetration: gun.penetration });
    if (result.hit.kind === "error") continue;
    if (gun.trail) drawLineOfSight(player, result);
    addHitMark(player, result, gun);
    results.push(result);
  }
  if (shake > 0) {
    player.runCommand(`camerashake add @s ${shake.toFixed(3)} ${gun.shakeSeconds} rotational`);
  }
  const damage = reportDamage(gun, results, player, itemId);
  playShot(player, itemId, results);
  player.onScreenDisplay.setActionBar(`${damage ?? actionBarLine(result)} §8| ${ammoText(player, itemId)}`);
}

/** The item in the player's main hand, or undefined. */
function heldItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");
  } catch {
    return undefined;
  }
}

export function startGunFire() {
  // Shooting bound to attack or sneak.
  onControl((player, action, itemId) => {
    const button = getControls(player).shoot;
    if (action !== "shoot" || button === "interact") return;
    pullTrigger(player, { button });
    // Sneak can be held, so automatic and burst guns keep firing. A click cannot.
    if (button !== "sneak" || GUNS[itemId].fireMode === "single") return;
    startHoldFire(player, (p) => pullTrigger(p, { repeat: true, button }), {
      intervalTicks: triggerGap(GUNS[itemId]),
      holding: (p) => p.isSneaking && heldItem(p)?.typeId === itemId,
    });
  });

  world.afterEvents.playerInteractWithBlock.subscribe(({ player }) => pullTrigger(player));
  world.afterEvents.playerInteractWithEntity.subscribe(({ player }) => pullTrigger(player));
  world.afterEvents.itemUse.subscribe(({ source }) => pullTrigger(source));

  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    const gun = GUNS[itemStack.typeId];
    if (!gun || getControls(source).shoot !== "interact" || isReloadCombo(source, "interact")) return;
    if (gun.fireMode === "single") {
      pullTrigger(source); // one pull per press
      return;
    }
    startHoldFire(source, (player) => pullTrigger(player, { repeat: true }), {
      intervalTicks: triggerGap(gun),
      holding: (player) => heldItem(player)?.typeId === itemStack.typeId,
    });
  });
  world.afterEvents.itemStopUse.subscribe(({ source }) => stopHoldFire(source.id));
  world.afterEvents.itemCompleteUse.subscribe(({ source }) => stopHoldFire(source.id));

  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    lastShotTick.delete(playerId);
    stopHoldFire(playerId);
  });
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId === "minecraft:player") stopHoldFire(deadEntity.id);
  });
}
