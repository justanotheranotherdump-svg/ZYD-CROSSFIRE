// ZYD Crossfire - weapon weight: slower walking without using effects.
const slowed = new Set(); // player ids this script has changed

export function updateMovement(player, gun, scoped) {
  const factor = gun ? gun.moveSpeed * (scoped ? gun.scopeMoveSpeed : 1) : 1;
  if (factor === 1 && !slowed.has(player.id)) return;
  const movement = player.getComponent("minecraft:movement");
  if (!movement) return;
  if (factor === 1) {
    movement.resetToDefaultValue();
    slowed.delete(player.id);
    return;
  }
  const target = movement.defaultValue * factor * (player.isSprinting ? 1.3 : 1);
  if (Math.abs(movement.currentValue - target) > 0.0001) movement.setCurrentValue(target);
  slowed.add(player.id);
}

export const forgetMovement = (playerId) => slowed.delete(playerId);
