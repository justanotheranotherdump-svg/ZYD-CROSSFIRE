// ZYD Crossfire - shows NanoBits Directional Collision Surfaces while testing.
//
//   /scriptevent zyd:surfaces    turn the outlines on or off for yourself
//
// Off by default, and only the player who turned it on sees the particles.
// Outline = the real collision rectangle; the short spur = its normal.
import { system, world } from "@minecraft/server";
import { add, scale } from "../util/vec.js";
import { surfacesNear } from "../weapons/nano_surfaces.js";

const PARTICLE = "zyd:los_impact";
const RADIUS = 4;
const STEP = 0.25;
const watching = new Map(); // player id -> player
let ticker;

function line(player, from, to) {
  const size = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
  const pieces = Math.max(1, Math.ceil(size / STEP));
  for (let i = 0; i <= pieces; i++) {
    const t = i / pieces;
    player.spawnParticle(PARTICLE, {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
      z: from.z + (to.z - from.z) * t,
    });
  }
}

function draw(player) {
  const here = player.location;
  for (const s of surfacesNear(player.dimension, here, here, RADIUS)) {
    const corner = (a, b) => add(s.centre, add(scale(s.u, a * s.halfU), scale(s.v, b * s.halfV)));
    const points = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    points.forEach((point, i) => line(player, point, points[(i + 1) % 4]));
    line(player, s.centre, add(s.centre, scale(s.n, 0.4)));
  }
}

function tick() {
  for (const [id, player] of watching) {
    try {
      if (!player.isValid) watching.delete(id);
      else draw(player);
    } catch {
      // unloaded area or a player who just left
    }
  }
  if (watching.size === 0) {
    system.clearRun(ticker);
    ticker = undefined;
  }
}

export function startSurfaceDebug() {
  system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "zyd:surfaces" || sourceEntity?.typeId !== "minecraft:player") return;
    const on = !watching.delete(sourceEntity.id);
    if (on) watching.set(sourceEntity.id, sourceEntity);
    sourceEntity.sendMessage(`ZYD collision surface outlines: ${on ? "on" : "off"}`);
    if (on && ticker === undefined) ticker = system.runInterval(tick, 10);
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => watching.delete(playerId));
}
