// ZYD Crossfire - the visible line of sight (debug only).
//
// Minecraft has no line-drawing API, so the beam is a row of small glowing
// particles spaced closely enough to read as one continuous line. The fade is
// handled by the particle itself (alpha falls to zero over one second), so the
// script spawns everything once and then forgets about it - no entities, no
// cleanup, no per-tick work.
import { add, scale } from "../util/vec.js";

const CLEAR_PARTICLE = "zyd:los_tracer_clear";
const BLOCKED_PARTICLE = "zyd:los_tracer_block";
const IMPACT_PARTICLE = "zyd:los_impact";

const START_OFFSET = 0.9; // keep the beam out of the camera near plane
const MIN_SPACING = 0.25; // block distance between dots when the shot is short
const MAX_POINTS = 96; // hard cap so a 100 block shot cannot spam particles

// Debug default: only the shooter sees the beam. Flip to true to let nearby
// players see it too (useful when testing with a second account).
let visibleToEveryone = false;
export const setTracerVisibleToEveryone = (value) => {
  visibleToEveryone = !!value;
};

/**
 * Draws the line from just in front of the eyes to the resolved stop point,
 * plus a small spark exactly where the shot ended.
 */
export function drawLineOfSight(player, result) {
  const { origin, direction, solidDistance, hit } = result;
  const blocked = hit.kind !== "range";

  const beamLength = Math.max(solidDistance - START_OFFSET, 0);
  if (beamLength <= 0.01) return;

  const points = Math.min(
    Math.max(Math.ceil(beamLength / MIN_SPACING), 2),
    MAX_POINTS
  );
  const spacing = beamLength / points;
  const particle = blocked ? BLOCKED_PARTICLE : CLEAR_PARTICLE;
  const dimension = player.dimension;

  const spawn = visibleToEveryone
    ? (id, location) => dimension.spawnParticle(id, location)
    : (id, location) => player.spawnParticle(id, location);

  for (let i = 0; i <= points; i++) {
    const t = START_OFFSET + i * spacing;
    if (t > solidDistance) break;
    try {
      spawn(particle, add(origin, scale(direction, t)));
    } catch {
      // A particle failing must never break the debug readout.
      break;
    }
  }

  try {
    spawn(IMPACT_PARTICLE, add(origin, scale(direction, solidDistance)));
  } catch {
    // ignored on purpose
  }
}
