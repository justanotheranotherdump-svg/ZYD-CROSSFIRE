// ZYD Crossfire - hold-to-aim / release-to-throw test item.
//
// Hold right-click with ZYD Grenade Throw Tester to display a predicted arc.
// Release to throw the grenade along the same launch settings.
import { MolangVariableMap, system, world } from "@minecraft/server";
import { throwObject, predictThrowPath, getThrowSpeed, FUSE_TICKS, PROJECTILE_RADIUS } from "../weapons/throwables.js";

export const THROW_TEST_ITEM = "zyd:throw_tester";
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

const aiming = new Map();
let ticker;

function heldItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");
  } catch {
    return undefined;
  }
}

function stillHoldingTester(player) {
  return heldItem(player)?.typeId === THROW_TEST_ITEM;
}

function drawPreview(player) {
  let prediction;
  try {
    prediction = predictThrowPath(player, {
      speed: getThrowSpeed(),
      maxTicks: FUSE_TICKS,
      radius: PROJECTILE_RADIUS,
    });
  } catch (error) {
    console.warn(`[ZYD Crossfire] throw preview error: ${String(error?.message ?? error)}`);
    return;
  }

  if (prediction.error || !Array.isArray(prediction.points) || prediction.points.length < 2) return;

  let right = { x: 1, z: 0 };
  try {
    const view = player.getViewDirection();
    const flat = Math.hypot(view.x, view.z);
    if (flat > 1e-4) right = { x: -view.z / flat, z: view.x / flat };
  } catch {
    return;
  }

  let travelled = 0;
  let spawned = 0;
  let previous = prediction.points[0];
  let lastDrawn;
  for (let i = 1; i < prediction.points.length && spawned < MAX_DOTS; i++) {
    const current = prediction.points[i];
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const dz = current.z - previous.z;
    const segmentLength = Math.hypot(dx, dy, dz);
    const pieces = Math.max(1, Math.ceil(segmentLength / DOT_SPACING));

    for (let part = 1; part <= pieces && spawned < MAX_DOTS; part++) {
      const t = part / pieces;
      const along = travelled + segmentLength * t;
      const shift = Math.max(0, 1 - along / BLEND_DISTANCE);
      const point = {
        x: previous.x + dx * t + right.x * HAND_RIGHT * shift,
        y: previous.y + dy * t - HAND_DOWN * shift,
        z: previous.z + dz * t + right.z * HAND_RIGHT * shift,
      };
      const from = lastDrawn;
      lastDrawn = point;
      if (!from || along < LINE_START) continue;
      const span = { x: point.x - from.x, y: point.y - from.y, z: point.z - from.z };
      const length = Math.hypot(span.x, span.y, span.z);
      if (length < 1e-4) continue;
      try {
        const molang = new MolangVariableMap();
        molang.setVector3("zyd_dir", { x: span.x / length, y: span.y / length, z: span.z / length });
        molang.setFloat("zyd_half_len", length / 2);
        molang.setFloat("zyd_half_width", Math.max(LINE_HALF_WIDTH, along * FAR_HALF_WIDTH_RATIO));
        // Player.spawnParticle is intentionally used: only the person aiming
        // sees the preview, so multiplayer aiming lines do not clutter screens.
        player.spawnParticle(
          PREVIEW_PARTICLE,
          { x: from.x + span.x / 2, y: from.y + span.y / 2, z: from.z + span.z / 2 },
          molang
        );
      } catch {
        return;
      }
      spawned++;
    }
    travelled += segmentLength;
    previous = current;
  }

  try {
    // Mark where the grenade will first touch something.
    player.spawnParticle("zyd:los_impact", prediction.firstImpact ?? prediction.points[prediction.points.length - 1]);
  } catch {
    // cosmetic only
  }
}

function ensureTicker() {
  if (ticker !== undefined) return;
  ticker = system.runInterval(() => {
    if (aiming.size === 0) {
      system.clearRun(ticker);
      ticker = undefined;
      return;
    }
    for (const [id, player] of [...aiming]) {
      if (!player?.isValid || !stillHoldingTester(player)) {
        aiming.delete(id);
        continue;
      }
      drawPreview(player);
    }
    if (aiming.size === 0) {
      system.clearRun(ticker);
      ticker = undefined;
    }
  }, PREVIEW_INTERVAL);
}

function beginAim(player) {
  if (!player?.isValid) return;
  aiming.set(player.id, player);
  drawPreview(player);
  ensureTicker();
}

function stopAim(playerId) {
  aiming.delete(playerId);
  if (aiming.size === 0 && ticker !== undefined) {
    system.clearRun(ticker);
    ticker = undefined;
  }
}

export function startThrowTester() {
  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    if (itemStack?.typeId !== THROW_TEST_ITEM) return;
    beginAim(source);
  });

  world.afterEvents.itemReleaseUse.subscribe(({ source, itemStack }) => {
    if (!source?.id || !aiming.has(source.id)) return;
    stopAim(source.id);
    if (itemStack?.typeId !== THROW_TEST_ITEM) return;

    const result = throwObject(source, { speed: getThrowSpeed() });
    if (result.error) {
      try { source.sendMessage(`§cZYD grenade test: ${result.error}`); } catch { /* player left */ }
      return;
    }
    try { source.playSound("random.bow", { volume: 0.65, pitch: 0.8 }); } catch { /* cosmetic */ }
  });

  world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
    if (itemStack?.typeId === THROW_TEST_ITEM && source?.id) stopAim(source.id);
  });

  world.afterEvents.playerLeave.subscribe(({ playerId }) => stopAim(playerId));
  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId === "minecraft:player") stopAim(deadEntity.id);
  });
}
