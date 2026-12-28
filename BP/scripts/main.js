// ZYD Crossfire - script entry point.
// Phase 0.2: LOS diagnostics plus the grenade throw/trajectory test tool.
import { startLosDebug } from "./debug/los_debug.js";
import { startThrowTester } from "./debug/throw_tester.js";

console.log("[ZYD Crossfire] Script initialized.");

try {
  startLosDebug();
} catch (error) {
  console.error(`[ZYD Crossfire] LOS debug could not start: ${String(error)}`);
}

try {
  startThrowTester();
} catch (error) {
  console.error(`[ZYD Crossfire] Grenade throw tester could not start: ${String(error)}`);
}
