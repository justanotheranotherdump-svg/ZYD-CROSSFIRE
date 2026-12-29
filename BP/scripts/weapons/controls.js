// ZYD Crossfire - which button shoots, scopes and reloads, saved per player.
// Buttons: attack (left-click), interact (right-click), sneak.
// Reload can also be sneak + a button, or a double sneak.
import { system, world } from "@minecraft/server";
import { GUNS } from "./gun_config.js";

const PROPERTY = "zyd:controls";
export const BUTTONS = ["interact", "attack", "sneak"];
export const RELOAD_BUTTONS = ["sneak_attack", "sneak_interact", "double_sneak", "attack", "interact", "sneak"];
export const DEFAULTS = { shoot: "interact", scope: "sneak", reload: "sneak_attack" };
const DOUBLE_SNEAK_TICKS = 8; // longest gap between the two presses

const handlers = [];
const lastSwing = new Map(); // player id -> tick
const sneaking = new Set();
const lastSneak = new Map(); // player id -> tick

export function getControls(player) {
  try {
    return { ...DEFAULTS, ...JSON.parse(player.getDynamicProperty(PROPERTY) ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export const setControls = (player, controls) => player.setDynamicProperty(PROPERTY, JSON.stringify(controls));

/** handler(player, action, itemId, repeat) runs when a bound button is pressed. */
export const onControl = (handler) => handlers.push(handler);

/** True when this button, pressed right now, means "reload" instead of its usual action. */
export const isReloadCombo = (player, button) => player.isSneaking && getControls(player).reload === `sneak_${button}`;

const emit = (player, action, itemId, repeat) => {
  for (const handler of handlers) handler(player, action, itemId, repeat);
};

// repeat = a held left-click on a block swinging again, not a new click
function press(player, button, itemId, repeat = false) {
  if (!GUNS[itemId]) return;
  if (isReloadCombo(player, button)) return emit(player, "reload", itemId, repeat);
  const controls = getControls(player);
  for (const action of Object.keys(DEFAULTS)) {
    if (controls[action] === button) emit(player, action, itemId, repeat);
  }
}

const heldId = (player) => player.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId;

export function startControls() {
  world.afterEvents.playerSwingStart.subscribe(({ player, heldItemStack, swingSource }) => {
    if (swingSource !== "Attack" && swingSource !== "Mine") return;
    const repeat = system.currentTick - (lastSwing.get(player.id) ?? -100) <= 6 && swingSource === "Mine";
    lastSwing.set(player.id, system.currentTick);
    press(player, "attack", heldItemStack?.typeId, repeat);
  });
  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => press(source, "interact", itemStack.typeId));
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      if (!player.isSneaking) sneaking.delete(player.id);
      else if (!sneaking.has(player.id)) {
        sneaking.add(player.id);
        const itemId = heldId(player);
        press(player, "sneak", itemId);
        const double = system.currentTick - (lastSneak.get(player.id) ?? -100) <= DOUBLE_SNEAK_TICKS;
        // After a double press, the next press starts a new pair.
        if (double) lastSneak.delete(player.id);
        else lastSneak.set(player.id, system.currentTick);
        if (double && GUNS[itemId] && getControls(player).reload === "double_sneak") emit(player, "reload", itemId, false);
      }
    }
  }, 1);
}
