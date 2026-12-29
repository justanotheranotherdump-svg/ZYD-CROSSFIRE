// ZYD Crossfire - /zyd:gunmenu, for operators who also have the tag "op".
import { system, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ActionFormData, ModalFormData, FormCancelationReason } from "@minecraft/server-ui";
import { BUTTONS, RELOAD_BUTTONS, getControls, setControls } from "../weapons/controls.js";

const NAMES = {
  interact: "Interact (right-click)",
  attack: "Attack (left-click)",
  sneak: "Sneak",
  sneak_attack: "Sneak + Attack (left-click)",
  sneak_interact: "Sneak + Interact (right-click)",
  double_sneak: "Double sneak",
};
// Each line: setting, name, explanation. The text is added as its own lines
// because some dark-mode packs (NanoBits) hide the names of dropdowns.
const ACTIONS = [
  ["shoot", "SHOOT", "The button that fires your gun."],
  ["scope", "SCOPE", "The button that aims down the scope (sniper and other scoped guns)."],
  ["reload", "RELOAD", "Sneak + Attack: crouch, then left-click.\nSneak + Interact: crouch, then right-click.\nDouble sneak: press crouch twice quickly."],
];
const HELP =
  "§7Pick a button for each action, then press Save.\n" +
  "§fAttack§7 = left-click (the hit button).\n" +
  "§fInteract§7 = right-click (the use button).\n" +
  "§fSneak§7 = crouch (Shift on PC).\n" +
  "§7An empty gun also reloads by itself.";

/** A form can't open while chat is still closing, so try for a few seconds. */
async function show(player, form) {
  for (let i = 0; i < 20; i++) {
    const response = await form.show(player);
    if (response.cancelationReason !== FormCancelationReason.UserBusy) return response;
    await system.waitTicks(5);
  }
}

async function mainMenu(player) {
  const form = new ActionFormData().title("Gun Menu").button("Controls").button("Back");
  const response = await show(player, form);
  if (response?.selection === 0) await controlsMenu(player);
}

async function controlsMenu(player) {
  const current = getControls(player);
  const form = new ModalFormData().title("Controls").header("§l§6GUN CONTROLS").label(HELP).divider();
  const choices = (key) => (key === "reload" ? RELOAD_BUTTONS : BUTTONS);
  for (const [key, name, info] of ACTIONS) {
    form.label(`§l§e${name}§r\n§7${info}`);
    form.dropdown(name, choices(key).map((b) => NAMES[b]), { defaultValueIndex: choices(key).indexOf(current[key]) });
  }
  const response = await show(player, form.submitButton("Save"));
  if (!response || response.canceled) return mainMenu(player);

  const chosen = {};
  // Text lines can leave empty entries in formValues; dropdowns give numbers.
  const picked = response.formValues.filter((value) => typeof value === "number");
  ACTIONS.forEach(([key], index) => (chosen[key] = choices(key)[picked[index]]));
  if (new Set(Object.values(chosen)).size < ACTIONS.length) {
    player.sendMessage("§cEach action needs its own button. Nothing was saved.");
    return controlsMenu(player);
  }
  setControls(player, chosen);
  player.sendMessage("§aControls saved");
  if (chosen.reload === `sneak_${chosen.shoot}`) player.sendMessage("§eSneaking now reloads instead of starting to fire.");
  return mainMenu(player);
}

export function startGunMenu() {
  system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    customCommandRegistry.registerCommand(
      {
        name: "zyd:gunmenu",
        description: "ZYD gun menu",
        permissionLevel: CommandPermissionLevel.GameDirectors, // hidden from non-operators
        cheatsRequired: false,
      },
      ({ sourceEntity }) => {
        if (sourceEntity?.typeId !== "minecraft:player" || !sourceEntity.hasTag("op")) {
          return { status: CustomCommandStatus.Failure, message: "You need the tag \"op\"" };
        }
        system.run(() => mainMenu(sourceEntity).catch((error) => console.warn(`[ZYD Crossfire] gun menu: ${String(error)}`)));
        return { status: CustomCommandStatus.Success };
      }
    );
  });
}
