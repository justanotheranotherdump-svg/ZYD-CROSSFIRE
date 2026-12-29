// ZYD Crossfire - the one hidden title that drives scope, stun and round UI.
// The screen has only ONE title, so every marker must be sent through here.
// /scriptevent zyd:roundui on | off   (empty = switch)
import { system, world } from "@minecraft/server";

const CLEAR = "§r§r";
const ROUND_UI = "§a§b§c"; // added to the title while the round UI is shown
const markers = new Map(); // player id -> last scope or stun marker
const shown = new Set(); // players with the round UI on

export function sendMarker(player, marker) {
  markers.set(player.id, marker);
  const title = shown.has(player.id) ? marker + ROUND_UI : marker;
  player.onScreenDisplay.setTitle(title, { fadeInDuration: 0, stayDuration: 72000, fadeOutDuration: 0 });
}

const resend = (player) => sendMarker(player, markers.get(player.id) ?? CLEAR);

export function startScreenTitle() {
  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity: player }) => {
      if (id !== "zyd:roundui" || player?.typeId !== "minecraft:player") return;
      const wanted = message.trim().toLowerCase();
      if (wanted && wanted !== "on" && wanted !== "off") return player.sendMessage("§cUse on or off");
      const on = wanted ? wanted === "on" : !shown.has(player.id);
      if (on) shown.add(player.id);
      else shown.delete(player.id);
      resend(player);
      player.sendMessage(`§7Round UI: ${on ? "on" : "off"}`);
    },
    { namespaces: ["zyd"] }
  );
  // The game may drop the title on respawn.
  world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (shown.has(player.id)) resend(player);
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    markers.delete(playerId);
    shown.delete(playerId);
  });
}
