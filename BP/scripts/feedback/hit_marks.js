// ZYD Crossfire - black bullet and knife marks, visible only to the attacker.
// A particle cannot be removed once spawned, so each mark is redrawn in short
// slices; dropping it from the list makes it vanish almost at once.
import { system, MolangVariableMap } from "@minecraft/server";
import { add, scale } from "../util/vec.js";

const PARTICLE = "zyd:hit_mark";
// A particle cannot be changed after it spawns, so every mark is spawned again
// every REDRAW_TICKS ticks (4 = 0.2s). Leave it: it matches the particle's
// max_lifetime (0.21) in RP/particles/zyd_hit_mark.json.
const REDRAW_TICKS = 4;
const NORMALS = {
  Up: { x: 0, y: 1, z: 0 },
  Down: { x: 0, y: -1, z: 0 },
  North: { x: 0, y: 0, z: -1 },
  South: { x: 0, y: 0, z: 1 },
  East: { x: 1, y: 0, z: 0 },
  West: { x: -1, y: 0, z: 0 },
};
const marks = new Map(); // player id -> { player, list }
let ticker;

function draw(player, mark) {
  const left = mark.expires - system.currentTick;
  const alpha = mark.fadeTicks > 0 ? Math.min(1, left / mark.fadeTicks) : 1;
  try {
    if (player.dimension.id !== mark.dimensionId) return;
    for (const { position, size } of mark.dots) {
      const molang = new MolangVariableMap();
      molang.setVector3("zyd_normal", mark.normal);
      molang.setFloat("zyd_alpha", alpha);
      molang.setFloat("zyd_size", size);
      player.spawnParticle(PARTICLE, position, molang);
    }
  } catch {
    // unloaded chunk
  }
}

/** Keeps at most `limit` marks of one kind; the oldest goes first. */
function store(player, mark, limit) {
  const entry = marks.get(player.id) ?? { player, list: [] };
  entry.list.push(mark);
  let extra = entry.list.filter((m) => m.kind === mark.kind).length - limit;
  entry.list = entry.list.filter((m) => m.kind !== mark.kind || extra-- <= 0);
  marks.set(player.id, entry);
  draw(player, mark);
  ticker ??= system.runInterval(tick, REDRAW_TICKS);
}

function tick() {
  for (const [id, entry] of marks) {
    entry.list = entry.list.filter((mark) => mark.expires > system.currentTick);
    if (!entry.player.isValid || entry.list.length === 0) {
      marks.delete(id);
      continue;
    }
    for (const mark of entry.list) draw(entry.player, mark);
  }
  if (marks.size === 0) {
    system.clearRun(ticker);
    ticker = undefined;
  }
}

/**
 * Where the ray meets the face. Full faces use the ray's own stop point.
 * faceLocation is only used for surfaces inside the block (slabs, stairs).
 */
function surfacePoint({ origin, direction, solidDistance, hit }, normal) {
  const point = add(origin, scale(direction, solidDistance));
  const axis = normal.x ? "x" : normal.y ? "y" : "z";
  const inside = hit.kind === "block" ? hit.faceLocation?.[axis] : undefined;
  if (!(inside > 0.02 && inside < 0.98) || Math.abs(direction[axis]) < 1e-6) return point;
  const distance = (hit.block.location[axis] + inside - origin[axis]) / direction[axis];
  return add(origin, scale(direction, distance));
}

export function addHitMark(player, result, gun) {
  const { markSeconds: seconds, markLimit: limit } = gun;
  const { hit, entity, solidDistance, origin, direction, pierced = [] } = result;
  if (!(seconds > 0) || !(limit > 0)) return;

  const place = (surface, normal) => store(player, {
    kind: "bullet",
    dots: [{ position: add(surface, scale(normal, 0.01)), size: gun.markSize }],
    normal,
    dimensionId: player.dimension.id,
    expires: system.currentTick + Math.round(seconds * 20),
    fadeTicks: gun.markFadeSeconds * 20,
  }, limit);

  // A mark on every block the bullet punched through, up to the first entity.
  for (const { distance, face } of pierced) {
    if (entity && entity.distance < distance) break;
    if (NORMALS[face]) place(add(origin, scale(direction, distance)), NORMALS[face]);
  }

  const normal = NORMALS[hit.face];
  if (!normal) return;
  if (entity && entity.distance < solidDistance) return; // the shot hit an entity first
  place(surfacePoint(result, normal), normal);
}

/** The two directions that lie on the face, as the attacker sees them. */
function faceAxes(normal, view) {
  const flat = Math.hypot(view.x, view.z) || 1;
  const right = { x: -view.z / flat, y: 0, z: view.x / flat };
  if (normal.y) return { u: right, v: { x: view.x / flat, y: 0, z: view.z / flat } };
  const side = normal.x ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const sign = side.x * right.x + side.z * right.z < 0 ? -1 : 1;
  return { u: scale(side, sign), v: { x: 0, y: 1, z: 0 } };
}

const sameBlock = (a, b) => ["x", "y", "z"].every((k) => Math.floor(a[k]) === Math.floor(b[k]));
const isEmpty = (block) => !block || block.isAir || block.isLiquid;

/** False where the slash would hang past an edge or run into another block. */
function onSurface(dimension, point, normal) {
  const behind = add(point, scale(normal, -0.02));
  const front = add(point, scale(normal, 0.02));
  if (isEmpty(dimension.getBlock(behind))) return false;
  return sameBlock(behind, front) || isEmpty(dimension.getBlock(front));
}

/**
 * A knife slash on a wall. It is built from small squares, so it can be cut
 * exactly at a block edge and still carry on across a flat wall.
 * style: { angle (degrees on screen), length, width (half width at the middle) }
 */
export function addKnifeMark(player, result, style, settings) {
  const { hit, entity, solidDistance, direction } = result;
  const normal = NORMALS[hit.face];
  if (!(settings.markSeconds > 0) || !normal) return;
  if (entity && entity.distance <= solidDistance) return; // the knife hit an entity first

  const surface = surfacePoint(result, normal);
  const { u, v } = faceAxes(normal, direction);
  const radians = (style.angle * Math.PI) / 180;
  const along = add(scale(u, Math.cos(radians)), scale(v, Math.sin(radians)));
  const count = Math.max(2, Math.ceil(style.length / style.width));
  const dots = [];
  for (let i = 0; i <= count; i++) {
    const t = (i / count) * 2 - 1; // -1 and 1 are the two tips
    const point = add(surface, scale(along, (t * style.length) / 2));
    try {
      if (!onSurface(player.dimension, point, normal)) continue;
    } catch {
      continue; // unloaded chunk
    }
    dots.push({ position: add(point, scale(normal, 0.01)), size: style.width * (1 - 0.8 * t * t) });
  }
  if (!dots.length) return;
  store(player, {
    kind: "knife",
    dots,
    normal,
    dimensionId: player.dimension.id,
    expires: system.currentTick + Math.round(settings.markSeconds * 20),
    fadeTicks: 20,
  }, settings.markLimit);
}
