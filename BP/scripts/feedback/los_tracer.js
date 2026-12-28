// ZYD Crossfire - the visible line of sight (debug only).
//
// Styles, switchable in game with /scriptevent zyd:los_style <style>:
//
//   line   - a chain of green glowing dots. Always works, but a chain of sprites
//            can only be so thin: it is the fallback, not the pretty one.
//   beam   - ONE particle whose texture is stretched along the shot. Thin, but
//            depends on Bedrock honouring a Molang direction in the emitter.
//   entity - a real 3D rod entity, the same trick NanoBits uses for its
//            outlines: one thin box, scaled along its length by an animation
//            that reads entity properties. Thinnest and sharpest of the three.
//   off    - draw nothing.
//
// ---------------------------------------------------------------------------
// AIM CALIBRATION
//
// If the stroke does not sit on the crosshair, tune it live instead of editing
// code - every value is applied to the drawing only, never to the shot:
//
//   /scriptevent zyd:los_lift  0.15    raise the whole stroke by N blocks
//   /scriptevent zyd:los_pitch 1.5     tilt the drawn stroke up by N degrees
//   /scriptevent zyd:los_width 0.08    beam thickness in blocks
//   /scriptevent zyd:los_flip          flip the drawn pitch (beam/entity only)
//   /scriptevent zyd:los_reset
//
// Once a value looks right, put it in DEFAULT_AIM below so it survives a
// restart. lift is a straight world-up shift; pitch rotates around the eye, so
// they fix different problems: lift moves the near end most, pitch the far end.
// ---------------------------------------------------------------------------
import { MolangVariableMap, system } from "@minecraft/server";
import { add, scale, normalize } from "../util/vec.js";

const LINE_CLEAR = "zyd:los_tracer_clear";
const LINE_BLOCKED = "zyd:los_tracer_block";
const BEAM_CLEAR = "zyd:los_beam_clear";
const BEAM_BLOCKED = "zyd:los_beam_block";
const BEAM_ENTITY = "zyd:los_beam";
const IMPACT = "zyd:los_impact";

const START_OFFSET = 0.9; // keep the stroke out of the camera near plane
const MAX_POINTS = 128; // particle budget for the dot chain
const BEAM_LIFETIME_TICKS = 20; // entity beam lives one second, then removes itself

// The dot chain uses *growing* steps instead of a fixed spacing, so the stroke
// keeps the same apparent width instead of turning into a dotted line past a
// dozen blocks. STEP_RATIO and SIZE_RATIO are angles in disguise: step/size is
// 0.73, so every dot still overlaps its neighbour.
const STEP_RATIO = 0.04;
const SIZE_RATIO = 0.055;
const MIN_STEP = 0.07;
const MIN_DOT_SIZE = 0.1;
const MAX_DOT_SIZE = 8; // only reached by absurd ranges

/** Shipped calibration. Edit these numbers to change the default look. */
const DEFAULT_AIM = {
  lift: 0, // blocks, straight up
  pitch: 0, // degrees, positive = tilt the drawn line up
  width: 0.08, // particle beam thickness
  flip: 1, // 1 or -1: which way a positive entity pitch tilts
};

const aim = { ...DEFAULT_AIM };

export const TRACER_STYLES = ["line", "beam", "entity", "off"];
let style = "line";

export function setTracerStyle(next) {
  if (TRACER_STYLES.includes(next)) style = next;
  return style;
}

export const getTracerStyle = () => style;

export const getAimTuning = () => ({ ...aim });

/**
 * Applies one or more calibration values, ignoring junk. Each value is clamped
 * to a range that can still be undone in game.
 */
export function setAimTuning(patch = {}) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  if (Number.isFinite(patch.lift)) aim.lift = clamp(patch.lift, -3, 3);
  if (Number.isFinite(patch.pitch)) aim.pitch = clamp(patch.pitch, -45, 45);
  if (Number.isFinite(patch.width)) aim.width = clamp(patch.width, 0.01, 2);
  if (patch.flip === 1 || patch.flip === -1) aim.flip = patch.flip;
  return getAimTuning();
}

export function toggleAimFlip() {
  aim.flip = -aim.flip;
  return getAimTuning();
}

export function resetAimTuning() {
  Object.assign(aim, DEFAULT_AIM);
  return getAimTuning();
}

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

const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Tilts a direction up (or down) around the horizontal axis that is
 * perpendicular to it. Used only for drawing.
 */
function tiltUp(direction, degrees) {
  if (!degrees) return direction;
  const flat = Math.hypot(direction.x, direction.z);
  if (flat < 1e-6) return direction; // looking straight up or down
  const swing = (degrees * Math.PI) / 180;
  const pitch = Math.atan2(direction.y, flat) + swing;
  const cos = Math.cos(pitch);
  const heading = { x: direction.x / flat, y: 0, z: direction.z / flat };
  return normalize({
    x: heading.x * cos,
    y: Math.sin(pitch),
    z: heading.z * cos,
  });
}

/** The eye position and direction the stroke is actually drawn along. */
function drawnRay(origin, direction) {
  return {
    origin: { x: origin.x, y: origin.y + aim.lift, z: origin.z },
    direction: tiltUp(direction, aim.pitch),
  };
}

function drawDots(spawn, origin, direction, stopDistance, particle) {
  if (stopDistance - START_OFFSET <= 0.01) return;

  let t = START_OFFSET;
  for (let i = 0; i < MAX_POINTS && t <= stopDistance; i++) {
    const size = clampTo(t * SIZE_RATIO, MIN_DOT_SIZE, MAX_DOT_SIZE);
    try {
      const molang = new MolangVariableMap();
      molang.setFloat("zyd_size", size);
      spawn(particle, add(origin, scale(direction, t)), molang);
    } catch {
      break; // a particle failing must never break the readout
    }
    t += Math.max(MIN_STEP, t * STEP_RATIO);
  }
}

function drawBeam(spawn, origin, direction, stopDistance, particle) {
  const length = Math.max(stopDistance - START_OFFSET, 0);
  if (length <= 0.01) return;

  try {
    const molang = new MolangVariableMap();
    molang.setVector3("zyd_dir", direction);
    molang.setFloat("zyd_len", length);
    molang.setFloat("zyd_width", aim.width);
    // The quad is centred on its spawn point, so place it at the midpoint.
    spawn(particle, add(origin, scale(direction, START_OFFSET + length / 2)), molang);
  } catch {
    // Ignored: the caller still gets the impact and the readout.
  }
}

/**
 * One thin rod entity along the shot, the same construction NanoBits uses for
 * its block outlines: a box that is 1 block long in the model, stretched along
 * Z by an animation reading `zyd:len`, and pitched by `zyd:pitch`.
 *
 * The model is symmetric around its middle, so it is spawned at the midpoint of
 * the shot and only has to be correct to within 180 degrees of yaw.
 */
function drawEntityBeam(player, origin, direction, stopDistance, blocked) {
  const length = clampTo(stopDistance - START_OFFSET, 0.1, 120);
  const mid = add(origin, scale(direction, START_OFFSET + length / 2));
  const pitch = (Math.asin(clampTo(direction.y, -1, 1)) * 180) / Math.PI;

  let beam;
  try {
    beam = player.dimension.spawnEntity(BEAM_ENTITY, mid);
    beam.setProperty("zyd:len", length);
    beam.setProperty("zyd:pitch", clampTo(pitch * aim.flip, -90, 90));
    beam.setProperty("zyd:color", blocked ? 1 : 0);
    beam.setRotation({ x: 0, y: player.getRotation().y });
  } catch {
    // Unknown entity or a rejected property: keep the shot readable by falling
    // back to the dot chain rather than showing nothing.
    if (beam?.isValid) {
      try {
        beam.remove();
      } catch {
        // already gone
      }
    }
    drawDots(lineOfSightSpawner(player), origin, direction, stopDistance, blocked ? LINE_BLOCKED : LINE_CLEAR);
    return;
  }

  // Entities have no lifetime component we can trust, so the script retires it.
  system.runTimeout(() => {
    try {
      if (beam.isValid) beam.remove();
    } catch {
      // already gone
    }
  }, BEAM_LIFETIME_TICKS);
}

/**
 * Draws the line from just in front of the eyes to the resolved stop point,
 * plus a small spark exactly where the shot ended.
 */
export function drawLineOfSight(player, result) {
  if (style === "off") return;

  const { solidDistance, hit } = result;
  const blocked = hit.kind !== "range";
  const { origin, direction } = drawnRay(result.origin, result.direction);
  const spawn = lineOfSightSpawner(player);

  if (style === "entity") {
    drawEntityBeam(player, origin, direction, solidDistance, blocked);
  } else if (style === "beam") {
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
