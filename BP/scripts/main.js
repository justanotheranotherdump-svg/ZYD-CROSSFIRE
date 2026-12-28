// ZYD Crossfire - script entry point.
//
// Phase 0.1: line of sight debug tool only. No weapon, no damage.
// All logic lives in the imported modules.
import { startLosDebug } from "./debug/los_debug.js";

console.log("[ZYD Crossfire] Script initialized.");

// A failure in the debug tool must not stop the rest of the add-on from loading.
try {
  startLosDebug();
} catch (error) {
  console.error(`[ZYD Crossfire] LOS debug could not start: ${String(error)}`);
}
