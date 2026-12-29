// ZYD Crossfire - visual damage range at detonation (no damage is applied).
import { MolangVariableMap } from "@minecraft/server";
import { castSegment } from "../weapons/segment_cast.js";
import { THROWABLES } from "../weapons/throwable_config.js";

// Circle sizes and colors are in weapons/throwable_config.js (blast).
const PARTICLE = "zyd:blast_circle";
const GROUND_SEARCH = 16; // blocks below the detonation
const LIFT = 0.03; // gap above the floor, and between circles

export function drawBlastIndicator(type, dimension, position, custom) {
  const config = custom ?? THROWABLES[type]?.blast;
  if (!config) return;

  try {
    const from = { x: position.x, y: position.y + 0.05, z: position.z };
    const to = { x: from.x, y: from.y - GROUND_SEARCH, z: from.z };
    const hit = castSegment(dimension, from, to, { radius: 0 });
    const groundY = hit && Number.isFinite(hit.distance) ? from.y - hit.distance : position.y;

    config.rings.forEach((ring, index) => {
      const molang = new MolangVariableMap();
      molang.setFloat("zyd_radius", ring.radius);
      molang.setFloat("zyd_r", ring.color[0]);
      molang.setFloat("zyd_g", ring.color[1]);
      molang.setFloat("zyd_b", ring.color[2]);
      molang.setFloat("zyd_alpha", 1 - ring.transparency);
      molang.setFloat("zyd_life", config.holdSeconds + config.fadeSeconds);
      molang.setFloat("zyd_fade", Math.max(0.01, config.fadeSeconds));
      dimension.spawnParticle(PARTICLE, { x: position.x, y: groundY + LIFT * (index + 1), z: position.z }, molang);
    });
  } catch (error) {
    console.warn(`[ZYD Crossfire] blast indicator error: ${String(error?.message ?? error)}`);
  }
}
