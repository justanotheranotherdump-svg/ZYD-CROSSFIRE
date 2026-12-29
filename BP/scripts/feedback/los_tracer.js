// ZYD Crossfire - the visible line of sight (debug only).
//
// Styles, switchable in game with /scriptevent zyd:los_style <line|dots|off>:
//
//   line - a thin straight stroke: a solid colour image stretched along the
//          shot, in a few pieces joined end to end. Default.
//   dots - a chain of round dots. Fallback if the line does not show up.
//
// ---------------------------------------------------------------------------
// AIM CALIBRATION
//
// If the stroke does not sit on the crosshair, tune it live instead of editing
// code - every value is applied to the drawing only, never to the shot itself:
//
//   /scriptevent zyd:los_lift  0.15    raise the whole stroke by N blocks
//   /scriptevent zyd:los_pitch 1.5     tilt the drawn stroke up by N degrees
//   /scriptevent zyd:los_width 0.04    line thickness (0.02 = shipped)
//
// Once a value looks right, put it in DEFAULT_AIM below so it survives a
// restart. lift is a straight world-up shift; pitch rotates around the eye, so
// they fix different problems: lift moves the near end most, pitch moves the far
// end most.
// ---------------------------------------------------------------------------
import { MolangVariableMap } from "@minecraft/server";
import { add, sub, scale, normalize, length as lengthOf } from "../util/vec.js";

const LINE_CLEAR = "zyd:los_tracer_clear";
const LINE_BLOCKED = "zyd:los_tracer_block";
const BEAM_CLEAR = "zyd:los_beam_clear";
const BEAM_BLOCKED = "zyd:los_beam_block";
const IMPACT = "zyd:los_impact";

const START_OFFSET = 0.9; // keep the stroke out of the camera near plane
// The near end is drawn this far under the eye and the far end exactly on the
// shot. A line drawn dead along your view would be invisible to you.
const NEAR_DROP = 0.08;
const MAX_POINTS = 400; // particle budget per shot (100 blocks needs ~334)

// The dot chain grows instead of using a fixed spacing: near the eye the dots are
// small and close, further out they are bigger and further apart, so the stroke
// keeps the same apparent width on screen instead of turning into a dotted line.
//
// SIZE_RATIO is the only thinness knob, and it is an angle in disguise: a dot's
// diameter is SIZE_RATIO x its distance, so 0.02 is about 1.2 degrees wide - a
// few pixels at arm's length. The step between dots is derived from that size
// (see STEP_OVERLAP), so lowering SIZE_RATIO can never open a gap between dots;
// it only shortens how far the chain reaches within MAX_POINTS, and 400 is
// enough for a 1.2 degree line to cover the whole 100 block range.
//
// The old MIN_DOT_SIZE of 0.1 was the real reason the stroke looked fat: it made
// every dot inside the first ~2 blocks a fixed 0.1 blocks across, which is over
// 6 degrees of screen right in front of your face.
const SIZE_RATIO = 0.02; // ~1.2 deg wide
const STEP_OVERLAP = 1.42; // dot size / step; above 1 means neighbours overlap
const MIN_STEP = 0.005; // guard against a zero step, not a visual floor
const MIN_DOT_SIZE = 0.02;
const MAX_DOT_SIZE = 8; // only reached by absurd ranges

// Line pieces get longer with distance, within these limits (blocks).
const MIN_PIECE = 1;
const MAX_PIECE = 8;
// Far away a fixed thickness would shrink below one pixel and flicker, so the
// half thickness never goes under this fraction of the distance from the eye.
const FAR_HALF_WIDTH_RATIO = 0.0012;

/** Shipped calibration. Edit these numbers to change the default look. */
const DEFAULT_AIM = {
  lift: 0, // blocks, straight up
  pitch: 0, // degrees, positive = tilt the drawn line up
  width: 0.02, // line thickness in blocks (dot thinness = SIZE_RATIO)
};

const aim = { ...DEFAULT_AIM };

export const TRACER_STYLES = ["line", "dots", "off"];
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
  if (Number.isFinite(patch.width)) aim.width = clamp(patch.width, 0.005, 1);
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
    const size = Math.min(MAX_DOT_SIZE, Math.max(MIN_DOT_SIZE, t * SIZE_RATIO));
    try {
      const molang = new MolangVariableMap();
      molang.setFloat("zyd_size", size);
      spawn(particle, add(origin, scale(direction, t)), molang);
    } catch {
      break; // a particle failing must never break the readout
    }
    // Step comes from the size, so the dots always overlap by the same margin.
    t += Math.max(MIN_STEP, size / STEP_OVERLAP);
  }
}

function drawLine(spawn, origin, direction, stopDistance, particle) {
  let t = START_OFFSET;
  while (stopDistance - t > 0.01) {
    const wanted = Math.min(MAX_PIECE, Math.max(MIN_PIECE, t * 0.25));
    const length = Math.min(wanted, stopDistance - t);
    const middle = t + length / 2;
    try {
      const molang = new MolangVariableMap();
      molang.setVector3("zyd_dir", direction);
      // The image is centred on its spawn point and sized in half extents.
      molang.setFloat("zyd_half_len", length / 2);
      molang.setFloat("zyd_half_width", Math.max(aim.width / 2, middle * FAR_HALF_WIDTH_RATIO));
      spawn(particle, add(origin, scale(direction, middle)), molang);
    } catch {
      break; // a particle failing must never break the readout
    }
    t += length;
  }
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
  const end = add(origin, scale(direction, solidDistance));

  if (solidDistance > START_OFFSET) {
    const near = add(origin, scale(direction, START_OFFSET));
    const from = { x: near.x, y: near.y - NEAR_DROP, z: near.z };
    const span = sub(end, from);
    const along = normalize(span);
    // The draw functions begin START_OFFSET along the ray they are given.
    const base = sub(from, scale(along, START_OFFSET));
    const stop = START_OFFSET + lengthOf(span);

    if (style === "line") {
      drawLine(spawn, base, along, stop, blocked ? BEAM_BLOCKED : BEAM_CLEAR);
    } else {
      drawDots(spawn, base, along, stop, blocked ? LINE_BLOCKED : LINE_CLEAR);
    }
  }

  try {
    spawn(IMPACT, end);
  } catch {
    // ignored on purpose
  }
}
