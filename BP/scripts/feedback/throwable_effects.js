// ZYD Crossfire - flashbang white screen, smoke cloud and molotov fire.
import { system, world, MolangVariableMap } from "@minecraft/server";
import { THROWABLES, SMOKE_SIZES } from "../weapons/throwable_config.js";
import { drawBlastIndicator } from "./blast_indicator.js";
import { showStunScreen, markStunned, isStunned } from "./stun_screen.js";
import { armorReduction } from "../weapons/armor_config.js";
import { areaDamage, reportStatus, clearBurns } from "../weapons/damage.js";
import { castSegment } from "../weapons/segment_cast.js";

export const SMOKE_STYLE_PROPERTY = "zyd:smoke_style"; // set in /zyd:gunmenu
export const SMOKE_STYLES = ["campfire", "vanilla", "zyd", "soft"];
export const SMOKE_SIZE_PROPERTY = "zyd:smoke_size"; // set in /zyd:gunmenu
const SMOKE_INTERVAL = 8; // ticks between puffs; matches the particle lifetime
const smokes = new Set(); // stop functions of everything still running
const clouds = new Set(); // active smoke: { position, radius }
const fires = new Set(); // active fire: { position, radius, stop }

/** True when a smoke cloud covers enough of a fire to put it out. */
function smothers(cloud, fire) {
  const flat = Math.hypot(cloud.position.x - fire.position.x, cloud.position.z - fire.position.z);
  return flat <= cloud.radius + fire.radius * 0.5 && Math.abs(cloud.position.y - fire.position.y) <= cloud.radius;
}

/** Whitens the screen of every player who can see the flash. */
export function flash(dimension, position, owner) {
  const config = THROWABLES.flashbang;
  const [red, green, blue] = config.color;
  const flashed = [];
  const reach = { location: position, maxDistance: config.radius };
  // The dummy has no screen, but is reported like a player.
  for (const player of [...dimension.getPlayers(reach), ...dimension.getEntities({ ...reach, type: "zyd:dummy" })]) {
    try {
      const eye = player.getHeadLocation();
      const to = { x: position.x - eye.x, y: position.y + 0.2 - eye.y, z: position.z - eye.z };
      const distance = Math.hypot(to.x, to.y, to.z) || 0.001;
      const direction = { x: to.x / distance, y: to.y / distance, z: to.z / distance };
      // A wall between the player and the flash blocks it. castSegment also sees
      // through the holes of NanoBits blocks, which a plain block ray can't.
      const wall = castSegment(dimension, eye, { x: eye.x + to.x, y: eye.y + to.y, z: eye.z + to.z }, { radius: 0 });
      if (wall && wall.distance < distance - 0.3) continue;
      const armor = armorReduction(player, "HEAD"); // a better helmet = shorter flash
      const protection = 1 - armor / 100;
      if (player.typeId === "zyd:dummy") {
        flashed.push({ target: player, seconds: (config.holdSeconds + config.fadeSeconds) * protection, armor });
        continue;
      }
      const view = player.getViewDirection();
      const facing = view.x * direction.x + view.y * direction.y + view.z * direction.z > 0.3;
      const strength = (facing ? 1 : config.lookAwayMultiplier) * protection;
      if (!(strength > 0)) continue;
      player.camera.fade({
        fadeColor: { red, green, blue },
        fadeTime: { fadeInTime: 0, holdTime: config.holdSeconds * strength, fadeOutTime: config.fadeSeconds * strength },
      });
      flashed.push({ target: player, seconds: (config.holdSeconds + config.fadeSeconds) * strength, armor });
    } catch (error) {
      console.warn(`[ZYD Crossfire] flash: ${String(error)}`);
    }
  }
  reportStatus("Flashed", flashed, owner);
}

/** Dizzy (nausea + camera shake) and slowed, for everyone in the circle. */
export function stun(dimension, position, owner) {
  const config = THROWABLES.stun;
  const stunned = [];
  const reach = { location: position, maxDistance: config.radius };
  for (const target of [...dimension.getPlayers(reach), ...dimension.getEntities({ ...reach, type: "zyd:dummy" })]) {
    try {
      const body = { x: target.location.x, y: target.location.y + 1, z: target.location.z };
      const from = { x: position.x, y: position.y + 0.3, z: position.z };
      const wall = castSegment(dimension, from, body, { radius: 0 });
      if (wall && wall.distance < Math.hypot(body.x - from.x, body.y - from.y, body.z - from.z) - 0.3) continue;
      const armor = armorReduction(target, "HEAD");
      const seconds = config.durationSeconds * (1 - armor / 100);
      if (target.typeId === "minecraft:player") {
        const ticks = Math.round(seconds * 20);
        target.addEffect("nausea", ticks, { amplifier: config.nauseaLevel - 1, showParticles: false });
        if (config.blurScreen) showStunScreen(target, ticks);
        target.addEffect("slowness", ticks, { amplifier: config.slownessLevel - 1, showParticles: false });
        // A new stun restarts the timer; it never adds a second shake on top.
        if (isStunned(target.id)) target.runCommand("camerashake stop @s");
        markStunned(target.id, ticks);
        target.runCommand(`camerashake add @s ${config.shake} ${seconds.toFixed(1)} positional`);
      }
      stunned.push({ target, seconds, armor });
    } catch (error) {
      console.warn(`[ZYD Crossfire] stun: ${String(error)}`);
    }
  }
  reportStatus("Stunned", stunned, owner);
}

/** The vanilla particle makes one puff per spawn, so scatter many of them. */
function scatterCampfire(dimension, position, radius, count) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const reach = Math.sqrt(Math.random()) * radius;
    dimension.spawnParticle("minecraft:campfire_smoke_particle", {
      x: position.x + Math.cos(angle) * reach,
      y: position.y + Math.random() * 1.5,
      z: position.z + Math.sin(angle) * reach,
    });
  }
}

/** Keeps a cloud at the position until its time is up. */
export function startSmoke(dimension, position, type = "smoke") {
  const config = { ...THROWABLES[type] }; // this grenade's own color and size
  const size = world.getDynamicProperty(SMOKE_SIZE_PROPERTY) ?? config.size;
  config.radius *= SMOKE_SIZES[size] ?? 1;
  // Bigger clouds need more and slightly bigger campfire puffs.
  const scale = Math.max(1, config.radius / 3.5);
  const style = world.getDynamicProperty(SMOKE_STYLE_PROPERTY) ?? config.style;
  const start = system.currentTick;
  const puff = () => {
    const age = (system.currentTick - start) / 20;
    if (age >= config.durationSeconds) return stop();
    const grow = config.growSeconds > 0 ? Math.min(1, 0.3 + (0.7 * age) / config.growSeconds) : 1;
    const molang = new MolangVariableMap();
    molang.setFloat("zyd_radius", config.radius * grow);
    // Campfire puffs are small, so more of them are needed to block the view.
    const left = config.durationSeconds - age;
    const strength = config.fadeSeconds > 0 ? Math.min(1, left / config.fadeSeconds) : 1;
    // The fading particles take over a little early, so no full one outlives the fade.
    const fading = config.fadeSeconds > 0 && left < config.fadeSeconds + 1.6;
    molang.setFloat("zyd_count", style === "campfire" ? Math.round(config.puffs * 3 * scale) : config.puffs);
    molang.setFloat("zyd_size", Math.sqrt(scale));
    molang.setFloat("zyd_left", left);
    molang.setFloat("zyd_fade_time", config.fadeSeconds);
    molang.setFloat("zyd_r", config.color[0]);
    molang.setFloat("zyd_g", config.color[1]);
    molang.setFloat("zyd_b", config.color[2]);
    try {
      if (style === "vanilla") {
        // The vanilla particle cannot fade, so it thins out instead.
        scatterCampfire(dimension, position, config.radius * grow, Math.ceil(config.puffs * scale * strength));
        return;
      }
      const id = style === "campfire" ? "zyd:smoke_campfire" : style === "soft" ? "zyd:smoke_soft" : config.solid ? "zyd:smoke_solid" : "zyd:smoke";
      dimension.spawnParticle(fading ? `${id}_fade` : id, { x: position.x, y: position.y + config.radius * grow * 0.4, z: position.z }, molang);
    } catch {
      // unloaded chunk
    }
  };
  const cloud = { position: { ...position }, radius: config.radius, putsOutFire: config.putsOutFire };
  let id;
  const stop = () => {
    system.clearRun(id);
    smokes.delete(stop);
    clouds.delete(cloud);
  };
  clouds.add(cloud);
  if (config.putsOutFire) {
    for (const fire of [...fires]) {
      if (!smothers(cloud, fire)) continue;
      fire.stop();
      dimension.playSound("random.fizz", fire.position, { volume: 1, pitch: 1.2 });
    }
  }
  id = system.runInterval(puff, SMOKE_INTERVAL);
  smokes.add(stop);
  puff();
}

/** Flames on the floor until the time is up. Visual and sound only. */
export function startFire(dimension, position, owner) {
  const config = { ...THROWABLES.molotov };
  // If it broke in mid air, the fire falls to the floor below. castSegment works
  // out the exact top of the block, so the fire never ends up inside it.
  const from = { x: position.x, y: position.y + 0.05, z: position.z };
  const hit = castSegment(dimension, from, { x: from.x, y: from.y - 12, z: from.z }, { radius: 0, projectile: "throwable" });
  if (!hit || hit.kind === "raycast-error") return; // no floor, or unloaded chunk
  const y = from.y - hit.distance;
  const floor = { x: position.x, y: y + 0.1, z: position.z };
  const fire = { position: floor, radius: config.radius };
  // Thrown into smoke: it fizzles out and never lights.
  const removable = Object.values(THROWABLES).some((c) => c.effect === "smoke" && c.putsOutFire);
  if (removable && [...clouds].some((cloud) => cloud.putsOutFire && smothers(cloud, fire))) {
    dimension.playSound("random.fizz", floor, { volume: 1, pitch: 1.2 });
    return;
  }
  const start = system.currentTick;
  let id;
  const stop = () => {
    system.clearRun(id);
    smokes.delete(stop);
    fires.delete(fire);
  };
  fire.stop = stop;
  fires.add(fire);
  // Otherwise one circle is drawn once and lasts as long as the fire.
  if (!removable) {
    const fade = Math.min(1, config.durationSeconds);
    drawBlastIndicator("molotov", dimension, floor, {
      holdSeconds: config.durationSeconds - fade,
      fadeSeconds: fade,
      rings: [{ radius: config.radius, transparency: config.circleTransparency, color: config.circleColor }],
    });
  }
  const burn = () => {
    const age = system.currentTick - start;
    if (age >= config.durationSeconds * 20) return stop();
    if (age % config.burnTicks === 0) {
      areaDamage(dimension, floor, [{ radius: config.radius, damage: config.burnDamage, gap: config.burnTicks, after: Math.round(config.afterBurnSeconds * 20) }], owner, "Burn", undefined, "BURN"); // boots protect
    }
    const molang = new MolangVariableMap();
    molang.setFloat("zyd_radius", config.radius * Math.min(1, 0.4 + age / 20));
    molang.setFloat("zyd_count", config.flames);
    molang.setFloat("zyd_r", config.color[0]);
    molang.setFloat("zyd_g", config.color[1]);
    molang.setFloat("zyd_b", config.color[2]);
    // Only needed when smoke can remove the fire: redraw the circle with the
    // flames so it can disappear early. It fades during the last second.
    if (removable) {
      const fade = Math.min(1, (config.durationSeconds * 20 - age) / 20);
      drawBlastIndicator("molotov", dimension, floor, {
        holdSeconds: 0.26,
        fadeSeconds: 0.01,
        rings: [{ radius: config.radius, transparency: 1 - (1 - config.circleTransparency) * fade, color: config.circleColor }],
      });
    }
    try {
      dimension.spawnParticle("zyd:fire", floor, molang);
      if (age % 30 === 0) dimension.playSound("fire.fire", floor, { volume: 1 });
    } catch {
      // unloaded chunk
    }
  };
  id = system.runInterval(burn, 5);
  smokes.add(stop);
  burn();
}

export function clearSmokes() {
  clearBurns();
  for (const stop of [...smokes]) stop();
}
