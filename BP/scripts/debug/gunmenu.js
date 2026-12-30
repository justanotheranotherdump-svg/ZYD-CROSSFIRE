// ZYD Crossfire - /zyd:gunmenu, for operators who also have the tag "op".
import { system, world, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";
import { ActionFormData, ModalFormData, FormCancelationReason } from "@minecraft/server-ui";
import { BUTTONS, RELOAD_BUTTONS, getControls, setControls } from "../weapons/controls.js";
import { DEFAULT_RANGE, RANGE_LIMITS, RANGE_PROPERTY } from "../feedback/sounds.js";
import { SMOKE_STYLES, SMOKE_STYLE_PROPERTY, SMOKE_SIZE_PROPERTY } from "../feedback/throwable_effects.js";
import { THROWABLES, SMOKE_SIZES } from "../weapons/throwable_config.js";
import { FEED_PROPERTY, applyDeathMessageRule, feedEnabled } from "../feedback/kill_feed.js";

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
// NanoBits' resource pack draws a form dark when its title carries this tag.
const DARK = "§n§a§n§o§r§f";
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
  const form = new ActionFormData().title(`${DARK}Gun Menu`).button("Controls").button("Sounds, Smoke & Messages").button("Back");
  const response = await show(player, form);
  if (response?.selection === 0) await controlsMenu(player);
  else if (response?.selection === 1) await soundMenu(player);
}

// These settings are for the whole world, not just for one player.
async function soundMenu(player) {
  const form = new ModalFormData()
    .title(`${DARK}Sounds, Smoke & Messages`)
    .header("§l§6SOUNDS, SMOKE & MESSAGES")
    .label("§7These settings are for the whole world.\n§7Change what you like, then press Save.")
    .divider()
    .slider("Gunshot range (blocks)", ...RANGE_LIMITS, { valueStep: 1, defaultValue: world.getDynamicProperty(RANGE_PROPERTY) ?? DEFAULT_RANGE })
    .toggle("Kill messages in chat", { defaultValue: feedEnabled() })
    .label("§l§eSMOKE STYLE")
    .dropdown("Smoke style", ["Campfire (stays in place)", "Vanilla campfire (rises)", "ZYD cloud", "ZYD soft solid"], {
      defaultValueIndex: SMOKE_STYLES.indexOf(world.getDynamicProperty(SMOKE_STYLE_PROPERTY) ?? THROWABLES.smoke.style),
    })
    .label("§l§eSMOKE SIZE")
    .dropdown("Smoke size", Object.keys(SMOKE_SIZES).map((s) => s[0].toUpperCase() + s.slice(1)), {
      defaultValueIndex: Object.keys(SMOKE_SIZES).indexOf(world.getDynamicProperty(SMOKE_SIZE_PROPERTY) ?? THROWABLES.smoke.size),
    })
    .submitButton("Save");
  const response = await show(player, form);
  if (!response || response.canceled) return mainMenu(player);
  // Text lines can leave empty entries in formValues.
  const [range, feed, smoke, size] = response.formValues.filter((value) => typeof value === "number" || typeof value === "boolean");
  world.setDynamicProperty(SMOKE_SIZE_PROPERTY, Object.keys(SMOKE_SIZES)[size]);
  world.setDynamicProperty(SMOKE_STYLE_PROPERTY, SMOKE_STYLES[smoke]);
  world.setDynamicProperty(RANGE_PROPERTY, range);
  world.setDynamicProperty(FEED_PROPERTY, feed);
  applyDeathMessageRule();
  player.sendMessage("§aSettings saved");
  return mainMenu(player);
}

async function controlsMenu(player) {
  const current = getControls(player);
  const form = new ModalFormData().title(`${DARK}Controls`).header("§l§6GUN CONTROLS").label(HELP).divider();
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
