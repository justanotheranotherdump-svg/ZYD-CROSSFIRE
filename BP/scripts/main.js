// ZYD Crossfire - script entry point.
// Phase 0.2: LOS diagnostics plus the grenade throw/trajectory tool.
import { world } from "@minecraft/server";
import { startLosDebug } from "./debug/los_debug.js";
import { startThrowItems } from "./weapons/throw_items.js";
import { startScope } from "./feedback/scope.js";
import { startCommands } from "./debug/commands.js";
import { startDummy } from "./debug/dummy.js";
import { startBurnCleanup } from "./weapons/damage.js";
import { startAmmo } from "./weapons/ammo.js";
import { startKnife } from "./weapons/knife.js";
import { startControls } from "./weapons/controls.js";
import { startGunMenu } from "./debug/gunmenu.js";
import { startGunFire } from "./weapons/gun_fire.js";
import { startScreenTitle } from "./feedback/screen_title.js";
import { startKillFeed } from "./feedback/kill_feed.js";
import { startSurfaceDebug } from "./debug/surface_debug.js";
import { startProjectilePass } from "./projectile-pass.js";

console.log("[ZYD Crossfire] Script initialized.");

// No ZYD weapon or tool can break blocks.
world.beforeEvents.playerBreakBlock.subscribe((event) => {
  if (event.itemStack?.typeId.startsWith("zyd:")) event.cancel = true;
});

try {
  startLosDebug();
} catch (error) {
  console.error(`[ZYD Crossfire] LOS debug could not start: ${String(error)}`);
}

try {
  startThrowItems();
} catch (error) {
  console.error(`[ZYD Crossfire] Throwables could not start: ${String(error)}`);
}

try {
  startScope();
} catch (error) {
  console.error(`[ZYD Crossfire] Scope could not start: ${String(error)}`);
}

try {
  startDummy();
} catch (error) {
  console.error(`[ZYD Crossfire] Dummy could not start: ${String(error)}`);
}

try {
  startBurnCleanup();
} catch (error) {
  console.error(`[ZYD Crossfire] Burn cleanup could not start: ${String(error)}`);
}

try {
  startAmmo();
} catch (error) {
  console.error(`[ZYD Crossfire] Ammo could not start: ${String(error)}`);
}

try {
  startKnife();
} catch (error) {
  console.error(`[ZYD Crossfire] Knife could not start: ${String(error)}`);
}

try {
  startControls();
} catch (error) {
  console.error(`[ZYD Crossfire] Controls could not start: ${String(error)}`);
}

try {
  startGunFire();
} catch (error) {
  console.error(`[ZYD Crossfire] Guns could not start: ${String(error)}`);
}

try {
  startGunMenu();
} catch (error) {
  console.error(`[ZYD Crossfire] Gun menu could not start: ${String(error)}`);
}

try {
  startKillFeed();
} catch (error) {
  console.error(`[ZYD Crossfire] Kill feed could not start: ${String(error)}`);
}

try {
  startScreenTitle();
} catch (error) {
  console.error(`[ZYD Crossfire] Screen title could not start: ${String(error)}`);
}

try {
  startCommands();
} catch (error) {
  console.error(`[ZYD Crossfire] Commands could not start: ${String(error)}`);
}

try {
  startSurfaceDebug();
} catch (error) {
  console.error(`[ZYD Crossfire] Surface debug could not start: ${String(error)}`);
}

try {
  startProjectilePass(); // baked Projectile Pass blocks (arrows)
} catch (error) {
  console.error(`[ZYD Crossfire] Projectile Pass could not start: ${String(error)}`);
}
