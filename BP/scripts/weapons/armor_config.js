// ZYD Crossfire - armor reduction for DEBUG damage.
// Percent taken off by one piece, only on the zone it covers:
// helmet = HEAD hits, and shortens flashbang and stun
// chestplate = BODY hits and grenades, leggings = LEGS hits
// boots = molotov fire only
// Leather is left out on purpose (it is free for team colors).
export const ARMOR_REDUCTION = {
  golden: 15,
  chainmail: 15,
  copper: 15,
  iron: 25,
  diamond: 35,
  netherite: 45,
};

const PIECES = { HEAD: ["Head", "helmet"], BODY: ["Chest", "chestplate"], LEGS: ["Legs", "leggings"], BURN: ["Feet", "boots"] };

// Protection enchant: extra percent per level, on the piece covering the zone.
// It applies after the armor, to what is left (Protection IV = 20% less).
export const PROTECTION_PER_LEVEL = 5;

/** Percent the Protection enchant takes off for this zone. */
export function protectionReduction(target, zone) {
  const [slot] = PIECES[zone];
  try {
    let level;
    if (target.typeId === "zyd:dummy") {
      level = target.getDynamicProperty("zyd:protection") ?? 0;
    } else {
      const item = target.getComponent("minecraft:equippable")?.getEquipment(slot);
      level = item?.getComponent("minecraft:enchantable")?.getEnchantment("protection")?.level ?? 0;
    }
    return Math.min(80, level * PROTECTION_PER_LEVEL);
  } catch {
    return 0;
  }
}

/** Percent of damage the target's armor stops for this zone. */
export function armorReduction(target, zone) {
  const [slot, piece] = PIECES[zone];
  try {
    // Spawned armored dummies remember their set.
    if (target.typeId === "zyd:dummy") {
      const set = target.getDynamicProperty("zyd:armor");
      if (set) return ARMOR_REDUCTION[set] ?? 0;
    }
    const item = target.getComponent("minecraft:equippable")?.getEquipment(slot)?.typeId;
    const match = item?.match(new RegExp(`^minecraft:(\\w+)_${piece}$`));
    return ARMOR_REDUCTION[match?.[1]] ?? 0;
  } catch {
    return 0;
  }
}
