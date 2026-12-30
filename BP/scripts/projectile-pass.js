// ZYD NanoBits - lets arrows fly through the empty parts of baked blocks.
//
// The game stops projectiles on a baked block's single selection box, which
// wraps the whole sculpture. When an arrow stops there, this checks its path
// against the real collision boxes and corrects it.
import { system, world } from "@minecraft/server";
import { traceBoxes, cubeExit, traceSculpture } from "./projectile-math.js";
import { GRID_STEP, readShift, rotateXZ, shiftBoxes } from "./grid-math.js";
import { SURFACE_VERSION, placeSurface } from "./surface-math.js";

const COMPONENT_ID = "zyd:projectile_shape";
const TRACKED = new Set(["minecraft:arrow"]);
// Blocks per tick. The arrow's own speed is used when it could be read. A
// point-blank shot can hit first: then the bow's charge gives an estimate,
// and failing that (crossbow, dispenser, mob) full power is assumed.
const DEFAULT_SPEED = 3;
const drawStarted = new Map(); // player id -> tick the bow draw began
const bowShots = new Map(); // player id -> { speed, tick }

/** Estimated arrow speed for a bow held this many ticks (20 = full). */
function chargeSpeed(ticks) {
  const t = Math.min(ticks / 20, 1);
  return DEFAULT_SPEED * Math.min((t * t + 2 * t) / 3, 1);
}

/** The charge estimate belonging to an arrow spawned at this tick, if any. */
function bowSpeed(source, spawnTick) {
  const shot = source && bowShots.get(source.id);
  return shot && Math.abs(shot.tick - spawnTick) <= 2 ? shot.speed : undefined;
}
const flying = new Map(); // entity id -> { entity, velocity }

const length = (v) => Math.hypot(v.x, v.y, v.z);
const along = (p, d, t) => ({ x: p.x + d.x * t, y: p.y + d.y * t, z: p.z + d.z * t });

function shapeOf(block) {
  const data = block.getComponent(COMPONENT_ID)?.customComponentParameters?.params?.data;
  if (!data) return undefined;
  const { state, shapes: base, frameShapes, surfaces, behavior, passChance: chance } = JSON.parse(data);
  // Block Behavior "Projectile Pass": percent of projectiles that go through.
  const passChance = behavior === "walk_through" ? 101 : behavior === "projectile_pass" ? chance ?? 100 : 0;
  const shapes = frameShapes?.[block.permutation.getState("zyd:frame") ?? 0] ?? base;
  const facing = state ? block.permutation.getState(state) : "north";
  // A Grid Placement block has its boxes moved with the model.
  const shift = readShift(block.permutation);
  // Directional Collision Surfaces, turned and shifted like the placed block.
  const placed = surfaces?.version === SURFACE_VERSION
    ? surfaces.items.map((item) => placeSurface(item, facing, shift)) : [];
  if (shift.every((steps) => steps === 0)) return { boxes: shapes[facing], surfaces: placed, passChance };
  const [x, z] = rotateXZ(shift[0] * GRID_STEP, shift[2] * GRID_STEP, facing);
  return { boxes: shiftBoxes(shapes[facing], [x, shift[1] * GRID_STEP, z]), surfaces: placed, passChance };
}

// An arrow can fly into chunks that are not loaded; blocks there can't be read.
function onHit(event) {
  try {
    handleHit(event);
  } catch (error) {
    if (error?.name !== "LocationInUnloadedChunkError") throw error;
  }
}

function handleHit(event) {
  const { projectile, dimension, location, hitVector, source } = event;
  const tracked = flying.get(projectile.id);
  if (!tracked) return;
  flying.delete(projectile.id);

  const block = event.getBlockHit().block;
  const shape = shapeOf(block);
  if (!shape) return;

  const read = length(tracked.velocity);
  const speed = read > 0.01 ? read : bowSpeed(source, tracked.tick) ?? DEFAULT_SPEED;
  const aim = read > 0.01 ? tracked.velocity : hitVector;
  const size = length(aim);
  if (size === 0) return;
  const direction = { x: aim.x / size, y: aim.y / size, z: aim.z / size };

  const local = { x: location.x - block.location.x, y: location.y - block.location.y, z: location.z - block.location.z };
  const start = along(local, direction, -0.05); // just outside the face it hit
  const toWorld = (p) => ({ x: p.x + block.location.x, y: p.y + block.location.y, z: p.z + block.location.z });
  // One roll per arrow, reused for every Projectile Pass block it meets.
  tracked.roll ??= Math.random();
  const boxes = tracked.roll * 100 < shape.passChance ? [] : shape.boxes;
  const distance = shape.surfaces.length
    ? traceSculpture(start, direction, boxes, shape.surfaces)
    : traceBoxes(start, direction, boxes);

  if (distance !== undefined) {
    // It does hit the sculpture, maybe deeper than where it stopped.
    if (distance > 0.15 && projectile.isValid) {
      projectile.teleport(toWorld(along(start, direction, distance - 0.05)));
    }
    return;
  }

  // It should have missed: continue it from the far side of the block.
  const exit = toWorld(along(start, direction, cubeExit(start, direction) + 0.02));
  const beyond = dimension.getBlock(exit);
  if (beyond && !beyond.isAir && !shapeOf(beyond)) return; // a wall is right behind
  const typeId = tracked.typeId;
  if (projectile.isValid) projectile.remove();
  const next = dimension.spawnEntity(typeId, exit);
  const component = next.getComponent("minecraft:projectile");
  if (!component) return;
  if (source?.isValid) component.owner = source;
  const velocity = { x: direction.x * speed, y: direction.y * speed, z: direction.z * speed };
  component.shoot(velocity, { uncertainty: 0 });
  flying.set(next.id, { entity: next, typeId, velocity, tick: system.currentTick, roll: tracked.roll });
}

export function startProjectilePass() {
  system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
    try {
      blockComponentRegistry.registerCustomComponent(COMPONENT_ID, {});
    } catch {
      // Another active pack already registered it.
    }
  });

  world.afterEvents.entitySpawn.subscribe(({ entity }) => {
    if (!entity.isValid || !TRACKED.has(entity.typeId) || flying.has(entity.id)) return;
    const tracked = { entity, typeId: entity.typeId, velocity: entity.getVelocity(), tick: system.currentTick };
    flying.set(entity.id, tracked);
    // Read again as soon as the game has launched it.
    system.run(() => {
      if (!entity.isValid) return;
      const velocity = entity.getVelocity();
      if (length(velocity) > length(tracked.velocity)) tracked.velocity = velocity;
    });
  });

  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    if (itemStack?.typeId === "minecraft:bow") drawStarted.set(source.id, system.currentTick);
  });

  world.afterEvents.itemReleaseUse.subscribe(({ source, itemStack }) => {
    const started = drawStarted.get(source.id);
    drawStarted.delete(source.id);
    if (itemStack?.typeId !== "minecraft:bow" || started === undefined) return;
    bowShots.set(source.id, { speed: chargeSpeed(system.currentTick - started), tick: system.currentTick });
  });

  system.runInterval(() => {
    for (const [id, tracked] of flying) {
      if (!tracked.entity.isValid) {
        // Kept one tick so a hit event can still read it.
        if (tracked.gone) flying.delete(id);
        tracked.gone = true;
        continue;
      }
      const velocity = tracked.entity.getVelocity();
      // A sudden drop in speed means it has just hit something: keep the
      // speed it had in flight.
      const now = length(velocity);
      if (now > 0.01 && now > length(tracked.velocity) * 0.7) tracked.velocity = velocity;
    }
  }, 1);

  world.afterEvents.projectileHitBlock.subscribe(onHit);
}