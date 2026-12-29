// ZYD Crossfire - hold-to-aim / release-to-throw items.
//
// Hold right-click with a throwable, release to throw.
// Items with preview: true also draw the predicted arc while held.
import { MolangVariableMap, system, world } from "@minecraft/server";
import { throwObject, predictThrowPath, explodeAt, PROJECTILE_RADIUS } from "./throwables.js";
import { THROWABLES, throwableByItem, setSmokeColor, setCook } from "./throwable_config.js";
import { barLocked } from "../feedback/action_bar.js";

const PREVIEW_PARTICLE = "zyd:throw_preview_line";
const PREVIEW_INTERVAL = 4;
const DOT_SPACING = 0.4;
// Seen from the eyes, an arc thrown from the eyes looks like a straight line.
// The dots therefore start near the right hand and join the true path.
const HAND_RIGHT = 0.4;
const HAND_DOWN = 0.3;
const BLEND_DISTANCE = 4;
const MAX_DOTS = 160;
const LINE_START = 0.5; // keep the line out of the camera near plane
const LINE_HALF_WIDTH = 0.01;
const FAR_HALF_WIDTH_RATIO = 0.0012;

const aiming = new Map(); // player id -> { player, type, slot, start, path }
const trails = new Set(); // lines of grenades still in the air
let ticker;

function heldItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");
  } catch {
    return undefined;
  }
}

const heldType = (player) => throwableByItem(heldItem(player)?.typeId);

/** Draws a path as red line pieces, seen only by the thrower. */
function drawPath(player, points, { blend, life, fade, color }) {
  let right = { x: 1, z: 0 };
  if (blend) {
    const view = player.getViewDirection();
    const flat = Math.hypot(view.x, view.z);
    if (flat > 1e-4) right = { x: -view.z / flat, z: view.x / flat };
  }

  let travelled = 0;
  let spawned = 0;
  let previous = points[0];
  let lastDrawn;
  for (let i = 1; i < points.length && spawned < MAX_DOTS; i++) {
    const current = points[i];
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const dz = current.z - previous.z;
    const segmentLength = Math.hypot(dx, dy, dz);
    const pieces = Math.max(1, Math.ceil(segmentLength / DOT_SPACING));

    for (let part = 1; part <= pieces && spawned < MAX_DOTS; part++) {
      const t = part / pieces;
      const along = travelled + segmentLength * t;
      const shift = blend ? Math.max(0, 1 - along / BLEND_DISTANCE) : 0;
      const point = {
        x: previous.x + dx * t + right.x * HAND_RIGHT * shift,
        y: previous.y + dy * t - HAND_DOWN * shift,
        z: previous.z + dz * t + right.z * HAND_RIGHT * shift,
      };
      const from = lastDrawn;
      lastDrawn = point;
      if (!from || (blend && along < LINE_START)) continue;
      const span = { x: point.x - from.x, y: point.y - from.y, z: point.z - from.z };
      const length = Math.hypot(span.x, span.y, span.z);
      if (length < 1e-4) continue;
      try {
        const molang = new MolangVariableMap();
        molang.setVector3("zyd_dir", { x: span.x / length, y: span.y / length, z: span.z / length });
        molang.setFloat("zyd_half_len", length / 2);
        molang.setFloat("zyd_half_width", Math.max(LINE_HALF_WIDTH, along * FAR_HALF_WIDTH_RATIO));
        molang.setFloat("zyd_life", life);
        molang.setFloat("zyd_fade", fade);
        molang.setFloat("zyd_r", color[0]);
        molang.setFloat("zyd_g", color[1]);
        molang.setFloat("zyd_b", color[2]);
        // Player.spawnParticle is intentionally used: only the person aiming
        // sees the preview, so multiplayer aiming lines do not clutter screens.
        player.spawnParticle(
          PREVIEW_PARTICLE,
          { x: from.x + span.x / 2, y: from.y + span.y / 2, z: from.z + span.z / 2 },
          molang
        );
      } catch {
        continue; // that part is in an unloaded chunk
      }
      spawned++;
    }
    travelled += segmentLength;
    previous = current;
  }

}

function predict(player, type) {
  const config = THROWABLES[type];
  try {
    const prediction = predictThrowPath(player, {
      speed: config.speed,
      maxTicks: Math.round(config.fuseSeconds * 20),
      radius: PROJECTILE_RADIUS,
      breakOnFloor: config.breakOnFloor,
    });
    return prediction.points?.length > 1 ? prediction : undefined;
  } catch (error) {
    console.warn(`[ZYD Crossfire] throw preview error: ${String(error?.message ?? error)}`);
    return undefined;
  }
}

function drawPreview(player, type) {
  if (!THROWABLES[type].preview) return;
  const prediction = predict(player, type);
  if (!prediction) return;
  drawPath(player, prediction.points, { blend: true, life: 0.22, fade: 0.01, color: THROWABLES[type].trailColor });
  try {
    // Mark where the grenade will first touch something.
    player.spawnParticle("zyd:los_impact", prediction.firstImpact ?? prediction.points[prediction.points.length - 1]);
  } catch {
    // cosmetic only
  }
}

function ensureTicker() {
  if (ticker !== undefined) return;
  ticker = system.runInterval(tick, 1);
}

function tick() {
  const now = system.currentTick;
  for (const [id, aim] of [...aiming]) {
    const { player, type, slot, start } = aim;
    // Putting it away or changing slot cancels the throw and the timer.
    if (!player?.isValid || player.selectedSlotIndex !== slot || heldType(player) !== type) {
      aiming.delete(id);
      continue;
    }
    const config = THROWABLES[type];
    if (config.cook) {
      const left = config.fuseSeconds - (now - start) / 20;
      if (left <= 0) {
        aiming.delete(id);
        explodeAt(player, type);
        continue;
      }
      if (!barLocked(player.id)) player.onScreenDisplay.setActionBar(`§c${config.label} ${left.toFixed(1)}s`);
    }
    if ((now - start) % PREVIEW_INTERVAL === 0) drawPreview(player, type);
  }

  for (const trail of [...trails]) {
    if (!trail.player.isValid) trails.delete(trail);
    else if ((now - trail.start) % PREVIEW_INTERVAL === 0) {
      drawPath(trail.player, trail.points, { blend: false, life: 0.22, fade: 0.01, color: trail.color });
    }
  }

  if (aiming.size === 0 && trails.size === 0) {
    system.clearRun(ticker);
    ticker = undefined;
  }
}

function beginAim(player, type) {
  if (!player?.isValid) return;
  aiming.set(player.id, { player, type, slot: player.selectedSlotIndex, start: system.currentTick });
  drawPreview(player, type);
  ensureTicker();
}

const stopAim = (playerId) => aiming.delete(playerId);

function release(player, aim) {
  const { type } = aim;
  const config = THROWABLES[type];
  const prediction = config.preview ? predict(player, type) : undefined;
  const trail = prediction && { player, points: prediction.points, start: system.currentTick, color: config.trailColor };
  const fuse = Math.round(config.fuseSeconds * 20);
  const cooked = config.cook ? system.currentTick - aim.start : 0;

  const result = throwObject(player, {
    type,
    speed: config.speed,
    fuseTicks: Math.max(1, fuse - cooked),
    fullReport: player.isSneaking,
    onEnd: () => {
      if (!trail || !trails.delete(trail) || !player.isValid) return;
      drawPath(player, trail.points, { blend: false, life: config.trailFadeSeconds, fade: config.trailFadeSeconds, color: config.trailColor });
    },
  });
  if (result.error) {
    player.sendMessage(`§cZYD throw: ${result.error}`);
    return;
  }
  if (trail) {
    trails.add(trail);
    ensureTicker();
  }
  try { player.playSound("random.bow", { volume: 0.65, pitch: 0.8 }); } catch { /* cosmetic */ }
}

export function startThrowItems() {
  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
      // /scriptevent zyd:smoke_color 255 60 60   and   /scriptevent zyd:cook on
      const text = id === "zyd:smoke_color" ? setSmokeColor(message, heldItem(sourceEntity)?.typeId) : id === "zyd:cook" ? setCook(message) : undefined;
      if (text && sourceEntity && "sendMessage" in sourceEntity) sourceEntity.sendMessage(text);
    },
    { namespaces: ["zyd"] }
  );

  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    const type = throwableByItem(itemStack?.typeId);
    if (type) beginAim(source, type);
  });

  world.afterEvents.itemReleaseUse.subscribe(({ source, itemStack }) => {
    const aim = aiming.get(source?.id);
    if (!aim) return;
    stopAim(source.id);
    if (throwableByItem(itemStack?.typeId) === aim.type) release(source, aim);
  });

  world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
    if (throwableByItem(itemStack?.typeId) && source?.id) stopAim(source.id);
  });

  world.afterEvents.playerLeave.subscribe(({ playerId }) => stopAim(playerId));
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId === "minecraft:player") stopAim(deadEntity.id);
  });
}
