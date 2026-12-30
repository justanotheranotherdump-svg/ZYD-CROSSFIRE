// ZYD Crossfire - the one-line shot summary in the action bar.
import { passedThroughNano } from "../weapons/ballistics.js";
import { fmtNum } from "../util/vec.js";

const ok = (text) => `§a${text}`;
const bad = (text) => `§c${text}`;
const val = (text) => `§f${text}`;

export function actionBarLine(result) {
  if (result.hit.kind === "error") return "§eToo far - that chunk is not loaded";
  const verdict = result.hit.kind === "range" ? ok("CLEAR") : bad("BLOCKED");
  const punched = result.pierced?.length ?? 0;
  const through = punched ? ` §d(through ${punched})` : passedThroughNano(result) ? " §d(hole)" : "";
  const name = result.hit.block ? ` §7| §b${result.hit.block.typeId}` : "";
  // Date.now() is millisecond-resolution: show a ceiling rather than a fake
  // microsecond figure. The sneak report's bench line gives the real average.
  const time = result.timing.totalMs > 0 ? `${result.timing.totalMs}ms` : "<1ms";
  return `§bLOS ${val(fmtNum(result.solidDistance, 1) + "b")} ${verdict}${through}` +
    ` §7| ${val(time)}${name}`;
}
