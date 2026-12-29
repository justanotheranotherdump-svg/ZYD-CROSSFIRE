// ZYD Crossfire - line of sight debug tool.
//
// Right-click with a stick (or the ZYD LOS Tool item):
//   - draws the line the shot would take, fading out over one second
//   - prints a one-line summary in the action bar
// Hold right-click with the ZYD LOS Tool:
//   - keeps firing at the fire rate (/scriptevent zyd:los_rate <ticks>,
//     default 1 tick = 1200 rounds/min, the most the game can do)
//   - the stick cannot do this: a vanilla item has no use state to hold
// Sneak + right-click:
//   - prints the full report in chat
//   - runs the resolver 100 times to report a microsecond average
//
// No damage, no ammo, no gun. This only inspects and visualises a shot.
import { system, world } from "@minecraft/server";
import { resolveShot, verdictOf } from "../weapons/ballistics.js";
import { getNanoCacheStats, looksNano } from "../weapons/nano_shapes.js";
import {
  drawLineOfSight,
  getAimTuning,
  getTracerStyle,
  resetAimTuning,
  setAimTuning,
  setTracerStyle,
  TRACER_STYLES,
} from "../feedback/los_tracer.js";
import {
  getHoldFireInterval,
  isFiring,
  roundsPerMinute,
  setHoldFireInterval,
  startHoldFire,
  stopHoldFire,
} from "../weapons/fire_control.js";
import {
  throwObject,
  clearThrowables,
  purgeThrowables,
  getThrowableStats,
  activeThrowables,
  getThrowSpeed,
  setThrowSpeed,
} from "../weapons/throwables.js";
import { GUNS, setGunValue } from "../weapons/gun_config.js";
import { pullTrigger } from "../weapons/gun_fire.js";
import { actionBarLine } from "../feedback/shot_text.js";
import { setDamageMode } from "../weapons/damage.js";
import { bench } from "../util/bench.js";
import { fmtVec, fmtNum } from "../util/vec.js";

const COMPONENT_ID = "zyd:los_debug";
const DEBUG_ITEM_IDS = new Set(["minecraft:stick", "zyd:los_tool"]); // guns: weapons/gun_fire.js
const RANGE = 100; // blocks
const THROTTLE_TICKS = 2; // ignore repeated triggers from stacked events
const BENCH_RUNS = 100;

const lastRunTick = new Map(); // player id -> tick
// Did the engine ever report the tool's use state? If these stay at zero while
// holding, the item is not chargeable and the JSON needs another look.
const useEvents = { start: 0, stop: 0, complete: 0 };

const ok = (text) => `§a${text}`;
const bad = (text) => `§c${text}`;
const dim = (text) => `§7${text}`;
const val = (text) => `§f${text}`;
const label = (text) => `§7${text}`;
const us = (value) => `${fmtNum(value, 1)}us`;

function isDebugItem(itemStack) {
  return !!itemStack && DEBUG_ITEM_IDS.has(itemStack.typeId);
}

function blockLine(result) {
  const block = result.hit.block;
  if (!block) return dim("none");
  const where = `(${block.location.x}, ${block.location.y}, ${block.location.z})`;
  const face = result.hit.face ? ` face ${result.hit.face}` : "";
  return `${val(block.typeId)} ${dim(where + face)}`;
}

function nanoLine(result) {
  if (result.nano) {
    const exit = result.nano.lastExit ? fmtVec(result.nano.lastExit) : "-";
    return `${ok("PASS-THROUGH")} ${dim(`${result.nano.passedBlocks} block(s), ${result.nano.boxesProbed} boxes probed`)}\n` +
      `${label("exit")}      ${val(exit)}`;
  }
  if (result.hit.kind === "nano-solid") {
    return `${bad("BLOCKED by a cell")} ${dim(`(${result.hit.boxes} boxes checked)`)}`;
  }
  if (result.hit.kind === "nano-unreadable") {
    return `${bad("SHAPE DATA MISSING")} ${dim("baked block treated as solid - cross-pack read failed")}`;
  }
  const block = result.hit.block;
  if (block && !looksNano(block.typeId)) return dim("not a baked block");
  return dim("no baked block on the ray");
}

function aimLine() {
  const aim = getAimTuning();
  return `lift ${fmtNum(aim.lift, 2)}b · pitch ${fmtNum(aim.pitch, 2)}° · width ${fmtNum(aim.width, 3)}b`;
}

function useEventLine() {
  const total = useEvents.start + useEvents.stop + useEvents.complete;
  const counts = `start ${useEvents.start} · stop ${useEvents.stop} · complete ${useEvents.complete}`;
  return total > 0 ? val(counts) : bad(counts) + dim(" (item not reporting use)");
}

function throwLine() {
  const stats = getThrowableStats();
  const face = stats.lastFace ? ` · last ${stats.lastFace}` : "";
  const block = stats.lastBlock ? ` ${stats.lastBlock.replace("minecraft:", "")}` : "";
  const error = stats.lastError ? bad(` · ${stats.lastError}`) : "";
  return `${stats.live} live · ${stats.thrown} thrown · ${stats.bounces} bounces${face}${block}${error}` +
    "  (/scriptevent zyd:throw [speed])";
}

function fireLine() {
  const ticks = getHoldFireInterval();
  return `${ticks} tick${ticks === 1 ? "" : "s"} between shots · ${roundsPerMinute(ticks)} rounds/min` +
    "  (/scriptevent zyd:los_rate <ticks>)";
}

function fullReport(result, benchResult) {
  const rotation = result.rotation ?? { x: 0, y: 0 };
  const nanoCache = getNanoCacheStats();
  const entity = result.entity
    ? `${val(result.entity.entity.typeId)} ${dim("at " + fmtNum(result.entity.distance, 2) + " b")}`
    : dim("none");
  const lines = [
    "§b──── ZYD LOS DEBUG ────",
    `${label("eye")}       ${val(fmtVec(result.origin))}`,
    `${label("dir")}       ${val(`yaw ${fmtNum(rotation.y, 1)}  pitch ${fmtNum(rotation.x, 1)}`)}`,
    `${label("range")}     ${val(fmtNum(result.range, 1) + " b")}`,
    `${label("block")}     ${blockLine(result)}`,
    `${label("nano")}      ${nanoLine(result)}`,
    `${label("hops")}      ${val(`${result.hops} / 8`)}`,
    `${label("entity")}    ${entity}`,
    `${label("stop")}      ${val(fmtNum(result.solidDistance, 2) + " b")}`,
    `${label("timing")}    ${val(`block ${result.timing.blockMs} ms · entity ${result.timing.entityMs} ms · total ${result.timing.totalMs} ms`)}`,
    `${label("bench")}     ${val(`avg ${us(benchResult.avgUs)} over ${benchResult.iterations} runs · max ${benchResult.maxMs} ms`)}`,
    `${label("nanoCache")} ${val(`hit ${nanoCache.hits} · miss ${nanoCache.misses}`)}`,
    `${label("style")}     ${val(getTracerStyle())}` + dim(`  (/scriptevent zyd:los_style ${TRACER_STYLES.join("|")})`),
    `${label("aim")}       ${val(aimLine())}` + dim("  (/scriptevent zyd:los_lift|pitch|width <n>)"),
    `${label("fire")}      ${val(fireLine())}`,
    `${label("useEvt")}    ${useEventLine()}`,
    `${label("throw")}     ${val(throwLine())}`,
    `${label("verdict")}   ${result.hit.kind === "range" ? ok(verdictOf(result)) : bad(verdictOf(result))}`,
  ];
  return lines.join("\n");
}

function runDebug(player, { benchRun = false, repeat = false } = {}) {
  if (!player?.isValid) return;

  // Several events land on one click (item use, block interact, the component),
  // so a plain shot is throttled. A repeating shot still never runs twice in the
  // same tick, but it is allowed to run every tick when the rate is that fast.
  const tick = system.currentTick;
  const last = lastRunTick.get(player.id) ?? -100;
  // Guns have their own firing code; this tool never shoots them.
  if (GUNS[heldItem(player)?.typeId]) return;
  if (repeat ? tick === last : tick - last < THROTTLE_TICKS) return;
  lastRunTick.set(player.id, tick);

  let result;
  try {
    result = resolveShot(player, RANGE);
    result.rotation = player.getRotation();
  } catch (error) {
    player.onScreenDisplay.setActionBar(bad(`Shot failed: ${error?.name ?? "Error"}`));
    return;
  }

  try {
    if (result.hit.kind !== "error") drawLineOfSight(player, result);
  } catch (error) {
    player.sendMessage(bad(`Tracer failed: ${error?.name ?? "Error"} ${error?.message ?? ""}`));
  }

  // Never benchmark while repeating: that would be 100 extra shots ten times a
  // second, which is exactly how a hold-fire feature gets blamed for lag.
  const wantsReport = benchRun || (player.isSneaking && !repeat);
  try {
    player.onScreenDisplay.setActionBar(actionBarLine(result));
  } catch {
    // action bar is cosmetic
  }

  if (!wantsReport) return;

  let benchResult = { avgUs: 0, maxMs: 0, iterations: 0, totalMs: 0 };
  try {
    benchResult = bench(() => resolveShot(player, RANGE), BENCH_RUNS);
  } catch {
    // keep the single-shot numbers even if the benchmark fails
  }

  player.sendMessage(fullReport(result, benchResult));
}

/** The item in the player's main hand, or undefined. */
function heldItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment("Mainhand");
  } catch {
    return undefined;
  }
}

/** True while the player is still holding something that can fire. */
const stillHoldingTool = (player) => isDebugItem(heldItem(player));

/** Handles one tracer scriptevent and returns the line to echo, or undefined. */
function tracerCommand(id, message) {
  const arg = message.toLowerCase();

  if (id === "zyd:los_style") {
    const applied = setTracerStyle(arg);
    return TRACER_STYLES.includes(arg)
      ? `§aZYD LOS style: §f${applied}`
      : `§cUnknown style "${message}" §7- use ${TRACER_STYLES.join(" / ")}`;
  }

  if (id === "zyd:los_rate") {
    const value = Number.parseFloat(arg);
    if (!Number.isFinite(value)) {
      return `§c"${message}" is not a number §7- e.g. /scriptevent zyd:los_rate 2`;
    }
    setHoldFireInterval(value);
    return `§aZYD LOS fire: §f${fireLine()}`;
  }

  if (id === "zyd:los_reset") {
    resetAimTuning();
    return `§aZYD LOS aim reset: §f${aimLine()}`;
  }

  if (id === "zyd:los_lift" || id === "zyd:los_pitch" || id === "zyd:los_width") {
    const value = Number.parseFloat(arg);
    if (!Number.isFinite(value)) {
      return `§c"${message}" is not a number §7- e.g. /scriptevent ${id} 0.15`;
    }
    setAimTuning({ [id.slice("zyd:los_".length)]: value });
    return `§aZYD LOS aim: §f${aimLine()}`;
  }

  return undefined;
}

/** Registers the custom item component and the input hooks. */
export function startLosDebug() {
  system.beforeEvents.startup.subscribe(({ itemComponentRegistry }) => {
    itemComponentRegistry.registerCustomComponent(COMPONENT_ID, {
      onUse: ({ source }) => runDebug(source),
    });
  });

  // Vanilla stick (and the tool item) aimed at a block.
  world.afterEvents.playerInteractWithBlock.subscribe(({ player, itemStack }) => {
    if (isDebugItem(itemStack)) runDebug(player);
  });

  // Aimed at an entity.
  world.afterEvents.playerInteractWithEntity.subscribe(({ player, itemStack }) => {
    if (isDebugItem(itemStack)) runDebug(player);
  });

  // Items that own a use action (covers aiming at open air).
  world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (isDebugItem(itemStack)) runDebug(source);
  });

  // Held right-click -> keep firing. Only the tool item can do this: an item
  // needs a use state (a long use_duration) before the engine reports a start
  // and a stop, and a vanilla stick has none.
  // A throwable has no lifetime of its own: anything left by a previous world
  // session would stand in place forever.
  const stray = purgeThrowables();
  if (stray > 0) console.warn(`[ZYD Crossfire] removed ${stray} stray throwable(s)`);

  world.afterEvents.itemStartUse.subscribe(({ source, itemStack }) => {
    if (!isDebugItem(itemStack)) return;
    useEvents.start++;
    startHoldFire(source, (player) => runDebug(player, { repeat: true }), { holding: stillHoldingTool });
  });

  world.afterEvents.itemStopUse.subscribe(({ source }) => {
    useEvents.stop++;
    stopHoldFire(source.id);
  });

  world.afterEvents.itemCompleteUse.subscribe(({ source, itemStack }) => {
    if (isDebugItem(itemStack)) useEvents.complete++;
    stopHoldFire(source.id);
  });

  // Forget players that leave, so nothing keeps firing or grows forever.
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    lastRunTick.delete(playerId);
    stopHoldFire(playerId);
  });

  world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId === "minecraft:player") stopHoldFire(deadEntity.id);
  });

  // Live tracer settings, no rebuild needed:
  //   /scriptevent zyd:los_style <line|dots|off>
  //   /scriptevent zyd:los_lift  <blocks>    raise the drawn stroke
  //   /scriptevent zyd:los_pitch <degrees>   tilt the drawn stroke up
  //   /scriptevent zyd:los_width <blocks>    line thickness
  //   /scriptevent zyd:los_rate  <ticks>     hold-fire cadence
  //   /scriptevent zyd:los_hold             toggle repeating fire by hand
  //   /scriptevent zyd:los_reset
  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
      // /scriptevent zyd:los_hold - start or stop repeating fire for whoever
      // ran it. A manual fallback for testing the cadence by hand.
      if (id === "zyd:los_hold") {
        if (!sourceEntity || !("isValid" in sourceEntity) || !sourceEntity.isValid) return;
        if (isFiring(sourceEntity.id)) {
          stopHoldFire(sourceEntity.id);
          sourceEntity.sendMessage(`§aZYD LOS hold fire: §cstopped`);
        } else {
          startHoldFire(sourceEntity, (player) =>
            GUNS[heldItem(player)?.typeId] ? pullTrigger(player) : runDebug(player, { repeat: true }));
          sourceEntity.sendMessage(`§aZYD LOS hold fire: §f${fireLine()}`);
        }
        return;
      }

      // /scriptevent zyd:throw_speed <n> - set the speed for throws and preview.
      if (id === "zyd:throw_speed") {
        const value = Number.parseFloat(String(message ?? "").trim());
        const text = Number.isFinite(value)
          ? `§aZYD throw speed: §f${setThrowSpeed(value).toFixed(2)} b/tick`
          : `§eZYD throw speed: §f${getThrowSpeed().toFixed(2)} b/tick §7- e.g. /scriptevent zyd:throw_speed 1.5`;
        if (sourceEntity && "sendMessage" in sourceEntity) sourceEntity.sendMessage(text);
        else world.sendMessage(text);
        return;
      }

      // /scriptevent zyd:throw [speed] - throw our own object and watch it
      // bounce. Speed is in blocks per tick; blank uses the default.
      if (id === "zyd:throw") {
        if (!sourceEntity || !("isValid" in sourceEntity) || !sourceEntity.isValid) return;
        const asked = Number.parseFloat(String(message ?? "").trim());
        const speed = Number.isFinite(asked) && asked > 0 ? asked : getThrowSpeed();
        const result = throwObject(sourceEntity, { speed });
        if (result.error) {
          sourceEntity.sendMessage(`§cZYD throw failed: §f${result.error}`);
        } else {
          sourceEntity.sendMessage(`§aZYD throw: §fspeed ${speed.toFixed(2)} b/tick · §7${activeThrowables()} live`);
        }
        return;
      }

      // /scriptevent zyd:throw_clear - remove every thrown object right now.
      if (id === "zyd:throw_clear") {
        clearThrowables();
        const text = `§aZYD throw: §fcleared`;
        if (sourceEntity && "sendMessage" in sourceEntity) sourceEntity.sendMessage(text);
        else world.sendMessage(text);
        return;
      }

      // /scriptevent zyd:damage <off|debug>
      if (id === "zyd:damage") {
        const text = setDamageMode(String(message ?? "").trim());
        if (sourceEntity && "sendMessage" in sourceEntity) sourceEntity.sendMessage(text);
        return;
      }

      // /scriptevent zyd:gun <key> <value> - tune the held gun.
      if (id === "zyd:gun") {
        if (!sourceEntity || !("sendMessage" in sourceEntity)) return;
        const [key, value] = String(message ?? "").trim().split(/\s+/);
        sourceEntity.sendMessage(setGunValue(heldItem(sourceEntity)?.typeId, key, value));
        return;
      }

      const text = tracerCommand(id, String(message ?? "").trim());
      if (!text) return;
      try {
        if (sourceEntity && "sendMessage" in sourceEntity) sourceEntity.sendMessage(text);
        else world.sendMessage(text);
      } catch {
        // a missing player must not break the command
      }
    },
    { namespaces: ["zyd"] }
  );
}
