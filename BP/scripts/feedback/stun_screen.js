// ZYD Crossfire - see-through haze on the screen while stunned.
// RP/ui/hud_screen.json shows one image for each of these title markers.
import { system } from "@minecraft/server";

const STAGES = ["§0§1§3", "§0§1§4", "§0§1§5"]; // strong, medium, weak
const SHARE = [0.6, 0.2, 0.2]; // part of the stun spent in each stage
const CLEAR = "§r§r";
const active = new Map(); // player id -> token of the newest stun

const stunnedUntil = new Map(); // player id -> tick the stun ends
export const markStunned = (playerId, ticks) => stunnedUntil.set(playerId, system.currentTick + ticks);
export const isStunned = (playerId) => system.currentTick < (stunnedUntil.get(playerId) ?? 0);

export const hasStunScreen = (playerId) => active.has(playerId);

export function showStunScreen(player, ticks) {
  const token = {};
  active.set(player.id, token);
  let delay = 0;
  [...STAGES, CLEAR].forEach((marker, index) => {
    const apply = () => {
      if (active.get(player.id) !== token) return; // stunned again since
      if (marker === CLEAR) active.delete(player.id);
      if (player.isValid) player.onScreenDisplay.setTitle(marker, { fadeInDuration: 0, stayDuration: 72000, fadeOutDuration: 0 });
    };
    if (delay === 0) apply();
    else system.runTimeout(apply, delay);
    delay += Math.max(1, Math.round(ticks * (SHARE[index] ?? 0)));
  });
}
