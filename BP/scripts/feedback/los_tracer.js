// ZYD Crossfire - the visible line of sight (debug only).
//
// Two styles, switchable in game with /scriptevent zyd:los_style <line|beam|off>:
//
//   line - a dense row of green glowing dots. Always works: it is just many
//          small particles, and it is the default.
//   beam - ONE particle whose texture is stretched along the shot. A real beam
//          from a single spawn, but it depends on Bedrock honouring a Molang
//          direction in the emitter, which is why it is opt-in.
//
// Both fade out over one second inside the particle itself (alpha falls to
// zero as the particle ages), so the script spawns once and never has to clean
// anything up. No entities are created.
import { MolangVariableMap } from "@minecraft/server";
import { add, scale } from "../util/vec.js";

const LINE_CLEAR = "zyd:los_tracer_clear";
const LINE_BLOCKED = "zyd:los_tracer_block";
const BEAM_CLEAR = "zyd:los_beam_clear";
const BEAM_BLOCKED = "zyd:los_beam_block";
const IMPACT = "zyd:los_impact";

const START_OFFSET = 0.9; // keep the line out of the camera near plane
const LINE_SPACING = 0.12; // dots per block - dense enough to read as a stroke
const MAX_POINTS = 160; // hard cap so a 100 block shot cannot spam particles

export const TRACER_STYLES = ["line", "beam", "off"];
let style = "line";

export function setTracerStyle(next) {
  if (TRACER_STYLES.includes(next)) style = next;
  return style;
}

export const getTracerStyle = () => style;

// Debug default: only the shooter sees the line. Flip to true to let nearby
// players see it too (useful when testing with a second account).
let visibleToEveryone = false;
export const setTracerVisibleToEveryone = (value) => {
  visibleToEveryone = !!value;
};

function lineOfSightSpawner(player) {
  const dimension = player.dimension;
  return visibleToEveryone
    ? (id, location, molang) => dimension.spawnParticle(id, location, molang)
    : (id, location, molang) => player.spawnParticle(id, location, molang);
}

function drawDots(spawn, origin, direction, stopDistance, particle) {
  const length = Math.max(stopDistance - START_OFFSET, 0);
  if (length <= 0.01) return;

  const points = Math.min(Math.max(Math.ceil(length / LINE_SPACING), 2), MAX_POINTS);
  const spacing = length / points;

  for (let i = 0; i <= points; i++) {
    const t = START_OFFSET + i * spacing;
    if (t > stopDistance) break;
    try {
      spawn(particle, add(origin, scale(direction, t)));
    } catch {
      break; // a particle failing must never break the readout
    }
  }
}

function drawBeam(spawn, origin, direction, stopDistance, particle) {
  const length = Math.max(stopDistance - START_OFFSET, 0);
  if (length <= 0.01) return;

  try {
    const molang = new MolangVariableMap();
    molang.setVector3("zyd_dir", direction);
    molang.setFloat("zyd_len", length);
    // The quad is centred on its spawn point, so place it at the midpoint.
    spawn(particle, add(origin, scale(direction, START_OFFSET + length / 2)), molang);
  } catch {
    // Ignored: the caller still gets the impact and the readout.
  }
}

/**
 * Draws the line from just in front of the eyes to the resolved stop point,
 * plus a small spark exactly where the shot ended.
 */
export function drawLineOfSight(player, result) {
  if (style === "off") return;

  const { origin, direction, solidDistance, hit } = result;
  const blocked = hit.kind !== "range";
  const spawn = lineOfSightSpawner(player);

  if (style === "beam") {
    drawBeam(spawn, origin, direction, solidDistance, blocked ? BEAM_BLOCKED : BEAM_CLEAR);
  } else {
    drawDots(spawn, origin, direction, solidDistance, blocked ? LINE_BLOCKED : LINE_CLEAR);
  }

  try {
    spawn(IMPACT, add(origin, scale(direction, solidDistance)));
  } catch {
    // ignored on purpose
  }
}
