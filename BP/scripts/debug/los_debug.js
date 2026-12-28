// ZYD Crossfire - line of sight debug tool.
//
// Right-click with a stick (or the ZYD LOS Tester item):
//   - draws the line the shot would take, fading out over one second
//   - prints a one-line summary in the action bar
// Sneak + right-click:
//   - prints the full report in chat
//   - runs the resolver 100 times to report a microsecond average
//
// No damage, no ammo, no gun. This only inspects and visualises a shot.
import { system, world } from "@minecraft/server";
import { resolveShot, verdictOf, passedThroughNano } from "../weapons/ballistics.js";
import { getNanoCacheStats, looksNano } from "../weapons/nano_shapes.js";
import {
  drawLineOfSight,
  getAimTuning,
  getTracerStyle,
  resetAimTuning,
  setAimTuning,
  toggleAimFlip,
  setTracerStyle,
  TRACER_STYLES,
} from "../feedback/los_tracer.js";
import { bench } from "../util/bench.js";
import { fmtVec, fmtNum } from "../util/vec.js";

const COMPONENT_ID = "zyd:los_debug";
const DEBUG_ITEM_IDS = new Set(["minecraft:stick", "zyd:los_tester"]);
const RANGE = 100; // blocks
const THROTTLE_TICKS = 2; // ignore repeated triggers from stacked events
const BENCH_RUNS = 100;

const lastRunTick = new Map(); // player id -> tick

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
  return `lift ${fmtNum(aim.lift, 2)}b · pitch ${fmtNum(aim.pitch, 2)}° · width ${fmtNum(aim.width, 2)}b · flip ${aim.flip}`;
}

function actionBarLine(result) {
  const verdict = result.hit.kind === "range" ? ok("CLEAR") : bad("BLOCKED");
  const through = passedThroughNano(result) ? " §d(hole)" : "";
  const name = result.hit.block ? ` §7| §b${result.hit.block.typeId}` : "";
  // Date.now() is millisecond-resolution: show a ceiling rather than a fake
  // microsecond figure. The sneak report's bench line gives the real average.
  const time = result.timing.totalMs > 0 ? `${result.timing.totalMs}ms` : "<1ms";
  return `§bLOS ${val(fmtNum(result.solidDistance, 1) + "b")} ${verdict}${through}` +
    ` §7| ${val(time)}${name}`;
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
    `${label("verdict")}   ${result.hit.kind === "range" ? ok(verdictOf(result)) : bad(verdictOf(result))}`,
  ];
  return lines.join("\n");
}

function runDebug(player, { benchRun = false } = {}) {
  if (!player?.isValid) return;

  const tick = system.currentTick;
  const last = lastRunTick.get(player.id) ?? -100;
  if (tick - last < THROTTLE_TICKS) return;
  lastRunTick.set(player.id, tick);

  let result;
  try {
    result = resolveShot(player, RANGE);
    result.rotation = player.getRotation();
  } catch (error) {
    player.sendMessage(bad(`LOS debug failed: ${error?.name ?? "Error"} ${error?.message ?? ""}`));
    return;
  }

  try {
    drawLineOfSight(player, result);
  } catch (error) {
    player.sendMessage(bad(`Tracer failed: ${error?.name ?? "Error"} ${error?.message ?? ""}`));
  }

  const wantsReport = benchRun || player.isSneaking;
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

/** Handles one tracer scriptevent and returns the line to echo, or undefined. */
function tracerCommand(id, message) {
  const arg = message.toLowerCase();

  if (id === "zyd:los_style") {
    const applied = setTracerStyle(arg);
    return TRACER_STYLES.includes(arg)
      ? `§aZYD LOS style: §f${applied}`
      : `§cUnknown style "${message}" §7- use ${TRACER_STYLES.join(" / ")}`;
  }

  if (id === "zyd:los_flip") {
    const next = toggleAimFlip();
    return `§aZYD LOS aim: §f${aimLine()} §7(pitch drawn ${next.flip === 1 ? "as-is" : "mirrored"})`;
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

  // Vanilla stick (and the tester item) aimed at a block.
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

  // Forget players that leave, so the throttle map cannot grow forever.
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    lastRunTick.delete(playerId);
  });

  // Live tracer settings, no rebuild needed:
  //   /scriptevent zyd:los_style <line|beam|off>
  //   /scriptevent zyd:los_lift  <blocks>    raise the drawn stroke
  //   /scriptevent zyd:los_pitch <degrees>   tilt the drawn stroke up
  //   /scriptevent zyd:los_width <blocks>    beam thickness
  //   /scriptevent zyd:los_flip              mirror the drawn pitch
  //   /scriptevent zyd:los_reset
  system.afterEvents.scriptEventReceive.subscribe(
    ({ id, message, sourceEntity }) => {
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
