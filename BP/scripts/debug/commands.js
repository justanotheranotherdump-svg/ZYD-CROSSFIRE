// ZYD Crossfire - /zyd:cdhelp lists the /scriptevent commands.
import { system, CommandPermissionLevel, CustomCommandStatus } from "@minecraft/server";

// Add a line here when a new /scriptevent command is added.
const COMMANDS = [
  ["roundui on|off", "show or hide the round UI prototype"],
  ["gun [key] [value]", "show or change the held gun's settings"],
  ["dummy [set] [protection]", "look at a dummy to armor it, or spawn one: none, copper, iron, diamond, netherite, golden, chainmail"],
  ["dummy_god on|off", "look at a dummy: on = cannot be killed (default)"],
  ["ammo normal|infinite|infinite_mag|refill|give", "ammo mode, refill the held gun, or get ammo items"],
  ["damage off|on|debug", "weapon, knife and throwable damage (default off)"],
  ["cook on|off", "hold-to-cook for throwables"],
  ["smoke_color 255 60 60", "color of the held smoke grenade (red green blue, 0 to 255)"],
  ["throw [speed]", "throw a test object"],
  ["throw_speed n", "throw speed"],
  ["throw_clear", "remove thrown objects"],
  ["los_style line|dots|off", "bullet trail style"],
  ["los_lift n", "raise the trail"],
  ["los_pitch n", "tilt the trail"],
  ["los_width n", "trail thickness"],
  ["los_rate ticks", "LOS tool fire rate"],
  ["los_hold", "toggle repeating fire"],
  ["los_reset", "reset the trail settings"],
];

export function startCommands() {
  system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    customCommandRegistry.registerCommand(
      {
        name: "zyd:cdhelp",
        description: "List ZYD Crossfire commands",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
      },
      () => ({
        status: CustomCommandStatus.Success,
        message: COMMANDS.map(([use, info]) => `§e/scriptevent zyd:${use} §7- ${info}`).join("\n"),
      })
    );
  });
}
